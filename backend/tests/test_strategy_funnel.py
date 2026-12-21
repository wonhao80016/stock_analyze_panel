"""The funnel conditions of every scheduled built-in strategy AND to its own entry, cell by cell."""

from __future__ import annotations

import inspect
from dataclasses import replace
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import polars as pl
import pytest
from fastapi import HTTPException

from app.api import screener as screener_api
from app.backtest.matrix import _activate_valid_bar_index, build_market_data_matrix
from app.services import strategy_funnel
from app.services.strategy_inputs import HISTORY, InputStatus
from app.strategy import config as strategy_config
from app.strategy import funnel
from app.strategy.engine import StrategyDataContext, StrategyEngine
from app.strategy.funnel import DECOMPOSERS, count_funnel, strategy_conditions, strategy_entry

pytestmark = pytest.mark.usefixtures("deny_network")

BUILTIN_DIR = Path(__file__).resolve().parents[1] / "app" / "strategy" / "builtin"
ENGINE = StrategyEngine(strategy_dirs=[BUILTIN_DIR])
SYMBOLS = 240
SESSIONS = 480


def _sessions(count: int, start: date = date(2025, 1, 6)) -> list[date]:
    out, day = [], start
    while len(out) < count:
        if day.weekday() < 5:
            out.append(day)
        day += timedelta(days=1)
    return out


def _symbol_bars(rng: np.random.Generator, days: list[date], symbol: str) -> pl.DataFrame:
    """Regime-switching bars with gaps, wicks, volume spikes, crashes and suspended sessions."""
    count = len(days)
    returns = np.empty(count)
    calm = np.zeros(count, dtype=bool)
    start = 0
    while start < count:
        stop = min(count, start + int(rng.integers(8, 40)))
        drift = rng.choice([-0.025, -0.008, 0.0, 0.0, 0.004, 0.012, 0.03])
        vol = rng.choice([0.003, 0.01, 0.025])
        returns[start:stop] = drift + vol * rng.standard_normal(stop - start)
        calm[start:stop] = vol < 0.005
        start = stop
    crash = rng.random(count) < 0.01
    returns[crash] = -0.07
    close = rng.uniform(10, 300) * np.exp(np.cumsum(returns))
    previous = np.concatenate([[close[0]], close[:-1]])
    gap = 0.004 * rng.standard_normal(count)
    jumps = rng.random(count) < 0.05
    gap[jumps] = rng.choice([-0.035, 0.035, 0.05], size=int(jumps.sum()))
    open_ = previous * np.exp(gap)
    spread = np.abs(rng.standard_normal(count)) * 0.012
    high = np.maximum(open_, close) * (1 + spread)
    low = np.minimum(open_, close) * (1 - np.abs(rng.standard_normal(count)) * 0.012)
    wick = rng.random(count) < 0.06
    low[wick] = np.minimum(open_, close)[wick] * (1 - rng.uniform(0.02, 0.06, int(wick.sum())))
    # A 0.1 tick produces equal highs, lows and closes, which the tie rules must agree on.
    open_, high, low, close = (np.round(values, 1) for values in (open_, high, low, close))
    high = np.maximum.reduce([high, open_, close])
    low = np.minimum.reduce([low, open_, close])
    volume = rng.lognormal(np.log(2e6), 1.0) * np.exp(0.35 * rng.standard_normal(count))
    volume[calm] *= 0.6
    spikes = rng.random(count) < 0.07
    volume[spikes] *= rng.uniform(2, 5, int(spikes.sum()))
    volume = np.round(volume, -3)
    keep = np.ones(count, dtype=bool)
    for begin in np.flatnonzero(rng.random(count) < 0.01):
        keep[begin : begin + int(rng.integers(1, 6))] = False
    shares = rng.uniform(5e7, 2e9)
    frame = pl.DataFrame(
        {
            "symbol": symbol,
            "name": symbol,
            "date": days,
            "open": open_,
            "high": high,
            "low": low,
            "close": close,
            "raw_close": close,
            "volume": volume,
            "amount": close * volume,
            "turnover_rate": volume * 100.0 / shares,
        }
    )
    return frame.filter(pl.Series(keep))


def _synthetic_panel() -> pl.DataFrame:
    rng = np.random.default_rng(20261221)
    days = _sessions(SESSIONS)
    panel = pl.concat([_symbol_bars(rng, days, f"S{index:03d}") for index in range(SYMBOLS)])
    return panel.sort(["symbol", "date"])


@pytest.fixture(scope="module")
def panel():
    return _synthetic_panel()


