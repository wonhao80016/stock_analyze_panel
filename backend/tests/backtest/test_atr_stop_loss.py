"""ATR stop: a fixed line at entry price - mult x ATR(14) of the entry's signal bar."""
from __future__ import annotations

from datetime import date, timedelta

import polars as pl
import pytest

from app.backtest.engine import BacktestEngine, MatcherConfig
from app.strategy.engine import StrategyEngine

START = date(2024, 1, 1)
NAN = float("nan")


def _panel(bars: list[tuple], symbol: str = "A", raw_scales: list[float] | None = None) -> pl.DataFrame:
    """bars are (open, high, low, close, atr_14) on consecutive days."""
    rows = []
    for day, (open_, high, low, close, atr) in enumerate(bars):
        scale = raw_scales[day] if raw_scales else 1.0
        rows.append({
            "symbol": symbol,
            "name": symbol,
            "date": START + timedelta(days=day),
            "open": open_,
            "high": high,
            "low": low,
            "close": close,
            "raw_close": close * scale,
            "volume": 100_000.0,
            "score": 1.0,
            "atr_14": atr,
            "signal_limit_up": False,
            "signal_limit_down": False,
        })
    return pl.DataFrame(rows)


def _mask(panel: pl.DataFrame, days: set[int]) -> pl.Series:
    return pl.Series([(d - START).days in days for d in panel["date"]], dtype=pl.Boolean)


def _config(**kwargs) -> MatcherConfig:
    base = {
        "entry_fill": "open_t+1",
        "exit_fill": "close_t",
        "fees_pct": 0,
        "slippage_bps": 0,
        "max_positions": 1,
        "initial_capital": 100_000,
    }
    base.update(kwargs)
    return MatcherConfig(**base)


def _both_modes(panel: pl.DataFrame, config: MatcherConfig, signal_days: set[int] = frozenset({0})):
    entries = _mask(panel, set(signal_days))
    exits = _mask(panel, set())
    engine = BacktestEngine(repo=None)
    full = engine.simulate_independent_candidates(panel, entries, exits, config)
    portfolio = engine.simulate_portfolio(panel, entries, exits, config)
    return full, portfolio


def _exit(result) -> tuple[str, float, str]:
    (trade,) = result.trades
    return trade.exit_date, trade.exit_price_adj, trade.exit_reason


# Signal on day 0 with ATR 1; the entry bar and later bars carry other ATRs that must not move the line.
LOCKED_BARS = [
    (10.0, 10.0, 10.0, 10.0, 1.0),
    (10.0, 10.0, 9.9, 10.0, 0.1),
    (10.0, 10.0, 9.5, 10.0, 0.1),
    (10.0, 10.0, 8.5, 10.0, 5.0),
    (9.0, 9.0, 7.5, 8.0, 5.0),
    (8.0, 8.0, 8.0, 8.0, 5.0),
]


def test_stop_is_entry_minus_mult_times_the_signal_bar_atr_in_both_modes():
    full, portfolio = _both_modes(_panel(LOCKED_BARS), _config(stop_loss_atr_mult=2.0))

    # Line 10 - 2 x 1 = 8: day 2 (low 9.5) would stop on the entry bar's ATR 0.1 and day 3
    # (low 8.5) never would on the later ATR 5; only the locked line stops on day 4.
    expected = (str(START + timedelta(days=4)), 8.0, "stop_loss")
    assert _exit(full) == expected
    assert _exit(portfolio) == expected
    assert full.stats["execution"]["stop_atr_missing"] == 0
    assert portfolio.stats["execution"]["stop_atr_missing"] == 0


def test_close_t_entry_locks_the_atr_of_its_own_signal_bar():
    bars = [
        (10.0, 10.0, 10.0, 10.0, 1.0),
        (10.0, 10.0, 8.9, 10.0, 0.1),
        (10.0, 10.0, 7.5, 10.0, 0.1),
    ]
    full, portfolio = _both_modes(_panel(bars), _config(entry_fill="close_t", stop_loss_atr_mult=1.0))

    expected = (str(START + timedelta(days=1)), 9.0, "stop_loss")
    assert _exit(full) == expected
    assert _exit(portfolio) == expected


