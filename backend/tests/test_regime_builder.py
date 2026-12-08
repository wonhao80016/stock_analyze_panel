from __future__ import annotations

import logging
from datetime import date, timedelta

import polars as pl
import pytest

from app.backtest.regime_alignment import build_regime_filter_mask
from app.services import regime_builder
from app.taiwan.benchmarks import TAIEX, TPEX_INDEX
from app.taiwan.daily_store import TaiwanDailyStore


def _sessions(count: int, start: date = date(2025, 1, 2)) -> list[date]:
    days: list[date] = []
    day = start
    while len(days) < count:
        if day.weekday() < 5:
            days.append(day)
        day += timedelta(days=1)
    return days


def _write_index(data_dir, symbol: str, days: list[date], closes: list[float | None]) -> None:
    TaiwanDailyStore(data_dir / "taiwan" / "index_daily").write_batch(
        pl.DataFrame(
            {
                "symbol": [symbol] * len(days),
                "date": days,
                "open": closes,
                "high": closes,
                "low": closes,
                "close": closes,
                "volume": [None] * len(days),
                "amount": [None] * len(days),
                "quote_ts": [None] * len(days),
            },
            schema_overrides={
                "close": pl.Float64,
                "open": pl.Float64,
                "high": pl.Float64,
                "low": pl.Float64,
                "volume": pl.Float64,
                "amount": pl.Float64,
                "quote_ts": pl.Int64,
            },
        )
    )


def _research_definition(days: list[date], closes: list[float]) -> pl.DataFrame:
    """The regime injected by the strategy research: close above its 60-row mean."""
    frame = (
        pl.DataFrame({"date": days, "close": closes})
        .with_columns(pl.col("close").rolling_mean(60).alias("ma60"))
        .filter(pl.col("ma60").is_not_null())
    )
    above = frame["close"] > frame["ma60"]
    return pl.DataFrame({
        "date": frame["date"],
        "state": ["bull" if a else "bear" for a in above],
        "score": [100.0 if a else 0.0 for a in above],
    })


def test_the_first_regime_row_is_the_60th_session(tmp_path):
    days = _sessions(61)
    _write_index(tmp_path, TAIEX.symbol, days[:59], [100.0] * 59)
    assert regime_builder.build_regime_history(tmp_path).is_empty()

    _write_index(tmp_path, TAIEX.symbol, days[59:], [101.0, 100.0])
    regime = regime_builder.build_regime_history(tmp_path)

    assert regime["date"].to_list() == days[59:]
    # 60th: 101 > mean(59x100, 101); 61st: 100 < mean(58x100, 101, 100).
    assert regime["state"].to_list() == ["bull", "bear"]
    assert regime["score"].to_list() == [100.0, 0.0]


def test_a_close_equal_to_its_ma60_is_bear(tmp_path):
    days = _sessions(60)
    _write_index(tmp_path, TAIEX.symbol, days, [100.0] * 60)

    regime = regime_builder.build_regime_history(tmp_path)

    assert regime.rows() == [(days[-1], "bear", 0.0)]


def test_no_row_carries_a_null_and_only_taiex_counts(tmp_path):
    days = _sessions(80)
    closes = [100.0 + (i % 7) for i in range(80)]
    _write_index(tmp_path, TAIEX.symbol, days, closes)
    _write_index(tmp_path, TPEX_INDEX.symbol, days, [1.0] * 80)
    _write_index(tmp_path, TAIEX.symbol, [days[-1] + timedelta(days=3)], [None])

    regime = regime_builder.build_regime_history(tmp_path)

    assert regime.schema == {"date": pl.Date, "state": pl.Utf8, "score": pl.Float64}
    assert regime.null_count().row(0) == (0, 0, 0)
    assert regime.height == 80 - 59
    assert regime["date"].max() == days[-1]
    assert regime.equals(_research_definition(days, closes))


