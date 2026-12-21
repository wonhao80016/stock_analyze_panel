"""Condition funnel of a built-in strategy on the session its cached result was screened on.

Uses the post-close run's inputs: cached as_of, saved overrides, history window and asset scope.
"""
from __future__ import annotations

import json
import logging
import threading
from collections import OrderedDict
from datetime import date
from typing import Any

import numpy as np

from app.backtest.matrix import build_pipeline_filter_mask
from app.enriched_generation import (
    EnrichedGenerationUnavailableError,
    enriched_publication_incomplete,
    get_enriched_generation,
)
from app.services import strategy_cache
from app.services.screener import ScreenerService
from app.services.strategy_inputs import HISTORY
from app.strategy import config as strategy_config
from app.strategy.engine import StrategyDef, StrategyEngine
from app.strategy.funnel import (
    DECOMPOSERS,
    Condition,
    count_funnel,
    strategy_conditions,
    strategy_entry,
)
from app.taiwan.enriched_reader import ENRICHED_DIR_NAME

logger = logging.getLogger(__name__)

LISTED_STOCKS_LIMIT = 20
_MEMO_LIMIT = 32

_memo: OrderedDict[tuple, dict] = OrderedDict()
_memo_lock = threading.Lock()


class FunnelUnavailableError(LookupError):
    """The strategy has no funnel: not decomposed, not in the cache, or its run failed."""


class FunnelInputError(RuntimeError):
    """The data the strategy screened on cannot be read or screened now."""


class FunnelMismatchError(RuntimeError):
    """The decomposed conditions do not AND to the strategy's own entry on the session."""


def clear_memo() -> None:
    with _memo_lock:
        _memo.clear()


def strategy_funnel(repo, engine: StrategyEngine, strategy_id: str) -> dict[str, Any]:
    """The funnel of ``strategy_id`` on its cached as_of, with the cached pick count beside it.

    ``consistent``: the funnel's count, capped at the display limit, equals the cached total.
    """
    data_dir = repo.store.data_dir
    strategy = _funnel_strategy(engine, strategy_id)
    cached = strategy_cache.read_cache(data_dir) or {}
    if strategy_id in (cached.get("failures") or {}):
        raise FunnelUnavailableError("這支策略本次計算失敗，沒有條件漏斗")  # noqa: RUF001
    result = (cached.get("results") or {}).get(strategy_id)
    if not isinstance(result, dict):
        raise FunnelUnavailableError("策略快取中沒有這支策略的選股結果")
    as_of_text = result.get("as_of") or cached.get("as_of")
    if not as_of_text:
        raise FunnelUnavailableError("策略快取中沒有這支策略的選股結果")
    as_of = date.fromisoformat(str(as_of_text))

    overrides = strategy_config.list_overrides(data_dir).get(strategy_id) or {}
    params = engine.resolve_params(strategy, overrides.get("params") or {}, overrides)
    data_signature = _data_signature(data_dir, as_of)
    memoizable = data_signature is not None
    key = (
        strategy_id,
        as_of,
        json.dumps([params, overrides], sort_keys=True, default=str),
        data_signature,
        _file_signature(strategy.file_path),
    )
    funnel = None
    if memoizable:
        with _memo_lock:
            funnel = _memo.get(key)
            if funnel is not None:
                _memo.move_to_end(key)
    if funnel is None:
        funnel = _compute(repo, engine, strategy_id, strategy, as_of, params, overrides)
        if memoizable:
            with _memo_lock:
                _memo[key] = funnel
                while len(_memo) > _MEMO_LIMIT:
                    _memo.popitem(last=False)

    limit = engine._result_limit(strategy, overrides)
    cached_total = int(result.get("total") or 0)
    funnel_total = funnel["funnel_total"]
    expected = funnel_total if limit is None else min(funnel_total, limit)
    return {
        **funnel,
        "limit": limit,
        "cached_total": cached_total,
        "consistent": expected == cached_total,
    }


def _funnel_strategy(engine: StrategyEngine, strategy_id: str):
    if not engine.has(strategy_id) or strategy_id not in DECOMPOSERS:
        raise FunnelUnavailableError("這支策略沒有條件漏斗")
    strategy = engine.get(strategy_id)
    if (
        strategy.source != "builtin"
        or strategy.execution_backend != "matrix_native"
        or strategy.meta.get("research_only")
        or callable(getattr(strategy.matrix_strategy, "limit_entries", None))
    ):
        raise FunnelUnavailableError("這支策略沒有條件漏斗")
    return strategy


