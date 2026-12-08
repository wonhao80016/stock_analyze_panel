"""Market regime history for the backtest regime filter.

A session is "bull" when the TAIEX close is above its 60-session moving average, else "bear".
The backtest reads the regime of the session before each entry (T-1); rows here carry each
session's own state.
"""
from __future__ import annotations

import logging
import os
import tempfile
from datetime import date
from pathlib import Path

import polars as pl

from app.taiwan.benchmarks import TAIEX

logger = logging.getLogger(__name__)

REGIME_DIR = "regime_history"
REGIME_MA_WINDOW = 60
BULL = "bull"
BEAR = "bear"
REGIME_STATES = (BULL, BEAR)
_SCHEMA = {"date": pl.Date, "state": pl.Utf8, "score": pl.Float64}


def regime_path(data_dir: Path) -> Path:
    return data_dir / REGIME_DIR / "part.parquet"


def _index_dir(data_dir: Path) -> Path:
    return data_dir / "taiwan" / "index_daily"


def _read_taiex_closes(data_dir: Path) -> pl.DataFrame:
    index_dir = _index_dir(data_dir)
    if not any(index_dir.glob("date=*/part.parquet")):
        return pl.DataFrame(schema={"date": pl.Date, "close": pl.Float64})
    return (
        pl.scan_parquet(
            str(index_dir / "date=*" / "part.parquet"),
            missing_columns="insert",
            extra_columns="ignore",
        )
        .filter((pl.col("symbol") == TAIEX.symbol) & pl.col("close").is_not_null())
        .select(pl.col("date").cast(pl.Date), pl.col("close").cast(pl.Float64))
        .unique(subset="date", keep="last")
        .sort("date")
        .collect()
    )


def _on_stock_calendar(closes: pl.DataFrame, data_dir: Path) -> pl.DataFrame:
    """Closes laid on the stock session calendar, so sessions missing from the index store are nulls."""
    if closes.is_empty():
        return closes
    first, last = closes["date"].min(), closes["date"].max()
    stock_sessions = []
    for part in (data_dir / "taiwan" / "daily").glob("date=*/part.parquet"):
        try:
            session = date.fromisoformat(part.parent.name.split("=", 1)[1])
        except ValueError:
            continue
        if first <= session <= last:
            stock_sessions.append(session)
    calendar = pl.DataFrame({"date": stock_sessions}, schema={"date": pl.Date})
    return (
        pl.concat([calendar, closes.select("date")])
        .unique()
        .join(closes, on="date", how="left")
        .sort("date")
    )


def build_regime_history(data_dir: Path) -> pl.DataFrame:
    """date/state/score per stored TAIEX session; sessions without a full MA60 window are left out."""
    above = pl.col("close") > pl.col("ma60")
    return (
        _on_stock_calendar(_read_taiex_closes(data_dir), data_dir)
        .with_columns(pl.col("close").rolling_mean(REGIME_MA_WINDOW).alias("ma60"))
        .filter(pl.col("close").is_not_null() & pl.col("ma60").is_not_null())
        .select(
            "date",
            pl.when(above).then(pl.lit(BULL)).otherwise(pl.lit(BEAR)).alias("state"),
            pl.when(above).then(pl.lit(100.0)).otherwise(pl.lit(0.0)).alias("score"),
        )
        .cast(_SCHEMA)
    )


def refresh_regime_history(data_dir: Path) -> pl.DataFrame:
    """Rebuild the regime table and replace the stored file in one rename."""
    frame = build_regime_history(data_dir)
    target = regime_path(data_dir)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=target.parent, prefix=".part-", suffix=".tmp")
    os.close(fd)
    try:
        frame.write_parquet(temporary)
        os.replace(temporary, target)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise
    return frame


def load_regime_history(data_dir: Path) -> pl.DataFrame:
    """The stored regime table, or one computed from the index store when none is stored."""
    p = regime_path(data_dir)
    if not p.exists():
        return build_regime_history(data_dir)
    try:
        return pl.read_parquet(p)
    except Exception as e:  # noqa: BLE001
        logger.warning("load_regime_history failed: %s", e)
        return pl.DataFrame()
