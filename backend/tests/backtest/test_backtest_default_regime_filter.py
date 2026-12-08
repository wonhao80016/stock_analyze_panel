from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import backtest as api

_DEFAULT = {"states": ["bull"]}
_SHORT_RANGE = {"start": "2026-01-01", "end": "2026-01-10"}


class _Engine:
    def __init__(self) -> None:
        self.strategies = {
            "trend": SimpleNamespace(meta={"id": "trend", "default_regime_filter": _DEFAULT}),
            "reversal": SimpleNamespace(meta={"id": "reversal"}),
        }

    def has(self, strategy_id: str) -> bool:
        return strategy_id in self.strategies

    def get(self, strategy_id: str):
        if strategy_id not in self.strategies:
            raise ValueError(strategy_id)
        return self.strategies[strategy_id]


@pytest.fixture
def captured(monkeypatch):
    configs = []

    def make_worker_task(kind, data_dir, config):
        configs.append(config)
        return {"kind": kind}

    monkeypatch.setattr("app.backtest.worker.make_worker_task", make_worker_task)
    monkeypatch.setattr("app.backtest.worker.run_worker_task", lambda task, **_: {"ok": True})
    return configs


def _post(body: dict, *, engine: _Engine | None = None):
    app = FastAPI()
    app.include_router(api.router)
    if engine is not None:
        app.state.strategy_engine = engine
    return TestClient(app).post("/api/backtest/strategy/run", json={**_SHORT_RANGE, **body})


def test_a_stock_run_without_regime_filter_takes_the_strategy_default(captured):
    engine = _Engine()
    response = _post({"strategy_id": "trend"}, engine=engine)

    assert response.status_code == 200
    assert captured[0].regime_filter == _DEFAULT
    captured[0].regime_filter["states"].append("bear")
    assert engine.get("trend").meta["default_regime_filter"] == {"states": ["bull"]}


def test_an_explicit_null_turns_the_default_off(captured):
    response = _post({"strategy_id": "trend", "regime_filter": None}, engine=_Engine())

    assert response.status_code == 200
    assert captured[0].regime_filter is None


def test_an_explicit_filter_replaces_the_default(captured):
    response = _post({"strategy_id": "trend", "regime_filter": {"states": ["bear"]}}, engine=_Engine())

    assert response.status_code == 200
    assert captured[0].regime_filter == {"states": ["bear"]}


def test_an_etf_run_does_not_take_the_default(captured):
    response = _post({"strategy_id": "trend", "asset_type": "etf"}, engine=_Engine())

    assert response.status_code == 200
    assert captured[0].regime_filter is None


def test_an_explicit_filter_still_applies_to_an_etf_run(captured):
    response = _post(
        {"strategy_id": "trend", "asset_type": "etf", "regime_filter": _DEFAULT}, engine=_Engine()
    )

    assert response.status_code == 200
    assert captured[0].regime_filter == _DEFAULT


@pytest.mark.parametrize("strategy_id", ["reversal", "unknown"])
def test_a_strategy_without_a_default_runs_unfiltered(captured, strategy_id):
    response = _post({"strategy_id": strategy_id}, engine=_Engine())

    assert response.status_code == 200
    assert captured[0].regime_filter is None


def test_a_missing_engine_runs_unfiltered(captured):
    response = _post({"strategy_id": "trend"})

    assert response.status_code == 200
    assert captured[0].regime_filter is None