def _data_signature(data_dir, as_of: date) -> tuple | None:
    """None while enriched data is being published: a funnel computed then is not kept."""
    if enriched_publication_incomplete(data_dir, "stock"):
        return None
    try:
        generation = get_enriched_generation(data_dir, "stock", initialize=False)
    except EnrichedGenerationUnavailableError:
        generation = None
    path = data_dir / ENRICHED_DIR_NAME / f"date={as_of.isoformat()}" / "part.parquet"
    try:
        mtime = path.stat().st_mtime_ns
    except OSError:
        mtime = None
    return generation, mtime


def _file_signature(path) -> int | None:
    try:
        return path.stat().st_mtime_ns if path is not None else None
    except OSError:
        return None


def _compute(
    repo,
    engine: StrategyEngine,
    strategy_id: str,
    strategy: StrategyDef,
    as_of: date,
    params: dict,
    overrides: dict,
) -> dict[str, Any]:
    context = ScreenerService(repo, asset_type="stock").build_strategy_context(
        engine,
        as_of,
        [strategy_id],
        params_map={strategy_id: dict(overrides.get("params") or {})},
        overrides_map={strategy_id: overrides},
    )
    history = (context.input_status or {}).get(HISTORY)
    if history is not None and history.state == "error":
        raise FunnelInputError("歷史行情讀取失敗")
    try:
        inputs = engine.prepare_matrix_run(
            strategy_id, strategy, context, params=params, overrides=overrides
        )
    except ValueError as exc:
        raise FunnelInputError(str(exc)) from exc
    if inputs is None or inputs.target_time is None:
        raise FunnelInputError(f"{as_of} 沒有可篩選的行情")
    market, row = inputs.market, inputs.target_time

    conditions = strategy_conditions(strategy_id, strategy.matrix_strategy, market, params)
    entry = strategy_entry(strategy_id, strategy.matrix_strategy, market, params, conditions)[row]
    rows = [np.asarray(condition.mask[row], dtype=bool) for condition in conditions]
    conjunction = np.logical_and.reduce(rows) if rows else np.ones(market.shape[1], dtype=bool)
    if not np.array_equal(conjunction, entry):
        logger.error(
            "funnel of %s on %s disagrees with its entry on %d symbols",
            strategy_id, as_of, int((conjunction != entry).sum()),
        )
        raise FunnelMismatchError("條件拆解與這支策略的選股條件不一致，無法顯示漏斗")  # noqa: RUF001

    universe = build_pipeline_filter_mask(market, inputs.config)[row] & np.isfinite(market.close[row])
    counts = count_funnel(rows, universe)
    listed = {
        int(asset)
        for missing in counts.only_missing
        for asset in sorted(missing, key=lambda asset: market.symbols[int(asset)])[:LISTED_STOCKS_LIMIT]
    }
    names = _instrument_names(market, listed)
    return {
        "strategy_id": strategy_id,
        "strategy_name": strategy.meta.get("name") or strategy_id,
        "as_of": as_of.isoformat(),
        "universe_count": counts.universe,
        "funnel_total": int(counts.passed.sum()),
        "conditions": [
            _condition_payload(condition, index, counts, market, row, names)
            for index, condition in enumerate(conditions)
        ],
        "disjoint_pairs": [list(pair) for pair in counts.disjoint_pairs],
    }


def _condition_payload(
    condition: Condition, index: int, counts, market, row: int, names: dict[int, str]
) -> dict[str, Any]:
    missing = sorted(counts.only_missing[index], key=lambda asset: market.symbols[int(asset)])
    return {
        "label": condition.label,
        "unit": condition.unit,
        "value_label": condition.value_label,
        "threshold_label": condition.threshold_label,
        "alone": counts.alone[index],
        "remaining": counts.remaining[index],
        "only_missing": len(missing),
        "only_missing_stocks": [
            {
                "symbol": market.symbols[asset],
                "name": names.get(asset) or None,
                # The close the strategy list shows: the cached rows carry the screened close.
                "close": _finite(market.close[row, asset]),
                "value": condition.value_at(row, asset),
                "threshold": condition.threshold_at(row, asset),
            }
            for asset in (int(asset) for asset in missing[:LISTED_STOCKS_LIMIT])
        ],
    }


def _finite(value: Any) -> float | None:
    number = float(value)
    return number if np.isfinite(number) else None


def _instrument_names(market, assets: set[int]) -> dict[int, str]:
    """Names from the security master; enriched rows carry none on a Taiwan-only install."""
    names = {asset: market.names[asset] for asset in assets if market.names[asset]}
    try:
        from app.taiwan.universe import get_security_master

        master = get_security_master()
        for asset in assets:
            instrument = master.get_instrument(market.symbols[asset])
            if instrument is not None and instrument.name:
                names[asset] = instrument.name
    except Exception as exc:
        logger.debug("security master name lookup failed: %s", exc)
    return names
