from __future__ import annotations

import copy
import json
import random
from datetime import date, timedelta
from types import SimpleNamespace

import polars as pl
import pytest

from app.services import pick_grades
from app.services.pick_grades import (
    assign_grades,
    grade_cached_payload,
    has_scoring,
    market_regime,
    scored_strategy_ids,
)
from app.services.regime_builder import BULL, build_regime_history
from app.taiwan.benchmarks import TAIEX
from app.taiwan.daily_store import TaiwanDailyStore

pytestmark = pytest.mark.usefixtures("deny_network")

BELOW = {"as_of": "2026-09-30", "status": "ok", "below_ma": True, "close": 90.0, "ma": 100.0}
ABOVE = {"as_of": "2026-09-30", "status": "ok", "below_ma": False, "close": 110.0, "ma": 100.0}
UNKNOWN = {"as_of": "2026-09-30", "status": "unavailable", "below_ma": None, "reason": "index_gap"}


def _rows(*scores, key: str = "score") -> list[dict]:
    rows = []
    for i, score in enumerate(scores):
        row = {"symbol": f"{1000 + i}.TWSE"}
        if score is not ...:
            row[key] = score
        rows.append(row)
    return rows


def _grades(results, sid="s", market_state=None, scored=("s",)) -> list[tuple]:
    graded = assign_grades(results, market_state, set(scored))
    return [(r["grade"], r["grade_reason"]) for r in graded[sid]["rows"]]


BUY = ("buy", None)
OUT = ("watch", "outside_top_n")
UNAVAILABLE = ("watch", "score_unavailable")
MARKET = ("watch", "market_below_ma20")


def test_top_five_are_buy_and_the_rest_watch():
    results = {"s": {"total": 7, "rows": _rows(90, 80, 70, 60, 50, 40, 30)}}

    assert _grades(results) == [BUY] * 5 + [OUT] * 2


def test_fewer_than_five_picks_are_all_buy():
    results = {"s": {"total": 3, "rows": _rows(90, 50, 10)}}

    assert _grades(results) == [BUY] * 3


def test_ties_keep_the_cached_order_across_the_cut():
    results = {"s": {"total": 7, "rows": _rows(90, 50, 50, 50, 50, 50, 50)}}
    graded = assign_grades(results, None, {"s"})["s"]["rows"]

    assert [r["symbol"] for r in graded] == [r["symbol"] for r in results["s"]["rows"]]
    assert [(r["grade"], r["grade_reason"]) for r in graded] == [BUY] * 5 + [OUT] * 2


@pytest.mark.parametrize("low", [0, 0.0, -1.5])
def test_a_literal_zero_or_negative_score_is_a_valid_low_score(low):
    results = {"s": {"total": 6, "rows": _rows(90, 80, 70, low, low, low)}}

    assert _grades(results) == [BUY] * 5 + [OUT]


@pytest.mark.parametrize("missing", [None, ..., float("nan"), float("inf"), "12", True])
def test_scored_strategy_with_an_unusable_score_is_watch_without_raising(missing):
    results = {"s": {"total": 2, "rows": _rows(90, missing)}}

    assert _grades(results) == [BUY, UNAVAILABLE]


def test_null_scores_ranked_last_are_watch_as_score_unavailable():
    results = {"s": {"total": 8, "rows": _rows(90, 80, 70, 60, 50, 0, None, None)}}

    assert _grades(results) == [BUY] * 5 + [OUT] + [UNAVAILABLE] * 2


def test_null_scores_inside_the_top_five_never_become_buy():
    results = {"s": {"total": 3, "rows": _rows(90, 0, None)}}

    assert _grades(results) == [BUY, BUY, UNAVAILABLE]


@pytest.mark.parametrize(
    "rows",
    [
        _rows(-1.5, -2.0, -3.0, -4.0, -5.0, -6.0),
        _rows(..., ..., ..., ..., ..., ...),
        _rows(None, None, None, None, None, None),
        _rows(0, 0, 0, 0, 0, 0),
    ],
    ids=["negative", "no_score_field", "null", "zero"],
)
def test_strategy_without_scoring_is_graded_by_rank_only(rows):
    results = {"s": {"total": 6, "rows": rows}}

    assert _grades(results, scored=()) == [BUY] * 5 + [OUT]