@pytest.fixture(scope="module")
def market(panel):
    fields: set[str] = {"amount", "raw_close", "turnover_rate"}
    for strategy_id in DECOMPOSERS:
        fields |= set(ENGINE.get(strategy_id).matrix_strategy.required_fields())
    return build_market_data_matrix(panel, field_columns=fields)


# Conditions the others imply, or that the panel never leaves as the only failing one.
_IMPLIED: dict[str, set[str]] = {
    "bollinger_squeeze": {"收盤 > 開盤", "收盤 > 前日收盤"},
    "bottom_reversal": {"收盤 > 前日收盤"},
    "consolidation_breakout": {"收盤 > MA20", "收盤 > 前日高點"},
    "pullback_resume": {"前 10 根曾收在 MA5 之下", "MA10 > MA20"},
    "strong_open": {"漲幅 > 3%"},
    "trend_breakout": {"收盤 > MA60"},
}


def _param_sets(strategy) -> list[tuple[str, dict]]:
    """Defaults, each switch flipped, every switch off, and each number at its bounds."""
    defaults = StrategyEngine.resolve_params(strategy)
    sets = [("default", defaults)]
    switches = []
    for item in strategy.meta.get("params", []):
        name = item["id"]
        if item.get("type") == "bool":
            switches.append(name)
            sets.append((f"{name}={not defaults[name]}", {**defaults, name: not defaults[name]}))
        elif item.get("type") in ("int", "float"):
            for bound in ("min", "max"):
                value = item.get(bound)
                if value is not None and value != defaults[name]:
                    sets.append((f"{name}={value}", {**defaults, name: value}))
    if len(switches) > 1:
        sets.append(("all switches off", {**defaults, **dict.fromkeys(switches, False)}))
    return sets


def _evaluate(strategy_id: str, market, params: dict):
    matrix_strategy = ENGINE.get(strategy_id).matrix_strategy
    with _activate_valid_bar_index(market.valid_bars):
        entry = np.asarray(matrix_strategy.compute_signals(market, params).entry) != 0
    conditions = strategy_conditions(strategy_id, matrix_strategy, market, params)
    reused_entry = strategy_entry(strategy_id, matrix_strategy, market, params, conditions)
    assert np.array_equal(reused_entry, entry)
    return entry, [np.asarray(condition.mask, dtype=bool) for condition in conditions]


def test_every_scheduled_builtin_strategy_has_a_funnel():
    scheduled = {
        meta["id"]
        for meta in ENGINE.list_strategies()
        if ENGINE.get(meta["id"]).execution_backend == "matrix_native"
    }
    assert set(DECOMPOSERS) == scheduled
    assert len(scheduled) == 20


@pytest.mark.parametrize("strategy_id", sorted(DECOMPOSERS))
def test_conditions_and_to_the_entry_on_every_cell(strategy_id, market):
    """Equal under every parameter set; with defaults the panel fires and exercises each condition.

    A condition that is the only one failing somewhere proves the panel can catch a change to it.
    """
    strategy = ENGINE.get(strategy_id)
    for label, params in _param_sets(strategy):
        entry, masks = _evaluate(strategy_id, market, params)
        conjunction = np.logical_and.reduce(masks) if masks else np.ones(market.shape, dtype=bool)
        mismatched = np.argwhere(conjunction != entry)
        assert mismatched.size == 0, f"{label}: first mismatched cells {mismatched[:5].tolist()}"

    params = StrategyEngine.resolve_params(strategy)
    entry, masks = _evaluate(strategy_id, market, params)
    conditions = strategy_conditions(strategy_id, strategy.matrix_strategy, market, params)
    assert entry.any()
    everywhere = np.ones(market.shape, dtype=bool)
    undecided = {
        condition.label
        for index, condition in enumerate(conditions)
        if not (
            np.logical_and.reduce([everywhere, *(m for k, m in enumerate(masks) if k != index)])
            & ~masks[index]
        ).any()
    }
    assert undecided == _IMPLIED.get(strategy_id, set())


def test_condition_values_and_labels_follow_the_parameters(market):
    strategy = ENGINE.get("ma_golden_cross")
    params = {**StrategyEngine.resolve_params(strategy), "vol_ratio_min": 1.7}
    conditions = strategy_conditions("ma_golden_cross", strategy.matrix_strategy, market, params)
    assert [condition.label for condition in conditions] == [
        "當日 MA5 上穿 MA20", "量比 ≥ 1.7", "收盤 > MA60",
    ]
    above = conditions[2]
    row, asset = np.argwhere(np.isfinite(above.threshold))[0]
    assert above.value_at(row, asset) == pytest.approx(float(market.close[row, asset]))
    assert conditions[1].threshold_at(row, asset) == 1.7

    off = {**params, "use_volume_filter": False}
    labels = [c.label for c in strategy_conditions("ma_golden_cross", strategy.matrix_strategy, market, off)]
    assert labels == ["當日 MA5 上穿 MA20", "收盤 > MA60"]