def test_the_regime_matches_the_research_definition(tmp_path):
    days = _sessions(150)
    closes = [100.0 + 10 * ((i // 9) % 3) - (i % 5) for i in range(150)]
    _write_index(tmp_path, TAIEX.symbol, days, closes)

    regime = regime_builder.build_regime_history(tmp_path)

    assert regime.equals(_research_definition(days, closes))
    assert set(regime["state"].to_list()) == {"bull", "bear"}


def test_entries_follow_the_previous_sessions_state(tmp_path):
    """The builder stores each session's own state; the backtest shifts it to T-1."""
    days = _sessions(62)
    _write_index(tmp_path, TAIEX.symbol, days, [100.0] * 59 + [101.0, 100.0, 99.0])
    regime = regime_builder.build_regime_history(tmp_path)
    by_date = {row["date"]: row for row in regime.iter_rows(named=True)}
    assert [by_date[d]["state"] for d in days[59:]] == ["bull", "bear", "bear"]

    labels = tuple(str(d) for d in days[59:])
    mask = build_regime_filter_mask(
        labels, {"states": ["bull"]}, by_date, required_start=days[60], required_end=days[61]
    )

    assert mask.tolist() == [True, True, False]


def test_a_missing_file_is_computed_from_the_index_store(tmp_path):
    days = _sessions(70)
    _write_index(tmp_path, TAIEX.symbol, days, [100.0 + i for i in range(70)])
    assert not regime_builder.regime_path(tmp_path).exists()

    loaded = regime_builder.load_regime_history(tmp_path)

    assert loaded.equals(regime_builder.build_regime_history(tmp_path))
    assert loaded.height == 11
    assert not regime_builder.regime_path(tmp_path).exists()


def test_a_stored_file_is_read_as_is(tmp_path):
    stored = pl.DataFrame({"date": [date(2025, 1, 2)], "state": ["bull"], "score": [100.0]})
    path = regime_builder.regime_path(tmp_path)
    path.parent.mkdir(parents=True)
    stored.write_parquet(path)

    assert regime_builder.load_regime_history(tmp_path).equals(stored)


def test_refresh_replaces_the_file_whole(tmp_path):
    days = _sessions(70)
    _write_index(tmp_path, TAIEX.symbol, days, [100.0 + i for i in range(70)])
    path = regime_builder.regime_path(tmp_path)
    path.parent.mkdir(parents=True)
    pl.DataFrame({"date": [date(2000, 1, 3)], "state": ["bear"], "score": [0.0]}).write_parquet(path)

    written = regime_builder.refresh_regime_history(tmp_path)

    assert pl.read_parquet(path).equals(written)
    assert written.equals(regime_builder.build_regime_history(tmp_path))
    assert [p.name for p in path.parent.iterdir()] == ["part.parquet"]


def test_a_failed_refresh_keeps_the_old_file_and_leaves_no_temporary(tmp_path, monkeypatch):
    days = _sessions(70)
    _write_index(tmp_path, TAIEX.symbol, days, [100.0 + i for i in range(70)])
    path = regime_builder.regime_path(tmp_path)
    path.parent.mkdir(parents=True)
    old = pl.DataFrame({"date": [date(2000, 1, 3)], "state": ["bear"], "score": [0.0]})
    old.write_parquet(path)

    def fail(self, file, *args, **kwargs):
        with open(file, "wb") as handle:
            handle.write(b"torn")
        raise OSError("disk full")

    monkeypatch.setattr(pl.DataFrame, "write_parquet", fail)
    with pytest.raises(OSError, match="disk full"):
        regime_builder.refresh_regime_history(tmp_path)
    monkeypatch.undo()

    assert pl.read_parquet(path).equals(old)
    assert [p.name for p in path.parent.iterdir()] == ["part.parquet"]


class _IndexService:
    def __init__(self, ensure_error: Exception | None = None) -> None:
        self.ensure_calls: list[tuple] = []
        self.ensure_error = ensure_error

    def read_range(self, symbol, start, end, *, refresh_current_month=False):
        return pl.DataFrame({"date": [date(2026, 9, 30)]})

    def ensure_range(self, symbol, start, end, *, refresh_current_month=False):
        self.ensure_calls.append((symbol, start, end))
        if self.ensure_error is not None:
            raise self.ensure_error


@pytest.fixture
def pipeline_data(tmp_path, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    TaiwanDailyStore(tmp_path / "taiwan" / "daily").write_batch(
        pl.DataFrame({
            "symbol": ["2330.TWSE", "2330.TWSE"],
            "date": [date(2024, 1, 2), date(2024, 1, 3)],
            "close": [590.0, 593.0],
        }).with_columns(
            *(pl.lit(None, dtype=pl.Float64).alias(c) for c in ("open", "high", "low", "volume", "amount")),
            pl.lit(None, dtype=pl.Int64).alias("quote_ts"),
        )
    )
    days = _sessions(70, start=date(2023, 9, 1))
    _write_index(tmp_path, TAIEX.symbol, days, [100.0 + i for i in range(70)])
    return tmp_path


@pytest.mark.real_benchmark_refresh
def test_the_benchmark_refresh_backfills_before_the_first_stock_session_and_writes_the_regime(
    pipeline_data, monkeypatch
):
    from unittest.mock import patch

    from app.jobs import daily_pipeline

    service = _IndexService()
    with (
        patch("app.taiwan.index_daily.get_index_daily_service", return_value=service),
        patch("app.taiwan.realtime.calendar.taipei_today", return_value=date(2026, 10, 1)),
    ):
        latest = daily_pipeline.refresh_benchmark_index("test")

    assert latest == date(2026, 9, 30)
    assert service.ensure_calls == [(TAIEX.symbol, date(2023, 9, 24), date(2026, 10, 1))]
    stored = pl.read_parquet(regime_builder.regime_path(pipeline_data))
    assert stored.equals(regime_builder.build_regime_history(pipeline_data))
    assert stored.height == 11


@pytest.mark.real_benchmark_refresh
def test_a_failed_backfill_only_warns_and_still_writes_the_regime(pipeline_data, caplog):
    from unittest.mock import patch

    from app.jobs import daily_pipeline

    service = _IndexService(ensure_error=RuntimeError("exchange unreachable"))
    with (
        caplog.at_level(logging.WARNING, logger="app.jobs.daily_pipeline"),
        patch("app.taiwan.index_daily.get_index_daily_service", return_value=service),
    ):
        latest = daily_pipeline.refresh_benchmark_index("test")

    assert latest == date(2026, 9, 30)
    assert any(
        r.levelno == logging.WARNING and "regime index backfill" in r.getMessage() for r in caplog.records
    )
    assert regime_builder.regime_path(pipeline_data).exists()


@pytest.mark.real_benchmark_refresh
def test_a_failed_regime_refresh_only_warns(pipeline_data, monkeypatch, caplog):
    from unittest.mock import patch

    from app.jobs import daily_pipeline

    def broken(_data_dir):
        raise OSError("read-only")

    monkeypatch.setattr(regime_builder, "refresh_regime_history", broken)
    with (
        caplog.at_level(logging.WARNING, logger="app.jobs.daily_pipeline"),
        patch("app.taiwan.index_daily.get_index_daily_service", return_value=_IndexService()),
    ):
        assert daily_pipeline.refresh_benchmark_index("test") == date(2026, 9, 30)

    assert any("regime history refresh" in r.getMessage() for r in caplog.records)


def _write_stock_sessions(data_dir, days: list[date]) -> None:
    for day in days:
        partition = data_dir / "taiwan" / "daily" / f"date={day.isoformat()}"
        partition.mkdir(parents=True, exist_ok=True)
        pl.DataFrame({"symbol": ["2330.TWSE"]}).write_parquet(partition / "part.parquet")


def test_ma60_does_not_bridge_sessions_missing_from_the_index_store(tmp_path):
    days = _sessions(130)
    _write_stock_sessions(tmp_path, days)
    stored = days[:20] + days[70:]
    _write_index(tmp_path, TAIEX.symbol, stored, [100.0] * len(stored))

    regime = regime_builder.build_regime_history(tmp_path)

    assert regime["date"].to_list() == [days[129]]
