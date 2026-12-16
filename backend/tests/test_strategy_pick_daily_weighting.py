"""Signal-day equal-weight statistics beside the per-pick ones, over synthetic outcome rows."""
from __future__ import annotations

from datetime import date, timedelta

import polars as pl
import pytest

from app.services.strategy_pick_performance import (
    COMPLETED,
    HORIZONS,
    PENDING,
    AdjustmentState,
    summarize,
)

OK = AdjustmentState("ok", covered_from=date(2020, 1, 1), covered_through=date(2030, 1, 1))
D = [date(2026, 10, 1) + timedelta(days=i) for i in range(10)]


def _outcomes(picks: list[tuple]) -> pl.DataFrame:
    """One row per (signal_date, ret_1, bench_ret_1); other horizons are pending."""
    rows = []
    for i, (signal_date, ret, bench) in enumerate(picks):
        row = {
            "signal_date": signal_date,
            "strategy_id": "s",
            "symbol": f"{1000 + i}.TWSE",
            "status": COMPLETED,
            "limit_check": "checked",
            "excluded_reason": None,
            "provenance": "recorded",
            "absent_since": None,
        }
        for k in HORIZONS:
            value = ret if k == 1 else None
            benchmark = bench if value is not None else None
            row |= {
                f"ret_{k}": value,
                f"reason_{k}": None if value is not None else PENDING,
                f"stale_{k}": False,
                f"bench_ret_{k}": benchmark,
                f"excess_ret_{k}": value - benchmark if value is not None and benchmark is not None else None,
            }
        rows.append(row)
    schema: dict[str, pl.DataType] = {
        "signal_date": pl.Date, "strategy_id": pl.String, "symbol": pl.String, "status": pl.String,
        "limit_check": pl.String, "excluded_reason": pl.String, "provenance": pl.String, "absent_since": pl.Date,
    }
    for k in HORIZONS:
        schema |= {
            f"ret_{k}": pl.Float64, f"reason_{k}": pl.String, f"stale_{k}": pl.Boolean,
            f"bench_ret_{k}": pl.Float64, f"excess_ret_{k}": pl.Float64,
        }
    return pl.DataFrame(rows, schema=schema)


def _horizon(picks: list[tuple], k: str = "1") -> dict:
    return summarize(_outcomes(picks), OK, D[-1])["strategies"][0]["horizons"][k]


def test_one_crowded_day_flips_the_sign_between_per_pick_and_daily_means():
    picks = [(D[0], 0.02, None)] * 8 + [(D[1], -0.03, None), (D[2], -0.03, None)]

    h = _horizon(picks)

    assert h["sample_count"] == 10 and h["sample_days"] == 3
    assert h["mean_return"] == pytest.approx(0.01)
    assert h["median_return"] == pytest.approx(0.02)
    assert h["positive_ratio"] == pytest.approx(0.8)
    assert h["daily_mean_return"] == pytest.approx(-0.04 / 3)
    assert h["daily_median_return"] == pytest.approx(-0.03)
    assert h["daily_positive_ratio"] == pytest.approx(1 / 3)
    assert h["mean_return"] > 0 > h["daily_mean_return"]
    assert h["max_day_share"] == pytest.approx(0.8)
    assert h["max_day_date"] == D[0].isoformat()


def test_benchmark_and_excess_use_only_picks_and_days_with_a_benchmark_return():
    picks = [
        (D[0], 0.05, 0.02), (D[0], 0.01, 0.02), (D[0], 0.04, None),
        (D[1], -0.01, None),
        (D[2], 0.00, 0.01),
    ]

    h = _horizon(picks)

    assert h["sample_days"] == 3
    assert h["daily_mean_return"] == pytest.approx(((0.05 + 0.01 + 0.04) / 3 - 0.01 + 0.0) / 3)
    assert h["benchmark_sample_days"] == 2
    assert h["daily_mean_benchmark_return"] == pytest.approx((0.02 + 0.01) / 2)
    assert h["daily_mean_excess_return"] == pytest.approx(((0.03 - 0.01) / 2 - 0.01) / 2)
    assert h["daily_beat_benchmark_ratio"] == pytest.approx(0.5)
    assert h["benchmark_sample_count"] == 3
    assert h["mean_excess_return"] == pytest.approx((0.03 - 0.01 - 0.01) / 3)
    assert h["beat_benchmark_ratio"] == pytest.approx(1 / 3)


def test_a_day_beats_the_benchmark_when_its_mean_excess_is_positive():
    picks = [(D[0], 0.05, 0.0), (D[0], -0.01, 0.0), (D[1], -0.02, 0.0)]

    h = _horizon(picks)

    assert h["daily_beat_benchmark_ratio"] == pytest.approx(0.5)
    assert h["beat_benchmark_ratio"] == pytest.approx(1 / 3)


def test_picks_without_a_return_for_the_horizon_are_left_out_of_every_daily_figure():
    picks = [(D[0], 0.02, 0.01), (D[0], None, None), (D[1], None, None), (D[1], None, None)]

    h = _horizon(picks)

    assert h["sample_count"] == 1 and h["sample_days"] == 1
    assert h["pending_count"] == 3
    assert h["daily_mean_return"] == pytest.approx(0.02)
    assert h["daily_positive_ratio"] == 1.0
    assert h["benchmark_sample_days"] == 1
    assert h["daily_mean_excess_return"] == pytest.approx(0.01)
    assert h["max_day_share"] == 1.0 and h["max_day_date"] == D[0].isoformat()


def test_a_horizon_without_samples_has_no_daily_figures():
    h = _horizon([(D[0], 0.02, None)], k="20")

    assert h["sample_count"] == 0
    assert h["benchmark_sample_days"] == 0
    for name in (
        "daily_mean_return", "daily_median_return", "daily_positive_ratio", "daily_mean_benchmark_return",
        "daily_mean_excess_return", "daily_beat_benchmark_ratio", "max_day_share", "max_day_date",
    ):
        assert h[name] is None, name


def test_ties_for_the_largest_day_name_the_earliest_one():
    h = _horizon([(D[3], 0.01, None), (D[3], 0.01, None), (D[1], 0.01, None), (D[1], 0.01, None)])

    assert h["max_day_share"] == pytest.approx(0.5)
    assert h["max_day_date"] == D[1].isoformat()
