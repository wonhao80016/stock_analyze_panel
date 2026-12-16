"""Buy / watch grades for cached strategy picks, with the TAIEX moving-average filter."""
from __future__ import annotations

import logging
import math
from collections.abc import Collection, Mapping
from datetime import date
from pathlib import Path
from typing import Any

from app.services.regime_builder import BEAR, BULL, REGIME_MA_WINDOW
from app.strategy import config as strategy_config
from app.strategy.scoring import effective_scoring
from app.taiwan.market_state import STATUS_OK, compute_market_state

logger = logging.getLogger(__name__)

TOP_N = 5

GRADE_BUY = "buy"
GRADE_WATCH = "watch"

REASON_OUTSIDE_TOP_N = "outside_top_n"
REASON_SCORE_UNAVAILABLE = "score_unavailable"
REASON_MARKET_BELOW_MA = "market_below_ma20"
REASON_REGIME_BELOW_MA60 = "market_below_ma60"
REASON_REGIME_ABOVE_MA60 = "market_above_ma60"
_REGIME_REASONS = {BEAR: REASON_REGIME_BELOW_MA60, BULL: REASON_REGIME_ABOVE_MA60}

FILTER_APPLIED = "applied"
FILTER_PASSED = "passed"
FILTER_UNAVAILABLE = "unavailable"


def has_scoring(scoring: Mapping[str, Any] | None) -> bool:
    """Same test as build_matrix_score: a non-zero weight exists and the weights sum above 0."""
    weights: list[float] = []
    for weight in (scoring or {}).values():
        try:
            value = float(weight)
        except (TypeError, ValueError):
            continue
        if value != 0.0:
            weights.append(value)
    return bool(weights) and sum(weights) > 0


def scored_strategy_ids(engine: Any, data_dir: Path, strategy_ids: Collection[str]) -> set[str]:
    """Strategies ranked by a weighted score; unknown strategies are ranked only.

    A composite counts as scored when any of its children does, since only a scored child can
    leave a merged score missing. Overrides are read at request time, so a scoring edit made
    after the cached run already applies to rows that were ranked before it.
    """
    scored: set[str] = set()
    for sid in strategy_ids:
        try:
            if engine is None or not engine.has(sid):
                continue
            strategy = engine.get(sid)
            overrides = strategy_config.load_override(data_dir, sid)
            if strategy.execution_backend == "composite":
                if any(
                    engine.has(child_id) and _leaf_has_scoring(engine, data_dir, child_id)
                    for child_id in _composite_child_ids(strategy, overrides)
                ):
                    scored.add(sid)
            elif has_scoring(effective_scoring(strategy.meta.get("scoring"), overrides)):
                scored.add(sid)
        except Exception:
            logger.warning("scoring lookup failed for %s; grading by rank only", sid, exc_info=True)
    return scored


def _leaf_has_scoring(engine: Any, data_dir: Path, sid: str) -> bool:
    overrides = strategy_config.load_override(data_dir, sid)
    return has_scoring(effective_scoring(engine.get(sid).meta.get("scoring"), overrides))


def _composite_child_ids(strategy: Any, overrides: Mapping[str, Any]) -> list[str]:
    """Saved children replace the declared ones, as in StrategyEngine._run_composite_strategy."""
    saved = overrides.get("children")
    if isinstance(saved, list) and saved:
        return [
            str(child["strategy_id"])
            for child in saved
            if isinstance(child, Mapping) and child.get("strategy_id")
        ]
    spec = getattr(strategy, "composite", None)
    return [child.strategy_id for child in spec.children] if spec is not None else []


def _finite(score: Any) -> bool:
    return isinstance(score, int | float) and not isinstance(score, bool) and math.isfinite(score)


def market_filter(market_state: Mapping[str, Any] | None) -> str:
    if not market_state or market_state.get("status") != STATUS_OK:
        return FILTER_UNAVAILABLE
    return FILTER_APPLIED if market_state.get("below_ma") is True else FILTER_PASSED


def regime_state(regime: Mapping[str, Any] | None) -> str | None:
    """The regime builder's state for a market_regime payload, or None when it is unavailable."""
    if not regime or regime.get("status") != STATUS_OK or not isinstance(regime.get("above_ma"), bool):
        return None
    return BULL if regime["above_ma"] else BEAR