def test_market_below_ma_downgrades_every_buy_and_keeps_other_reasons():
    results = {
        "s": {"total": 7, "rows": _rows(90, None, 70, 0, 50, 40, 30)},
        "t": {"total": 2, "rows": _rows(-1, -2)},
    }
    graded = assign_grades(results, BELOW, {"s"})

    assert [(r["grade"], r["grade_reason"]) for r in graded["s"]["rows"]] == (
        [MARKET, UNAVAILABLE, MARKET, MARKET, MARKET, OUT, OUT]
    )
    assert [(r["grade"], r["grade_reason"]) for r in graded["t"]["rows"]] == [MARKET, MARKET]


@pytest.mark.parametrize("state", [ABOVE, UNKNOWN, None], ids=["passed", "unavailable", "none"])
def test_no_downgrade_unless_the_filter_applies(state):
    results = {"s": {"total": 2, "rows": _rows(90, 80)}}

    assert _grades(results, market_state=state) == [BUY, BUY]


@pytest.mark.parametrize(
    ("state", "expected"),
    [(BELOW, "applied"), (ABOVE, "passed"), (UNKNOWN, "unavailable"), (None, "unavailable")],
)
def test_market_filter_values(state, expected):
    assert pick_grades.market_filter(state) == expected


def test_inputs_are_not_mutated():
    shared_row = {"symbol": "2330.TWSE", "score": 90}
    results = {"s": {"total": 1, "as_of": "2026-09-30", "rows": [shared_row]}, "bad": None}
    before = copy.deepcopy(results)

    graded = assign_grades(results, BELOW, {"s"})

    assert results == before
    assert "grade" not in shared_row
    assert graded["s"]["rows"][0] is not shared_row
    assert graded["s"]["as_of"] == "2026-09-30"
    assert graded["bad"] is None


@pytest.mark.parametrize(
    ("scoring", "expected"),
    [
        ({}, False),
        (None, False),
        ({"rsi_14": 0}, False),
        ({"rsi_14": 1}, True),
        ({"rsi_14": 0, "ma20_bias": 0.5}, True),
        ({"rsi_14": -1}, False),
        ({"rsi_14": "x"}, False),
    ],
)
def test_has_scoring_matches_the_matrix_condition(scoring, expected):
    assert has_scoring(scoring) is expected


class _Engine:
    def __init__(self, strategies: dict[str, SimpleNamespace], broken: frozenset[str] = frozenset()):
        self.strategies = strategies
        self.broken = broken

    def has(self, sid):
        return sid in self.strategies or sid in self.broken

    def get(self, sid):
        if sid in self.broken:
            raise ValueError(f"unknown strategy: {sid}")
        return self.strategies[sid]


def _strategy(scoring, backend="matrix_native"):
    return SimpleNamespace(execution_backend=backend, meta={"scoring": scoring})


def _override(data_dir, sid, payload):
    path = data_dir / "user_data" / "strategy_overrides" / f"{sid}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


def test_scored_ids_follow_meta_and_overrides(tmp_path):
    engine = _Engine({
        "builtin": _strategy({"rsi_14": 1}),
        "replaced_empty": _strategy({"rsi_14": 1}),
        "custom_plain": _strategy({}),
        "custom_scored_later": _strategy({}),
    })
    _override(tmp_path, "replaced_empty", {"scoring_replace": True, "scoring": {}})
    _override(tmp_path, "custom_scored_later", {"scoring": {"ma20_bias": 1}})

    scored = scored_strategy_ids(engine, tmp_path, list(engine.strategies))

    assert scored == {"builtin", "custom_scored_later"}


def test_composite_is_graded_by_rank_only_even_with_saved_scoring(tmp_path):
    engine = _Engine({"combo": _strategy({}, backend="composite")})
    _override(tmp_path, "combo", {"scoring": {"rsi_14": 1}})
    results = {"combo": {"total": 2, "rows": _rows(80, 0)}}

    scored = scored_strategy_ids(engine, tmp_path, ["combo"])

    assert scored == set()
    assert _grades(results, sid="combo", scored=scored) == [BUY, BUY]


def test_strategies_the_engine_cannot_resolve_are_graded_by_rank_only(tmp_path):
    engine = _Engine({}, broken=frozenset({"broken_custom"}))

    assert scored_strategy_ids(engine, tmp_path, ["broken_custom", "gone"]) == set()
    assert scored_strategy_ids(None, tmp_path, ["any"]) == set()


def test_unreadable_overrides_fall_back_to_rank_only(tmp_path, monkeypatch):
    engine = _Engine({"s": _strategy({"rsi_14": 1})})

    def fail(*_args):
        raise OSError("locked")

    monkeypatch.setattr(pick_grades.strategy_config, "load_override", fail)

    assert scored_strategy_ids(engine, tmp_path, ["s"]) == set()