@pytest.mark.parametrize("signal_atr", [NAN, 0.0])
def test_unusable_signal_bar_atr_falls_back_to_the_pct_stop_and_is_counted(signal_atr):
    bars = [
        (10.0, 10.0, 10.0, 10.0, signal_atr),
        (10.0, 10.0, 10.0, 10.0, 1.0),
        (10.0, 10.0, 9.2, 10.0, 1.0),
        (10.0, 10.0, 8.5, 10.0, 1.0),
        (9.0, 9.0, 9.0, 9.0, 1.0),
    ]
    config = _config(stop_loss_pct=-0.10, stop_loss_atr_mult=0.5)
    full, portfolio = _both_modes(_panel(bars), config)

    # The entry bar's ATR 1 would put the line at 9.5 and stop on day 2; the pct line is 9.
    expected = (str(START + timedelta(days=3)), 9.0, "stop_loss")
    assert _exit(full) == expected
    assert _exit(portfolio) == expected
    assert full.stats["execution"]["stop_atr_missing"] == 1
    assert portfolio.stats["execution"]["stop_atr_missing"] == 1


def test_atr_stop_without_a_pct_stop_keeps_no_stop_when_atr_is_missing():
    bars = [
        (10.0, 10.0, 10.0, 10.0, NAN),
        (10.0, 10.0, 10.0, 10.0, 1.0),
        (10.0, 10.0, 1.0, 10.0, 1.0),
        (10.0, 10.0, 10.0, 10.0, 1.0),
    ]
    full, portfolio = _both_modes(_panel(bars), _config(stop_loss_atr_mult=3.0))

    assert full.trades[0].exit_reason != "stop_loss"
    assert portfolio.trades[0].exit_reason != "stop_loss"
    assert full.stats["execution"]["stop_atr_missing"] == 1


@pytest.mark.parametrize(
    ("stop_loss_pct", "expected_line"),
    [
        pytest.param(-0.12, 9.0, id="atr-tighter"),
        pytest.param(-0.05, 9.5, id="pct-tighter"),
    ],
)
def test_pct_and_atr_stops_together_use_the_tighter_line(stop_loss_pct, expected_line):
    bars = [
        (10.0, 10.0, 10.0, 10.0, 1.0),
        (10.0, 10.0, 10.0, 10.0, 1.0),
        (10.0, 10.0, 8.0, 10.0, 1.0),
        (10.0, 10.0, 10.0, 10.0, 1.0),
    ]
    config = _config(stop_loss_pct=stop_loss_pct, stop_loss_atr_mult=1.0)
    full, portfolio = _both_modes(_panel(bars), config)

    expected = (str(START + timedelta(days=2)), expected_line, "stop_loss")
    assert _exit(full) == expected
    assert _exit(portfolio) == expected


def test_runs_without_atr_stop_report_no_atr_counter():
    full, portfolio = _both_modes(_panel(LOCKED_BARS), _config(stop_loss_pct=-0.1))

    assert "stop_atr_missing" not in full.stats["execution"]
    assert "stop_atr_missing" not in portfolio.stats["execution"]


def test_atr_stop_holds_across_an_ex_dividend_date():
    # Adjusted bars are continuous; before the ex-date (day 3) the traded price is 1.1x adjusted.
    bars = [
        (10.0, 10.0, 10.0, 10.0, 1.0),
        (10.0, 10.0, 10.0, 10.0, 1.0),
        (10.0, 10.0, 9.5, 10.0, 1.0),
        (9.0, 9.0, 7.5, 8.0, 1.0),
        (8.0, 8.0, 8.0, 8.0, 1.0),
    ]
    panel = _panel(bars, symbol="2330.TWSE", raw_scales=[1.1, 1.1, 1.1, 1.0, 1.0])
    full, portfolio = _both_modes(panel, _config(stop_loss_atr_mult=2.0))

    for result in (full, portfolio):
        (trade,) = result.trades
        assert trade.exit_reason == "stop_loss"
        assert trade.exit_date == str(START + timedelta(days=3))
        assert trade.entry_price == pytest.approx(11.0)
        assert trade.entry_price_adj == pytest.approx(10.0)
        # The adjusted line 10 - 2 x 1 = 8 trades at 8 after the ex-date, not at 11 - 2 = 9.
        assert trade.exit_price_adj == pytest.approx(8.0)
        assert trade.exit_price == pytest.approx(8.0)


_MODULE = """import polars as pl
META = {"id": "atr_mod", "name": "atr_mod", "asset_types": ["stock"], "timeframes": ["1d"]}
EXECUTION_BACKEND = "polars_expr"
STOP_LOSS = -0.1
{extra}
def filter(df, params):
    return pl.col("close") > 0
"""


@pytest.mark.parametrize(("extra", "expected"), [("STOP_LOSS_ATR_MULT = 3.0", 3.0), ("", None)])
def test_strategy_module_declares_the_atr_multiple(tmp_path, extra, expected):
    path = tmp_path / "atr_mod.py"
    path.write_text(_MODULE.replace("{extra}", extra), encoding="utf-8")

    strategy = StrategyEngine._load_file(path)

    assert strategy.stop_loss_atr_mult == expected
    assert strategy.stop_loss == -0.1