def _shown_percent(value: float, unit: str) -> float:
    return value * 100.0 if unit == funnel.FRACTION else value


@pytest.mark.parametrize("strategy_id", sorted(DECOMPOSERS))
def test_condition_units_match_the_scale_of_their_values(strategy_id, market):
    strategy = ENGINE.get(strategy_id)
    params = StrategyEngine.resolve_params(strategy)
    close = float(np.nanmedian(market.close))
    for condition in strategy_conditions(strategy_id, strategy.matrix_strategy, market, params):
        if condition.value is None or condition.unit == funnel.NUMBER:
            continue
        values = np.abs(np.asarray(condition.value, dtype=np.float64))
        typical = float(np.median(values[np.isfinite(values)]))
        unit, label = condition.unit, condition.label
        if unit in (funnel.FRACTION, funnel.PERCENT):
            assert 0.1 <= _shown_percent(typical, unit) <= 100.0, (label, unit, typical)
            if isinstance(condition.threshold, float) and "%" in label:
                assert f"{_shown_percent(condition.threshold, unit):g}%" in label, (label, unit)
        elif unit == funnel.PRICE:
            assert 0.5 <= typical / close <= 2.0, (label, typical)
        elif unit == funnel.RATIO:
            assert 0.1 <= typical <= 10.0, (label, typical)
        elif unit == funnel.AMOUNT:
            assert typical >= 1e4, (label, typical)
        else:
            assert unit == funnel.SHARES and typical >= 1.0, (label, unit)


def test_count_funnel_reports_cumulative_counts_near_misses_and_disjoint_pairs():
    universe = np.array([True, True, True, True, True, False])
    squeezed = np.array([True, True, False, False, False, True])
    breakout = np.array([False, False, True, True, False, True])
    volume = np.array([True, False, True, True, True, True])

    counts = count_funnel([squeezed, breakout, volume], universe)

    assert counts.universe == 5
    assert counts.alone == [2, 2, 4]
    assert counts.remaining == [2, 0, 0]
    assert [list(missing) for missing in counts.only_missing] == [[2, 3], [0], []]
    assert counts.disjoint_pairs == [(0, 1)]
    assert not counts.passed.any()


def test_count_funnel_without_conditions_passes_the_universe():
    universe = np.array([True, False, True])
    counts = count_funnel([], universe)
    assert counts.universe == 2
    assert counts.passed.tolist() == [True, False, True]


ETF_EVERY = 10


@pytest.fixture(scope="module")
def taiwan_panel(panel):
    code = (pl.col("symbol").str.slice(1).cast(pl.Int32) + 1000).cast(pl.Utf8) + ".TWSE"
    return panel.with_columns(code.alias("symbol"), code.alias("name"))


@pytest.fixture
def funnel_env(taiwan_panel, monkeypatch, tmp_path):
    """The service on the synthetic panel: every tenth symbol is an ETF, the cache is a dict."""
    strategy_funnel.clear_memo()
    as_of = taiwan_panel.get_column("date").max()
    symbols = sorted(taiwan_panel.get_column("symbol").unique().to_list())
    types = {symbol: "etf" if index % ETF_EVERY == 0 else "stock" for index, symbol in enumerate(symbols)}
    calls: list[date] = []
    history_state = {"state": "ok"}
    source = {"panel": taiwan_panel}

    def context(day: date) -> StrategyDataContext:
        history = source["panel"].filter(pl.col("date") <= day)
        return StrategyDataContext(
            asset_type="stock",
            timeframe="1d",
            as_of=day,
            current=history.filter(pl.col("date") == day),
            history=history,
            input_status={HISTORY: InputStatus(state=history_state["state"])},
            symbol_asset_types=types,
        )

    class _Screener:
        def __init__(self, repo, asset_type="stock"):
            assert asset_type == "stock"

        def build_strategy_context(self, engine, day, strategy_ids, **kwargs):
            calls.append(day)
            return context(day)

    cache: dict = {"as_of": as_of.isoformat(), "results": {}, "failures": {}}
    monkeypatch.setattr(strategy_funnel, "ScreenerService", _Screener)
    monkeypatch.setattr(strategy_funnel.strategy_cache, "read_cache", lambda *_args, **_kw: cache)
    repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    yield SimpleNamespace(
        repo=repo, cache=cache, calls=calls, context=context, as_of=as_of, types=types,
        history_state=history_state, data_dir=tmp_path, source=source,
    )
    strategy_funnel.clear_memo()