def test_reading_scoring_creates_nothing_on_disk(tmp_path):
    engine = _Engine({"s": _strategy({"rsi_14": 1})})

    scored_strategy_ids(engine, tmp_path, ["s"])

    assert list(tmp_path.iterdir()) == []


def test_payload_without_as_of_has_no_market_state_and_is_graded_by_rank():
    payload = {"as_of": None, "results": {"s": {"total": 6, "rows": _rows(1, 2, 3, 4, 5, 6)}}}

    out = grade_cached_payload(payload, None, None)

    assert out["market_state"] is None
    assert out["grading"] == {"top_n": 5, "market_filter": "unavailable"}
    assert [r["grade"] for r in out["results"]["s"]["rows"]] == ["buy"] * 5 + ["watch"]


def test_empty_payload_still_reports_grading():
    out = grade_cached_payload({"as_of": None, "results": {}, "updated_at": None}, None, None)

    assert out == {
        "as_of": None,
        "results": {},
        "updated_at": None,
        "market_state": None,
        "market_regime": None,
        "grading": {"top_n": 5, "market_filter": "unavailable"},
    }


def test_market_state_is_read_for_the_payload_as_of(tmp_path, monkeypatch):
    seen = []

    def state(data_dir, as_of, window=20):
        seen.append((data_dir, as_of.isoformat(), window))
        return BELOW

    monkeypatch.setattr(pick_grades, "compute_market_state", state)
    payload = {"as_of": "2026-09-30", "results": {"s": {"total": 1, "rows": _rows(9)}}}

    out = grade_cached_payload(payload, None, tmp_path)

    assert seen == [(tmp_path, "2026-09-30", 20), (tmp_path, "2026-09-30", 60)]
    assert out["market_state"] is BELOW
    assert out["grading"]["market_filter"] == "applied"
    assert out["results"]["s"]["rows"][0]["grade_reason"] == "market_below_ma20"


def test_a_failing_market_state_leaves_the_filter_unavailable(tmp_path, monkeypatch):
    def fail(*_args):
        raise RuntimeError("parquet unreadable")

    monkeypatch.setattr(pick_grades, "compute_market_state", fail)
    payload = {"as_of": "2026-09-30", "results": {"s": {"total": 1, "rows": _rows(9)}}}

    out = grade_cached_payload(payload, None, tmp_path)

    assert out["market_state"] is None
    assert out["market_regime"] is None
    assert out["grading"]["market_filter"] == "unavailable"
    assert out["results"]["s"]["rows"][0]["grade"] == "buy"


def _weekdays(count: int, end: date = date(2026, 9, 30)) -> list[date]:
    days: list[date] = []
    day = end
    while len(days) < count:
        if day.weekday() < 5:
            days.append(day)
        day -= timedelta(days=1)
    return sorted(days)


def _store_taiex(data_dir, days: list[date], closes: list[float]) -> None:
    for day in days:
        part = data_dir / "taiwan" / "daily" / f"date={day.isoformat()}"
        part.mkdir(parents=True, exist_ok=True)
        (part / "part.parquet").touch()
    TaiwanDailyStore(data_dir / "taiwan" / "index_daily").write_batch(
        pl.DataFrame(
            {
                "symbol": [TAIEX.symbol] * len(days),
                "date": days,
                "open": closes,
                "high": closes,
                "low": closes,
                "close": closes,
                "volume": [None] * len(days),
                "amount": [None] * len(days),
                "quote_ts": [None] * len(days),
            },
            schema={
                "symbol": pl.String, "date": pl.Date, "open": pl.Float64, "high": pl.Float64,
                "low": pl.Float64, "close": pl.Float64, "volume": pl.Float64,
                "amount": pl.Float64, "quote_ts": pl.Float64,
            },
        )
    )


def test_ma60_below_with_ma20_above_leaves_the_grades_unchanged(tmp_path):
    days = _weekdays(70)
    closes = [200.0] * 50 + [100.0] * 19 + [101.0]
    _store_taiex(tmp_path, days, closes)
    payload = {"as_of": days[-1].isoformat(), "results": {"s": {"total": 6, "rows": _rows(6, 5, 4, 3, 2, 1)}}}

    out = grade_cached_payload(payload, None, tmp_path)

    assert out["market_state"]["below_ma"] is False
    assert out["grading"]["market_filter"] == "passed"
    regime = out["market_regime"]
    assert regime["window"] == 60 and regime["status"] == "ok"
    assert regime["above_ma"] is False
    assert regime["close"] == 101.0 and regime["ma"] > 101.0
    assert "below_ma" not in regime
    assert [r["grade"] for r in out["results"]["s"]["rows"]] == ["buy"] * 5 + ["watch"]
    assert [r["grade_reason"] for r in out["results"]["s"]["rows"]][:5] == [None] * 5


