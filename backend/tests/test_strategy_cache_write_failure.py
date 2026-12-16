"""A strategy cache that cannot be written fails loudly without costing the pick record or the ETF run."""
from __future__ import annotations

import logging
import types
from datetime import date
from unittest.mock import MagicMock

import pytest

from app.api import screener as screener_api
from app.jobs import daily_pipeline
from app.services import strategy_cache
from app.services import strategy_pick_history as sph
from app.strategy.engine import StrategyResult

T = date(2026, 9, 30)


class _Engine:
    def list_strategies(self):
        return [{"id": "s1", "asset_types": ["stock", "etf"]}]

    def run_all(self, context, *, strategy_ids=None, **kwargs):
        return {
            sid: StrategyResult(
                as_of=context.as_of, strategy_id=sid, rows=[{"symbol": "2330.TWSE", "date": context.as_of}], total=1
            )
            for sid in strategy_ids
        }


@pytest.fixture
def repo(tmp_path, monkeypatch):
    monkeypatch.setattr(
        screener_api.ScreenerService,
        "build_strategy_context",
        lambda self, engine, as_of, ids, **kwargs: types.SimpleNamespace(as_of=as_of),
    )
    monkeypatch.setattr(screener_api.ScreenerService, "latest_date", lambda self: T)
    return types.SimpleNamespace(store=types.SimpleNamespace(data_dir=tmp_path))


def _fail_writes(monkeypatch, *asset_types: str) -> None:
    real = strategy_cache.write_cache

    def write(data_dir, as_of, results, failures=None, asset_type="stock"):
        if asset_type in asset_types:
            raise PermissionError("cache file is locked")
        return real(data_dir, as_of, results, failures, asset_type=asset_type)

    monkeypatch.setattr(strategy_cache, "write_cache", write)


def _refresh(repo, monkeypatch):
    calls: list[str] = []
    real_compute = screener_api.compute_and_cache_all

    def compute(*args, **kwargs):
        calls.append(kwargs.get("asset_type", "stock"))
        return real_compute(*args, **kwargs)

    monkeypatch.setattr(screener_api, "compute_and_cache_all", compute)
    record = MagicMock()
    monkeypatch.setattr(sph, "record", record)
    state = types.SimpleNamespace(repo=repo, strategy_engine=_Engine())
    monkeypatch.setattr(daily_pipeline, "_get_app_state", lambda: state)
    daily_pipeline.refresh_strategy_cache("test")
    return calls, record


def _pipeline_errors(caplog) -> list[str]:
    return [
        r.getMessage() for r in caplog.records
        if r.name == daily_pipeline.logger.name and r.levelno >= logging.ERROR
    ]


def test_a_failed_write_raises_with_the_computed_results(repo, monkeypatch):
    _fail_writes(monkeypatch, "stock")

    with pytest.raises(screener_api.StrategyCacheWriteError) as exc:
        screener_api.compute_and_cache_all(repo, _Engine(), as_of=T)

    assert exc.value.as_of == T
    assert exc.value.results["s1"]["total"] == 1
    assert isinstance(exc.value.__cause__, PermissionError)


def test_a_failed_stock_write_is_logged_and_the_picks_and_etf_still_run(repo, monkeypatch, caplog):
    _fail_writes(monkeypatch, "stock")

    with caplog.at_level(logging.ERROR):
        calls, record = _refresh(repo, monkeypatch)

    assert calls == ["stock", "etf"]
    record.assert_called_once()
    data_dir, signal_date, results, report, label, _ = record.call_args.args
    assert (data_dir, signal_date, label) == (repo.store.data_dir, T, "test")
    assert isinstance(report, sph.RunReport)
    assert results["s1"]["total"] == 1 and results["s1"]["as_of"] == str(T)
    assert strategy_cache.read_cache(repo.store.data_dir, asset_type="etf")["as_of"] == str(T)
    assert strategy_cache.read_cache(repo.store.data_dir) is None
    assert len(_pipeline_errors(caplog)) == 1


def test_a_failed_stock_computation_still_records_nothing(repo, monkeypatch, caplog):
    def broken(self, engine, as_of, ids, **kwargs):
        raise RuntimeError("parquet unreadable")

    monkeypatch.setattr(screener_api.ScreenerService, "build_strategy_context", broken)

    with caplog.at_level(logging.ERROR):
        calls, record = _refresh(repo, monkeypatch)

    assert calls == ["stock"]
    assert record.call_count == 0
    assert len(_pipeline_errors(caplog)) == 1


def test_a_failed_etf_write_is_logged_and_leaves_the_stock_run_done(repo, monkeypatch, caplog):
    _fail_writes(monkeypatch, "etf")

    with caplog.at_level(logging.ERROR):
        calls, record = _refresh(repo, monkeypatch)

    assert calls == ["stock", "etf"]
    record.assert_called_once()
    assert strategy_cache.read_cache(repo.store.data_dir)["as_of"] == str(T)
    assert strategy_cache.read_cache(repo.store.data_dir, asset_type="etf") is None
    errors = _pipeline_errors(caplog)
    assert len(errors) == 1 and "ETF" in errors[0]
