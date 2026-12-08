"""Risk defaults of the built-in strategies kept after the 2025-2026 strategy review."""
from __future__ import annotations

from pathlib import Path

import pytest

from app.strategy.engine import DEFAULT_BASIC_FILTER, StrategyEngine

BUILTIN_DIR = Path(__file__).resolve().parents[1] / "app" / "strategy" / "builtin"

# strategy id -> (STOP_LOSS, MAX_HOLD_DAYS, effective basic_filter amount_min, min_amount param)
KEPT = {
    "pullback_resume": (-0.12, 40, DEFAULT_BASIC_FILTER["amount_min"], 1e8),
    "swing_trend_confirmation": (-0.14, 40, DEFAULT_BASIC_FILTER["amount_min"], 1e8),
    "bullish_alignment": (-0.12, 40, 5e8, None),
    "trend_breakout": (-0.16, 40, 1e8, None),
    "consolidation_breakout": (-0.16, 40, 1e8, None),
}
REVERSALS = ("oversold_bounce", "n_day_low_reversal", "oversold_reversal", "bottom_reversal")


@pytest.fixture(scope="module")
def engine() -> StrategyEngine:
    return StrategyEngine(strategy_dirs=[BUILTIN_DIR])


@pytest.mark.parametrize("strategy_id", sorted(KEPT))
def test_kept_strategy_defaults(engine, strategy_id):
    stop_loss, max_hold_days, amount_min, min_amount_param = KEPT[strategy_id]
    s = engine.get(strategy_id)

    assert s.stop_loss == pytest.approx(stop_loss)
    assert s.max_hold_days == max_hold_days
    assert s.basic_filter["amount_min"] == pytest.approx(amount_min)
    assert s.meta["default_regime_filter"] == {"states": ["bull"]}
    params = {p["id"]: p["default"] for p in s.meta["params"]}
    assert params.get("min_amount") == min_amount_param


@pytest.mark.parametrize("strategy_id", sorted(KEPT))
def test_meta_basic_filter_merges_onto_the_engine_defaults(engine, strategy_id):
    """A META basic_filter replaces only the keys it names, so the other screens stay on."""
    basic_filter = engine.get(strategy_id).basic_filter
    for key, value in DEFAULT_BASIC_FILTER.items():
        if key != "amount_min":
            assert basic_filter[key] == value, key


@pytest.mark.parametrize("strategy_id", REVERSALS)
def test_reversal_strategies_have_no_default_regime_filter(engine, strategy_id):
    assert "default_regime_filter" not in engine.get(strategy_id).meta


def _strategy_file(meta_extra: str) -> str:
    return f'''
import polars as pl

META = {{"id": "regime_probe", "name": "probe", {meta_extra}}}


def filter(df, params):
    return pl.lit(True)
'''


@pytest.mark.parametrize(
    "value",
    [
        '{"states": []}',
        '{"states": ["strong"]}',
        '{"states": "bull"}',
        '{"states": ["bull"], "min_score": 50}',
        '["bull"]',
    ],
)
def test_an_invalid_default_regime_filter_fails_the_load(tmp_path, value):
    (tmp_path / "regime_probe.py").write_text(
        _strategy_file(f'"default_regime_filter": {value}'), encoding="utf-8"
    )

    engine = StrategyEngine(strategy_dirs=[tmp_path])

    assert not engine.has("regime_probe")
    assert "default_regime_filter" in engine.load_errors()[0]["error"]


@pytest.mark.parametrize(
    ("value", "expected"),
    [('{"states": ("bull", "bull")}', {"states": ["bull"]}), ("None", None)],
)
def test_a_valid_default_regime_filter_is_normalized(tmp_path, value, expected):
    (tmp_path / "regime_probe.py").write_text(
        _strategy_file(f'"default_regime_filter": {value}'), encoding="utf-8"
    )

    engine = StrategyEngine(strategy_dirs=[tmp_path])

    assert engine.load_errors() == []
    assert engine.get("regime_probe").meta["default_regime_filter"] == expected