def test_ma60_state_matches_the_regime_history_on_every_session(tmp_path):
    rng = random.Random(7)
    days = _weekdays(90)
    closes = [100.0]
    for _ in days[1:]:
        closes.append(round(closes[-1] * (1 + rng.uniform(-0.03, 0.03)), 2))
    _store_taiex(tmp_path, days, closes)

    history = build_regime_history(tmp_path)
    states = dict(zip(history["date"].to_list(), history["state"].to_list(), strict=True))

    assert len(states) == len(days) - 59
    assert len({state for state in states.values()}) == 2
    for day, state in states.items():
        regime = market_regime(tmp_path, day)
        assert regime["status"] == "ok"
        assert regime["above_ma"] is (state == BULL), day


def test_a_close_equal_to_the_ma60_is_not_above_it(tmp_path):
    days = _weekdays(60)
    _store_taiex(tmp_path, days, [100.0] * 60)

    regime = market_regime(tmp_path, days[-1])
    history = build_regime_history(tmp_path)

    assert regime["close"] == regime["ma"] == 100.0
    assert regime["above_ma"] is False
    assert history["state"].to_list() == ["bear"]


REGIME = ("watch", "market_below_ma60")
BULL_ONLY = {"trend": frozenset({"bull"})}


def _reasons(graded, sid) -> list[list[str]]:
    return [r["grade_reasons"] for r in graded[sid]["rows"]]


def test_bull_only_strategy_buys_become_watch_when_the_ma60_regime_is_bear():
    results = {
        "trend": {"total": 7, "rows": _rows(90, None, 70, 60, 50, 40, 30)},
        "reversal": {"total": 2, "rows": _rows(9, 8)},
    }

    graded = assign_grades(results, ABOVE, {"trend"}, regime="bear", regime_states=BULL_ONLY)

    assert [(r["grade"], r["grade_reason"]) for r in graded["trend"]["rows"]] == (
        [REGIME, UNAVAILABLE, REGIME, REGIME, REGIME, OUT, OUT]
    )
    assert _reasons(graded, "trend")[:2] == [["market_below_ma60"], ["score_unavailable"]]
    assert [(r["grade"], r["grade_reason"]) for r in graded["reversal"]["rows"]] == [BUY, BUY]
    assert _reasons(graded, "reversal") == [[], []]


@pytest.mark.parametrize("regime", ["bull", None], ids=["bull", "unavailable"])
def test_bull_only_strategy_keeps_its_buys_in_a_bull_or_unknown_regime(regime):
    results = {"trend": {"total": 2, "rows": _rows(9, 8)}}

    graded = assign_grades(results, ABOVE, set(), regime=regime, regime_states=BULL_ONLY)

    assert [(r["grade"], r["grade_reason"]) for r in graded["trend"]["rows"]] == [BUY, BUY]


def test_ma20_and_ma60_downgrades_both_list_their_reasons():
    results = {"trend": {"total": 1, "rows": _rows(9)}, "reversal": {"total": 1, "rows": _rows(9)}}

    graded = assign_grades(results, BELOW, set(), regime="bear", regime_states=BULL_ONLY)

    row = graded["trend"]["rows"][0]
    assert (row["grade"], row["grade_reason"]) == MARKET
    assert row["grade_reasons"] == ["market_below_ma20", "market_below_ma60"]
    assert graded["reversal"]["rows"][0]["grade_reasons"] == ["market_below_ma20"]


def test_a_bear_only_strategy_is_downgraded_above_the_ma60():
    results = {"s": {"total": 1, "rows": _rows(9)}}

    graded = assign_grades(results, None, set(), regime="bull", regime_states={"s": {"bear"}})

    assert graded["s"]["rows"][0]["grade_reasons"] == ["market_above_ma60"]


@pytest.mark.parametrize(
    ("regime", "expected"),
    [
        ({"status": "ok", "above_ma": True}, "bull"),
        ({"status": "ok", "above_ma": False}, "bear"),
        ({"status": "unavailable", "above_ma": None, "reason": "index_gap"}, None),
        ({"status": "ok", "above_ma": None}, None),
        (None, None),
    ],
)
def test_regime_state_maps_the_market_regime_onto_the_builder_states(regime, expected):
    assert pick_grades.regime_state(regime) == expected