def _cache_result(env, strategy_id: str, total: int) -> None:
    env.cache["results"][strategy_id] = {"as_of": env.as_of.isoformat(), "total": total, "rows": []}


def _request(env):
    return SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(repo=env.repo, strategy_engine=ENGINE)))


@pytest.mark.parametrize("strategy_id", sorted(DECOMPOSERS))
def test_funnel_ends_on_the_engine_pick_count_and_never_counts_etfs(strategy_id, funnel_env):
    picks = ENGINE.run(strategy_id, funnel_env.context(funnel_env.as_of))
    _cache_result(funnel_env, strategy_id, picks.total)

    payload = strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, strategy_id)

    assert payload["funnel_total"] == picks.total
    assert payload["consistent"] is True
    assert payload["cached_total"] == picks.total
    assert payload["as_of"] == funnel_env.as_of.isoformat()
    conditions = payload["conditions"]
    assert payload["universe_count"] > 0
    assert (conditions[-1]["remaining"] if conditions else payload["universe_count"]) == picks.total
    listed = {s["symbol"] for c in conditions for s in c["only_missing_stocks"]}
    assert all(funnel_env.types[symbol] == "stock" for symbol in listed)
    for condition in conditions:
        assert condition["remaining"] <= condition["alone"] <= payload["universe_count"]
        stocks = condition["only_missing_stocks"]
        assert len(stocks) == min(condition["only_missing"], strategy_funnel.LISTED_STOCKS_LIMIT)
        assert [s["symbol"] for s in stocks] == sorted(s["symbol"] for s in stocks)


def test_funnel_lists_near_misses_with_the_failed_value(funnel_env):
    _cache_result(funnel_env, "ma_golden_cross", 0)
    payload = strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "ma_golden_cross")

    above_ma60 = payload["conditions"][2]
    assert above_ma60["label"] == "收盤 > MA60"
    assert (above_ma60["value_label"], above_ma60["threshold_label"]) == ("收盤", "MA60")
    for stock in above_ma60["only_missing_stocks"]:
        assert stock["name"] == stock["symbol"]
        assert stock["value"] == pytest.approx(stock["close"])
        assert stock["value"] <= stock["threshold"]


def test_funnel_flags_a_cached_total_it_does_not_reproduce(funnel_env):
    picks = ENGINE.run("bullish_alignment", funnel_env.context(funnel_env.as_of))
    _cache_result(funnel_env, "bullish_alignment", picks.total + 1)

    payload = strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "bullish_alignment")

    assert payload["funnel_total"] == picks.total
    assert payload["cached_total"] == picks.total + 1
    assert payload["consistent"] is False


def test_funnel_compares_with_the_cached_total_under_the_saved_display_limit(funnel_env):
    picks = ENGINE.run("bullish_alignment", funnel_env.context(funnel_env.as_of))
    assert picks.total > 2
    strategy_config.save_override(funnel_env.data_dir, "bullish_alignment", {"display_limit": 2})
    _cache_result(funnel_env, "bullish_alignment", 2)

    payload = strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "bullish_alignment")

    assert (payload["limit"], payload["funnel_total"], payload["consistent"]) == (2, picks.total, True)


def test_funnel_uses_saved_parameters_and_recomputes_when_they_change(funnel_env):
    _cache_result(funnel_env, "ma_golden_cross", 0)
    first = strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "ma_golden_cross")
    again = strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "ma_golden_cross")
    assert first["conditions"][1]["label"] == "量比 ≥ 1.2"
    assert again == first
    assert len(funnel_env.calls) == 1

    strategy_config.save_override(funnel_env.data_dir, "ma_golden_cross", {"params": {"vol_ratio_min": 1.7}})
    changed = strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "ma_golden_cross")

    assert changed["conditions"][1]["label"] == "量比 ≥ 1.7"
    assert len(funnel_env.calls) == 2


def test_funnel_is_not_kept_while_enriched_data_is_being_published(funnel_env, monkeypatch):
    _cache_result(funnel_env, "ma_golden_cross", 0)
    publishing = {"now": True}
    monkeypatch.setattr(strategy_funnel, "enriched_publication_incomplete", lambda *_args: publishing["now"])

    strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "ma_golden_cross")
    strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "ma_golden_cross")
    assert len(funnel_env.calls) == 2

    publishing["now"] = False
    strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "ma_golden_cross")
    strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "ma_golden_cross")
    assert len(funnel_env.calls) == 3


