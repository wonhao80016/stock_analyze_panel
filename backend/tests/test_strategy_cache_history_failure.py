"""An unreadable history window fails the strategies that need it instead of caching zero picks."""
from __future__ import annotations

import types
from datetime import date
from pathlib import Path

import polars as pl
import pytest

from app.api import screener as screener_api
from app.services import screener, strategy_cache
from app.services import strategy_pick_history as sph
from app.strategy.engine import StrategyEngine

T = date(2026, 9, 30)
EARLIER = date(2026, 9, 29)
SYMBOLS = ("2330.TWSE", "6488.TPEX")
BUILTIN_DIR = Path(screener_api.__file__).resolve().parents[1] / "strategy" / "builtin"
MATRIX_ID = "ma_golden_cross"

_TODAY_CODE = """import polars as pl
META = {"id": "today_pick", "name": "today_pick", "asset_types": ["stock"], "timeframes": ["1d"],
        "basic_filter": {"enabled": False}}
EXECUTION_BACKEND = "polars_expr"
def filter(df, params):
    return pl.lit(True)
"""

_HISTORY_CODE = """import polars as pl
META = {"id": "history_pick", "name": "history_pick", "asset_types": ["stock"], "timeframes": ["1d"],
        "basic_filter": {"enabled": False}}
LOOKBACK_DAYS = 2
def filter_history(df, params):
    return df.filter(pl.col("close") > 0)
"""

_BLEND_CODE = """META = {
    "id": "blend", "name": "blend", "asset_types": ["stock"], "timeframes": ["1d"],
    "basic_filter": {"enabled": False},
    "params": [
        {"id": "merge_mode", "type": "select", "options": ["union", "intersect"], "default": "union"},
        {"id": "min_confirm", "type": "int", "default": 0},
    ],
    "children": [
        {"strategy_id": "today_pick", "weight": 1.0},
        {"strategy_id": "history_pick", "weight": 1.0},
    ],
}
EXECUTION_BACKEND = "composite"
"""


def _bars(days) -> pl.DataFrame:
    return pl.DataFrame({
        "symbol": [s for _ in days for s in SYMBOLS],
        "date": [d for d in days for _ in SYMBOLS],
        "close": [10.0] * (len(days) * len(SYMBOLS)),
    })


class _Repo:
    """Serves the current day from the repo cache and misses the history cache, forcing the disk read."""

    def __init__(self, data_dir: Path):
        self.store = types.SimpleNamespace(data_dir=data_dir)

    def taiwan_official_latest_date(self):
        return T

    def get_enriched_latest_asset(self, asset_type):
        return _bars([T]), T

    def get_enriched_history(self, target_date, lookback_days):
        return None

    def get_instruments_asset(self, asset_type):
        return pl.DataFrame()


@pytest.fixture(autouse=True)
def _clean_ttl_cache():
    screener.ScreenerService.clear_history_cache()
    yield
    screener.ScreenerService.clear_history_cache()


@pytest.fixture
def engine(tmp_path):
    custom = tmp_path / "strategies"
    custom.mkdir()
    for name, code in (("today_pick", _TODAY_CODE), ("history_pick", _HISTORY_CODE), ("blend", _BLEND_CODE)):
        (custom / f"{name}.py").write_text(code, encoding="utf-8")
    loaded = StrategyEngine(strategy_dirs=[BUILTIN_DIR, custom])
    assert loaded.load_errors() == []
    assert loaded.get(MATRIX_ID).execution_backend == "matrix_native"
    return loaded


def _history_read(monkeypatch, *, fails: bool) -> None:
    def read(data_dir, dirname, start, end, **kwargs):
        if fails:
            raise OSError("disk gone")
        return _bars([EARLIER, T]).filter(pl.col("date").is_between(start or date.min, end))

    monkeypatch.setattr(screener, "read_enriched_window", read)


def _data_dir(tmp_path) -> Path:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    return data_dir


def test_unreadable_history_fails_the_strategies_that_need_it(tmp_path, monkeypatch, engine):
    data_dir = _data_dir(tmp_path)
    earlier = {"total": 2, "as_of": str(EARLIER), "rows": [{"symbol": s} for s in SYMBOLS]}
    strategy_cache.write_cache(data_dir, str(EARLIER), {"history_pick": earlier, MATRIX_ID: earlier})
    _history_read(monkeypatch, fails=True)
    report = sph.RunReport()

    as_of, results = screener_api.compute_and_cache_all(
        _Repo(data_dir), engine, as_of=T,
        strategy_ids=["today_pick", "history_pick", "blend", MATRIX_ID], run_report=report,
    )

    assert as_of == T
    assert report.history is not None and report.history.state == "error"
    assert set(results) == {"today_pick"}
    assert results["today_pick"]["total"] == len(SYMBOLS)
    cached = strategy_cache.read_cache(data_dir)
    assert cached["as_of"] == str(T)
    assert set(cached["results"]) == {"today_pick"}
    assert cached["results"]["today_pick"]["total"] == len(SYMBOLS)
    assert set(cached["failures"]) == {"history_pick", "blend", MATRIX_ID}
    assert all(f["error"] == screener_api.HISTORY_UNAVAILABLE for f in cached["failures"].values())


def test_readable_history_runs_every_strategy(tmp_path, monkeypatch, engine):
    data_dir = _data_dir(tmp_path)
    _history_read(monkeypatch, fails=False)
    report = sph.RunReport()

    _, results = screener_api.compute_and_cache_all(
        _Repo(data_dir), engine, as_of=T,
        strategy_ids=["today_pick", "history_pick", "blend"], run_report=report,
    )

    assert report.history is not None and report.history.state == "ok"
    assert {sid: r["total"] for sid, r in results.items()} == {
        "today_pick": len(SYMBOLS), "history_pick": len(SYMBOLS), "blend": len(SYMBOLS),
    }
    cached = strategy_cache.read_cache(data_dir)
    assert set(cached["results"]) == {"today_pick", "history_pick", "blend"}
    assert cached["failures"] == {}