def regime_filters(engine: Any, strategy_ids: Collection[str]) -> dict[str, frozenset[str]]:
    """META default_regime_filter states per strategy; strategies without one, or unresolvable, are absent."""
    filters: dict[str, frozenset[str]] = {}
    for sid in strategy_ids:
        try:
            if engine is None or not engine.has(sid):
                continue
            spec = engine.get(sid).meta.get("default_regime_filter")
        except Exception:
            logger.warning("regime filter lookup failed for %s; not downgraded by regime", sid, exc_info=True)
            continue
        if isinstance(spec, Mapping) and spec.get("states"):
            filters[sid] = frozenset(str(state) for state in spec["states"])
    return filters


def assign_grades(
    results: Mapping[str, Any],
    market_state: Mapping[str, Any] | None,
    scored_ids: Collection[str],
    top_n: int = TOP_N,
    *,
    regime: str | None = None,
    regime_states: Mapping[str, Collection[str]] | None = None,
) -> dict[str, Any]:
    """Grade by cached rank: top_n buy, the rest watch, as is a scored row lacking a finite score (0 counts).
    A buy turns watch under the MA20 filter or a known *regime* outside the strategy's *regime_states*;
    grade_reasons lists why, grade_reason the first; limit_up_locked never grades. Rows are copied."""
    below_ma20 = market_filter(market_state) == FILTER_APPLIED
    graded: dict[str, Any] = {}
    for sid, result in results.items():
        rows = result.get("rows") if isinstance(result, Mapping) else None
        if not isinstance(rows, list):
            graded[sid] = result
            continue
        market_reasons = [REASON_MARKET_BELOW_MA] if below_ma20 else []
        allowed = (regime_states or {}).get(sid)
        if regime in _REGIME_REASONS and allowed is not None and regime not in allowed:
            market_reasons.append(_REGIME_REASONS[regime])
        new_rows: list[Any] = []
        for rank, row in enumerate(rows, start=1):
            if not isinstance(row, Mapping):
                new_rows.append(row)
                continue
            if sid in scored_ids and not _finite(row.get("score")):
                grade, reasons = GRADE_WATCH, [REASON_SCORE_UNAVAILABLE]
            elif rank > top_n:
                grade, reasons = GRADE_WATCH, [REASON_OUTSIDE_TOP_N]
            elif market_reasons:
                grade, reasons = GRADE_WATCH, list(market_reasons)
            else:
                grade, reasons = GRADE_BUY, []
            new_rows.append(
                {
                    **row,
                    "grade": grade,
                    "grade_reason": reasons[0] if reasons else None,
                    "grade_reasons": reasons,
                    "limit_up_locked": row.get("signal_limit_up") is True,
                }
            )
        graded[sid] = {**result, "rows": new_rows}
    return graded


def market_regime(data_dir: Path, as_of: date) -> dict[str, Any]:
    """TAIEX against its MA60 as the backtest regime filter reads it: above only when the close exceeds it."""
    state = compute_market_state(data_dir, as_of, REGIME_MA_WINDOW)
    regime = {key: value for key, value in state.items() if key != "below_ma"}
    regime["above_ma"] = state["close"] > state["ma"] if state.get("status") == STATUS_OK else None
    return regime


def grade_cached_payload(
    payload: Mapping[str, Any], engine: Any, data_dir: Path, top_n: int = TOP_N
) -> dict[str, Any]:
    """The /cached payload graded under market_state and market_regime of its as_of (the last
    post-close snapshot, also for later realtime rows); neither applies without an as_of.
    market_regime downgrades only strategies whose META default_regime_filter excludes its state."""
    market_state: dict[str, Any] | None = None
    regime: dict[str, Any] | None = None
    as_of = payload.get("as_of")
    if as_of:
        try:
            market_state = compute_market_state(data_dir, date.fromisoformat(str(as_of)[:10]))
        except Exception:
            logger.warning("market state for %s could not be computed", as_of, exc_info=True)
        try:
            regime = market_regime(data_dir, date.fromisoformat(str(as_of)[:10]))
        except Exception:
            logger.warning("market regime for %s could not be computed", as_of, exc_info=True)
    results = payload.get("results") or {}
    graded = assign_grades(
        results,
        market_state,
        scored_strategy_ids(engine, data_dir, list(results)),
        top_n,
        regime=regime_state(regime),
        regime_states=regime_filters(engine, list(results)),
    )
    return {
        **payload,
        "results": graded,
        "market_state": market_state,
        "market_regime": regime,
        "grading": {"top_n": top_n, "market_filter": market_filter(market_state)},
    }