def test_funnel_computes_the_knn_votes_once(funnel_env, monkeypatch):
    picks = ENGINE.run("lorentzian_knn", funnel_env.context(funnel_env.as_of))
    _cache_result(funnel_env, "lorentzian_knn", picks.total)
    module = inspect.getmodule(type(ENGINE.get("lorentzian_knn").matrix_strategy))
    original, votes = module._knn_prediction, []

    def counted(*args):
        votes.append(args)
        return original(*args)

    monkeypatch.setattr(module, "_knn_prediction", counted)
    payload = strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "lorentzian_knn")

    assert (payload["funnel_total"], payload["consistent"]) == (picks.total, True)
    assert len(votes) == 1


def test_funnel_lists_the_close_the_strategy_list_shows(funnel_env):
    funnel_env.source["panel"] = funnel_env.source["panel"].with_columns(
        (pl.col("close") * 2).alias("raw_close")
    )
    _cache_result(funnel_env, "ma_golden_cross", 0)
    payload = strategy_funnel.strategy_funnel(funnel_env.repo, ENGINE, "ma_golden_cross")
    picks = ENGINE.run("bullish_alignment", funnel_env.context(funnel_env.as_of))

    closes = funnel_env.source["panel"].filter(pl.col("date") == funnel_env.as_of)
    close_of = dict(zip(closes["symbol"], closes["close"], strict=True))
    assert all(row["close"] == pytest.approx(close_of[row["symbol"]]) for row in picks.rows)
    listed = [s for c in payload["conditions"] for s in c["only_missing_stocks"]]
    assert listed
    assert all(s["close"] == pytest.approx(close_of[s["symbol"]], rel=1e-6) for s in listed)


def test_prepare_matrix_run_screens_with_the_strategy_it_is_given(funnel_env):
    registered = ENGINE.get("ma_golden_cross")
    snapshot = replace(registered, basic_filter={**registered.basic_filter, "amount_min": 123.0})
    params = StrategyEngine.resolve_params(snapshot)

    inputs = ENGINE.prepare_matrix_run(
        "ma_golden_cross", snapshot, funnel_env.context(funnel_env.as_of), params=params, overrides={}
    )

    assert inputs.config.basic_filter["amount_min"] == 123.0
    assert ENGINE.get("ma_golden_cross").basic_filter.get("amount_min") != 123.0


def _status(env, strategy_id: str) -> int:
    with pytest.raises(HTTPException) as raised:
        screener_api.get_strategy_funnel(strategy_id, _request(env))
    return raised.value.status_code


def test_funnel_endpoint_refuses_strategies_without_a_trustworthy_funnel(funnel_env):
    assert _status(funnel_env, "factor_rank_research") == 404
    assert _status(funnel_env, "no_such_strategy") == 404
    assert _status(funnel_env, "ma_golden_cross") == 404

    _cache_result(funnel_env, "ma_golden_cross", 0)
    funnel_env.cache["failures"]["ma_golden_cross"] = {"error": "boom"}
    assert _status(funnel_env, "ma_golden_cross") == 404


def test_funnel_endpoint_reports_a_decomposition_that_disagrees_with_the_strategy(
    funnel_env, monkeypatch
):
    def everything(market, params, module):
        return [funnel.Condition("all", np.ones(market.shape, dtype=bool))]

    monkeypatch.setitem(funnel.DECOMPOSERS, "ma_golden_cross", everything)
    _cache_result(funnel_env, "ma_golden_cross", 0)

    assert _status(funnel_env, "ma_golden_cross") == 409


def test_funnel_endpoint_reports_unreadable_or_unscreenable_inputs(funnel_env, monkeypatch):
    _cache_result(funnel_env, "ma_golden_cross", 0)
    funnel_env.history_state["state"] = "error"
    assert _status(funnel_env, "ma_golden_cross") == 503

    funnel_env.history_state["state"] = "ok"

    def refuse(*_args, **_kwargs):
        raise ValueError("coverage too low")

    monkeypatch.setattr(ENGINE, "prepare_matrix_run", refuse)
    assert _status(funnel_env, "ma_golden_cross") == 503


def test_funnel_endpoint_returns_the_payload(funnel_env):
    _cache_result(funnel_env, "ma_golden_cross", 0)
    payload = screener_api.get_strategy_funnel("ma_golden_cross", _request(funnel_env))
    assert payload["strategy_name"] == "MA 金叉"
    assert isinstance(payload["disjoint_pairs"], list)
