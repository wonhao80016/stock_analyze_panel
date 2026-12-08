"""/api/strategies reports each strategy's backtest regime default and the not-recommended mark."""
from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import strategy as strategy_api
from app.api.strategy import _strategy_detail
from app.strategy.engine import StrategyEngine
from app.strategy.recommendation import NOT_RECOMMENDED

BUILTIN_DIR = Path(__file__).resolve().parents[1] / "app" / "strategy" / "builtin"
NOT_RECOMMENDED_IDS = {
    "ma_golden_cross",
    "volume_price_surge",
    "n_day_low_reversal",
    "oversold_bounce",
    "pullback_ma20_bounce",
    "pullback_to_support",
}


@pytest.fixture(scope="module")
def engine() -> StrategyEngine:
    return StrategyEngine(strategy_dirs=[BUILTIN_DIR])


@pytest.fixture
def listed(engine, tmp_path) -> dict[str, dict]:
    app = FastAPI()
    app.include_router(strategy_api.router)
    app.state.strategy_engine = engine
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    response = TestClient(app).get("/api/strategies", params={"asset_type": "stock"})
    assert response.status_code == 200
    return {s["id"]: s for s in response.json()["strategies"]}


def test_the_marked_ids_are_the_reviewed_six():
    assert set(NOT_RECOMMENDED) == NOT_RECOMMENDED_IDS


def test_the_list_marks_the_not_recommended_strategies_with_a_reason(listed):
    marked = {sid for sid, detail in listed.items() if detail["not_recommended"]}

    assert marked == NOT_RECOMMENDED_IDS
    for sid in NOT_RECOMMENDED_IDS:
        assert listed[sid]["not_recommended"] == {"reason": NOT_RECOMMENDED[sid]}
        assert listed[sid]["not_recommended"]["reason"]


def test_the_list_reports_the_default_regime_filter(listed):
    assert listed["trend_breakout"]["default_regime_filter"] == {"states": ["bull"]}
    assert listed["oversold_bounce"]["default_regime_filter"] is None


def test_the_mark_leaves_the_strategy_meta_untouched(engine):
    for sid in NOT_RECOMMENDED_IDS:
        assert "not_recommended" not in engine.get(sid).meta


def test_a_user_strategy_reusing_a_marked_id_is_not_marked(engine):
    custom = replace(engine.get("ma_golden_cross"), source="custom")

    assert _strategy_detail(custom)["not_recommended"] is None
