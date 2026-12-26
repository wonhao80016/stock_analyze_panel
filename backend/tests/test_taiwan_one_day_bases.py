"""The one-day move of every Taiwan summary starts from the base the enriched publish uses.

2303.TWSE and 2317.TWSE do not trade on 2026-09-07. TWT84U(2026-09-08) prints 2303.TWSE's
base 47.00 with limits 51.70 / 42.30, not its last close of 49.50, and it closes on the limit
down. 2317.TWSE has no official row, so its base is unknown. 2330.TWSE trades every session.
The long-gap sessions repeat this on a session 62 sessions after 2303.TWSE and 2317.TWSE last traded.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import polars as pl
import pytest

from app.taiwan import market_intelligence
from app.taiwan.abnormal_diagnostics import TaiwanAbnormalDiagnosticsService
from app.taiwan.corporate_actions import TaiwanCorporateActionStore, corporate_action_schema
from app.taiwan.daily_store import TaiwanDailyStore, listing_sessions
from app.taiwan.enriched_refresh import compute_taiwan_enriched, limit_profile
from app.taiwan.industry_intelligence import TaiwanIndustryIntelligenceService
from app.taiwan.institutional_store import TaiwanInstitutionalStore
from app.taiwan.margin_store import TaiwanMarginStore
from app.taiwan.market_institutional_store import TaiwanMarketInstitutionalStore
from app.taiwan.market_intelligence import TaiwanMarketIntelligenceService, session_one_day_bases
from app.taiwan.research_context import TaiwanStockResearchContextService
from app.taiwan.session_bases import TWSE, TaiwanSessionBaseStore, session_base_schema
from app.taiwan.universe import get_security_master

pytestmark = pytest.mark.usefixtures("deny_network")

SESSIONS = [date(2026, 9, d) for d in (1, 2, 3, 4, 7, 8)]
GAP = date(2026, 9, 8)
PLAIN = date(2026, 9, 4)
CLOSES = {
    "2330.TWSE": [600.0, 605.0, 610.0, 615.0, 606.0, 612.0],
    "2303.TWSE": [51.0, 50.5, 50.0, 49.5, None, 42.3],
    "2317.TWSE": [100.0, 101.0, 102.0, 100.0, None, 95.0],
}
OFFICIAL = {"symbol": "2303.TWSE", "source_date": GAP, "ref_price": 47.0, "limit_up": 51.7, "limit_down": 42.3}

LONG_SESSIONS = [d for d in (date(2026, 6, 1) + timedelta(days=i) for i in range(100)) if d.weekday() < 5][:64]
LONG_GAP = LONG_SESSIONS[-1]
LONG_CLOSES = {
    "2330.TWSE": [600.0 + i for i in range(64)],
    "2303.TWSE": [49.5, *[None] * 62, 42.3],
    "2317.TWSE": [100.0, *[None] * 62, 95.0],
}


@pytest.fixture(autouse=True)
def _cached_security_master(monkeypatch) -> None:
    from app.taiwan import universe
    from app.taiwan.data_root import taiwan_data_root

    master = universe.TaiwanSecurityMaster(cache_path=taiwan_data_root() / "security_master.parquet")
    assert master.load_cache(), "tests need the security master cache under DATA_DIR/taiwan"
    monkeypatch.setattr(universe, "_default_master", master)


def _write_bars(store: TaiwanDailyStore, sessions: list[date], closes_by_symbol: dict[str, list]) -> None:
    rows = []
    for symbol, closes in closes_by_symbol.items():
        for d, close in zip(sessions, closes, strict=True):
            price = {"open": close, "high": close, "low": close, "close": close}
            rows.append({"symbol": symbol, "date": d, **price, "volume": 0.0 if close is None else 1_000.0,
                         "amount": 0.0 if close is None else close * 1_000.0, "quote_ts": None})
    store.write_batch(pl.DataFrame(rows, schema_overrides={"quote_ts": pl.Int64, "open": pl.Float64,
                                                           "high": pl.Float64, "low": pl.Float64,
                                                           "close": pl.Float64}))


def _write_official(session: date, **changed) -> None:
    row = {**OFFICIAL, "source_date": session, **changed}
    frame = pl.DataFrame([row]).with_columns(pl.col("source_date").cast(pl.Date))
    TaiwanSessionBaseStore().write(TWSE, session, frame.select(
        [pl.col(c) if c in row else pl.lit(None, dtype=t).alias(c) for c, t in session_base_schema().items()]
    ))


def _stored(tmp_path, monkeypatch, sessions: list[date], closes_by_symbol: dict[str, list]) -> TaiwanDailyStore:
    from app.config import settings

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    store = TaiwanDailyStore(data_dir=tmp_path / "taiwan" / "daily")
    _write_bars(store, sessions, closes_by_symbol)
    _write_official(sessions[-1])
    return store


@pytest.fixture
def daily(tmp_path, monkeypatch) -> TaiwanDailyStore:
    return _stored(tmp_path, monkeypatch, SESSIONS, CLOSES)


@pytest.fixture
def long_gap(tmp_path, monkeypatch) -> TaiwanDailyStore:
    return _stored(tmp_path, monkeypatch, LONG_SESSIONS, LONG_CLOSES)


@pytest.fixture
def base_runs(monkeypatch) -> list[date]:
    """The session of each computation of one-day bases."""
    runs: list[date] = []
    original = market_intelligence.with_published_bases

    def counted(bars, *args, **kwargs):
        runs.append(bars["date"].max())
        return original(bars, *args, **kwargs)

    monkeypatch.setattr(market_intelligence, "with_published_bases", counted)
    return runs


def _published(daily: TaiwanDailyStore, d: date) -> dict[str, dict]:
    raw = daily.read_all()
    sessions = listing_sessions()
    newest = raw["date"].max()
    enriched = compute_taiwan_enriched(
        raw,
        pl.DataFrame(schema=corporate_action_schema()),
        newest,
        trading_days=sessions.trading_dates,
        limits=limit_profile(sorted(raw["symbol"].unique().to_list()), sessions),
        instruments=pl.DataFrame(),
        today=newest,
        session_bases=TaiwanSessionBaseStore(),
    )
    return {r["symbol"]: r for r in enriched.filter(pl.col("date") == d).iter_rows(named=True)}


def _stores(daily: TaiwanDailyStore) -> dict:
    tmp = daily._data_dir.parent
    return {
        "daily_store": daily,
        "inst_store": TaiwanInstitutionalStore(data_dir=tmp / "institutional"),
        "margin_store": TaiwanMarginStore(data_dir=tmp / "margin"),
        "security_master": get_security_master(),
    }


def _rounded(value: float | None) -> float | None:
    return round(value, 6) if value is not None else None


@pytest.mark.parametrize("source", ["daily", "missing_row", "long_gap"])
def test_watchlist_daily_fallback_after_an_untraded_session(request, source, tmp_path):
    from app.taiwan.watchlist_enrichment import _taiwan_daily_fallback_map

    store = request.getfixturevalue("long_gap" if source == "long_gap" else "daily")
    if source == "missing_row":
        path = tmp_path / "taiwan" / "daily" / "date=2026-09-07" / "part.parquet"
        pl.read_parquet(path).filter(pl.col("symbol") == "2330.TWSE").write_parquet(path)
    rows = _taiwan_daily_fallback_map(sorted(CLOSES), store)
    assert rows["2303.TWSE"]["prev_close"] == 47.0
    assert rows["2303.TWSE"]["change_pct"] == pytest.approx(-10.0)
    assert rows["2317.TWSE"]["prev_close"] is None
    assert rows["2317.TWSE"]["change_pct"] is None
    assert rows["2330.TWSE"]["prev_close"] == (662.0 if source == "long_gap" else 606.0)


def test_market_breadth_counts_a_gap_session_from_the_published_base(daily):
    tmp = daily._data_dir.parent
    svc = TaiwanMarketIntelligenceService(
        **_stores(daily), market_inst_store=TaiwanMarketInstitutionalStore(data_dir=tmp / "market_institutional")
    )

    gap, plain = svc.get_snapshot(GAP).market_totals, svc.get_snapshot(PLAIN).market_totals

    published = _published(daily, GAP)
    assert published["2330.TWSE"]["change_pct"] > 0 > published["2303.TWSE"]["change_pct"]
    assert (published["2303.TWSE"]["prev_close"], published["2303.TWSE"]["signal_limit_down"]) == (47.0, True)
    assert (published["2317.TWSE"]["ref_base_missing"], published["2317.TWSE"]["change_pct"]) == (True, None)
    assert (gap.advance_count, gap.decline_count, gap.uncompared_count) == (1, 1, 1)
    assert gap.lower_limit_count == 1
    assert (plain.advance_count, plain.decline_count, plain.uncompared_count) == (1, 2, 0)


def test_industry_one_day_returns_match_the_published_change(daily):
    svc = TaiwanIndustryIntelligenceService(**_stores(daily))

    for d in (GAP, PLAIN):
        movers = {m.symbol: m.change_pct for ind in svc.get_snapshot(d).industries for m in ind.top_turnover}
        published = _published(daily, d)
        assert {s: movers[s] for s in CLOSES} == {s: _rounded(published[s]["change_pct"]) for s in CLOSES}

    assert movers["2303.TWSE"] == round(49.5 / 50.0 - 1, 6)
    assert _published(daily, GAP)["2303.TWSE"]["change_pct"] == pytest.approx(42.3 / 47.0 - 1)


def test_diagnostics_measure_a_gap_session_from_the_published_base(daily):
    svc = TaiwanAbnormalDiagnosticsService(**_stores(daily))

    for d in (GAP, PLAIN):
        items = {i.symbol: i for i in svc.get_diagnostics(d, include_all=True).items}
        published = _published(daily, d)
        for symbol in CLOSES:
            assert items[symbol].previous_close == published[symbol]["prev_close"]
            assert items[symbol].change_pct == _rounded(published[symbol]["change_pct"])

    assert items["2303.TWSE"].previous_close == 50.0


def test_research_context_measures_a_gap_session_from_the_published_base(daily):
    svc = TaiwanStockResearchContextService(**_stores(daily))

    for d in (GAP, PLAIN):
        published = _published(daily, d)
        for symbol in CLOSES:
            price = svc.get_research_context(symbol.split(".")[0], d).price_context
            assert price.previous_close == published[symbol]["prev_close"]
            assert price.change_pct == _rounded(published[symbol]["change_pct"])

    rules = svc.get_research_context("2303", GAP).market_rules_context
    assert (rules.limit_up, rules.limit_down) == (51.7, 42.3)
    assert svc.get_research_context("2303", PLAIN).price_context.previous_close == 50.0


def _pages(daily: TaiwanDailyStore, d: date, research_symbol: str = "2303") -> list:
    tmp = daily._data_dir.parent
    market = TaiwanMarketIntelligenceService(
        **_stores(daily), market_inst_store=TaiwanMarketInstitutionalStore(data_dir=tmp / "market_institutional")
    )
    return [
        lambda: market.get_snapshot(d),
        lambda: TaiwanIndustryIntelligenceService(**_stores(daily)).get_snapshot(d),
        lambda: TaiwanAbnormalDiagnosticsService(**_stores(daily)).get_diagnostics(d, include_all=True),
        lambda: TaiwanStockResearchContextService(**_stores(daily)).get_research_context(research_symbol, d),
    ]


def test_every_page_shares_one_computation_of_a_sessions_bases(daily, base_runs):
    for page in _pages(daily, GAP):
        page()

    assert base_runs == [GAP]


def test_pages_asking_at_once_wait_for_one_computation(daily, base_runs):
    with ThreadPoolExecutor(4) as pool:
        for future in [pool.submit(page) for page in _pages(daily, GAP)]:
            future.result()

    assert base_runs == [GAP]


def test_shared_bases_are_recomputed_when_an_input_changes(daily, base_runs):
    actions = TaiwanCorporateActionStore()

    def bases() -> dict[str, float | None]:
        frame = session_one_day_bases(daily, actions, GAP, sorted(CLOSES))
        return dict(zip(frame["symbol"].to_list(), frame["prev_close"].to_list(), strict=True))

    assert bases() == {"2330.TWSE": 606.0, "2303.TWSE": 47.0, "2317.TWSE": None}
    assert bases()["2303.TWSE"] == 47.0
    assert len(base_runs) == 1

    _write_official(GAP, ref_price=48.0)
    assert bases()["2303.TWSE"] == 48.0
    assert len(base_runs) == 2

    _write_bars(daily, [date(2026, 9, 7)], {"2330.TWSE": [607.0]})
    assert bases()["2330.TWSE"] == 607.0
    assert len(base_runs) == 3

    event = dict.fromkeys(corporate_action_schema()) | {
        "symbol": "2330.TWSE", "date": GAP, "kind": "exdiv", "pre_close": 607.0, "ref_price": 600.0,
        "ex_factor": 607.0 / 600.0, "provider": "twse", "source": "twse:twt49u", "trade_date": GAP,
        "status": "official",
    }
    actions.upsert(pl.DataFrame([event], schema=corporate_action_schema()))
    assert bases()["2330.TWSE"] == 600.0
    assert len(base_runs) == 4


def test_a_session_after_a_long_gap_takes_the_official_base_in_every_page(long_gap):
    published = _published(long_gap, LONG_GAP)
    assert (published["2303.TWSE"]["prev_close"], published["2303.TWSE"]["signal_limit_down"]) == (47.0, True)
    assert (published["2317.TWSE"]["ref_base_missing"], published["2317.TWSE"]["change_pct"]) == (True, None)

    market, industry, abnormal, research = (page() for page in _pages(long_gap, LONG_GAP))

    totals = market.market_totals
    assert (totals.advance_count, totals.decline_count, totals.uncompared_count) == (1, 1, 1)
    assert totals.lower_limit_count == 1
    movers = {m.symbol: m.change_pct for ind in industry.industries for m in ind.top_turnover}
    items = {i.symbol: i for i in abnormal.items}
    for symbol in LONG_CLOSES:
        assert movers[symbol] == _rounded(published[symbol]["change_pct"])
        assert items[symbol].previous_close == published[symbol]["prev_close"]
        assert items[symbol].change_pct == _rounded(published[symbol]["change_pct"])
    price, rules = research.price_context, research.market_rules_context
    assert (price.previous_close, price.change_pct) == (47.0, _rounded(published["2303.TWSE"]["change_pct"]))
    assert (rules.limit_up, rules.limit_down) == (51.7, 42.3)
    unknown = _pages(long_gap, LONG_GAP, "2317")[-1]().price_context
    assert (unknown.previous_close, unknown.change_pct) == (None, None)


def test_a_partition_another_process_wrote_after_the_calendar_was_cached_is_used_at_once(tmp_path, monkeypatch):
    daily = _stored(tmp_path, monkeypatch, SESSIONS[:-1], {s: c[:-1] for s, c in CLOSES.items()})
    assert listing_sessions(daily).trading_dates[-1] == date(2026, 9, 7)
    bars = [
        {"symbol": s, "date": GAP, "open": c[-1], "high": c[-1], "low": c[-1], "close": c[-1],
         "volume": 1_000.0, "amount": c[-1] * 1_000.0, "quote_ts": None}
        for s, c in CLOSES.items()
    ]
    partition = daily._data_dir / f"date={GAP.isoformat()}" / "part.parquet"
    partition.parent.mkdir(parents=True)
    pl.DataFrame(bars, schema_overrides={"quote_ts": pl.Int64}).write_parquet(partition)
    _write_official(GAP)

    frame = session_one_day_bases(daily, TaiwanCorporateActionStore(), GAP, sorted(CLOSES))

    assert dict(zip(frame["symbol"].to_list(), frame["prev_close"].to_list(), strict=True)) == {
        "2303.TWSE": 47.0, "2317.TWSE": None, "2330.TWSE": 606.0,
    }