def test_regime_filters_read_meta_and_skip_unresolvable_strategies():
    engine = _Engine(
        {
            "trend": SimpleNamespace(meta={"default_regime_filter": {"states": ["bull"]}}),
            "reversal": SimpleNamespace(meta={}),
            "explicit_none": SimpleNamespace(meta={"default_regime_filter": None}),
        },
        broken=frozenset({"broken_custom"}),
    )

    filters = pick_grades.regime_filters(engine, ["trend", "reversal", "explicit_none", "broken_custom", "gone"])

    assert filters == {"trend": frozenset({"bull"})}
    assert pick_grades.regime_filters(None, ["trend"]) == {}


def _regime_engine():
    return _Engine({
        "trend": SimpleNamespace(execution_backend="matrix_native",
                                 meta={"scoring": {}, "default_regime_filter": {"states": ["bull"]}}),
        "reversal": SimpleNamespace(execution_backend="matrix_native", meta={"scoring": {}}),
    })


def test_payload_downgrades_bull_only_strategies_below_the_ma60(tmp_path):
    days = _weekdays(70)
    _store_taiex(tmp_path, days, [200.0] * 50 + [100.0] * 19 + [101.0])
    rows = _rows(6, 5, 4, 3, 2, 1)
    payload = {
        "as_of": days[-1].isoformat(),
        "results": {"trend": {"total": 6, "rows": rows}, "reversal": {"total": 6, "rows": rows}},
    }

    out = grade_cached_payload(payload, _regime_engine(), tmp_path)

    assert out["grading"]["market_filter"] == "passed"
    assert out["market_regime"]["above_ma"] is False
    trend = out["results"]["trend"]["rows"]
    assert [(r["grade"], r["grade_reason"]) for r in trend] == [REGIME] * 5 + [OUT]
    assert [r["grade"] for r in out["results"]["reversal"]["rows"]] == ["buy"] * 5 + ["watch"]


@pytest.mark.parametrize(
    ("closes", "before", "on_the_day", "grades"),
    [
        ([130.0] * 40 + [100.0] * 28 + [140.0, 115.0], BULL, "bear", [REGIME]),
        ([100.0] * 69 + [130.0], "bear", BULL, [BUY]),
    ],
    ids=["crossing_below", "crossing_above"],
)
def test_the_ma60_downgrade_reads_the_signal_day_not_the_session_before(tmp_path, closes, before, on_the_day, grades):
    days = _weekdays(70)
    _store_taiex(tmp_path, days, closes)
    history = build_regime_history(tmp_path)
    states = dict(zip(history["date"].to_list(), history["state"].to_list(), strict=True))
    payload = {"as_of": days[-1].isoformat(), "results": {"trend": {"total": 1, "rows": _rows(9)}}}

    out = grade_cached_payload(payload, _regime_engine(), tmp_path)

    assert (states[days[-2]], states[days[-1]]) == (before, on_the_day)
    assert out["grading"]["market_filter"] == "passed"
    assert [(r["grade"], r["grade_reason"]) for r in out["results"]["trend"]["rows"]] == grades


def test_payload_keeps_bull_only_buys_when_the_ma60_is_unavailable(tmp_path):
    days = _weekdays(30)
    _store_taiex(tmp_path, days, [100.0] * 30)
    payload = {"as_of": days[-1].isoformat(), "results": {"trend": {"total": 1, "rows": _rows(9)}}}

    out = grade_cached_payload(payload, _regime_engine(), tmp_path)

    assert out["market_regime"]["status"] == "unavailable"
    assert out["results"]["trend"]["rows"][0]["grade"] == "buy"
    assert out["results"]["trend"]["rows"][0]["grade_reasons"] == []


def test_ma60_without_enough_sessions_is_unavailable_and_grades_by_ma20(tmp_path):
    days = _weekdays(30)
    _store_taiex(tmp_path, days, [100.0] * 29 + [90.0])
    payload = {"as_of": days[-1].isoformat(), "results": {"s": {"total": 1, "rows": _rows(9)}}}

    out = grade_cached_payload(payload, None, tmp_path)

    assert out["market_regime"]["status"] == "unavailable"
    assert out["market_regime"]["reason"] == "insufficient_history"
    assert out["market_regime"]["above_ma"] is None
    assert out["results"]["s"]["rows"][0]["grade_reason"] == "market_below_ma20"
