"""盤後更新拆成兩班的排程與資料集開關。

交易所公布資券餘額晚於三大法人, 單一 16:30 班次抓不到當日資券, 於是資券永遠
落後一個交易日, 資料狀態天天顯示「尚未完全更新」。改為 16:30 抓日線+法人、
21:40 再抓資券。
"""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import polars as pl
import pytest

from app.jobs import daily_pipeline
from app.taiwan.benchmarks import TAIEX, TPEX_INDEX
from app.taiwan.corporate_actions import TaiwanCorporateActionRefreshService
from app.taiwan.daily_store import TaiwanDailyStore
from app.taiwan.daily_update import TaiwanDailyUpdateService, resolve_target_latest_trading_date
from app.taiwan.index_daily import TaiwanIndexDailyService
from app.taiwan.market_institutional_refresh import TaiwanMarketInstitutionalRefreshService
from app.taiwan.realtime.calendar import TAIPEI_TZ
from app.taiwan.share_capital_store import TaiwanShareCapitalStore
from app.taiwan.universe.service import SecurityMasterRefreshResult


@pytest.fixture(autouse=True)
def _no_market_amount_requests(monkeypatch):
    monkeypatch.setattr(TaiwanMarketInstitutionalRefreshService, "refresh_through", lambda self, target: {})
    monkeypatch.setattr(TaiwanCorporateActionRefreshService, "refresh_publish_window", lambda self, first, target: {})
    monkeypatch.setattr(TaiwanShareCapitalStore, "refresh", lambda self: 0)


@pytest.fixture(autouse=True)
def _no_master_refresh(monkeypatch):
    """A run after 16:00 on a trading day refreshes the default security master online."""
    master = MagicMock()
    master.refresh.return_value = SecurityMasterRefreshResult(
        ok=True, dry_run=False, attempted_at="t"
    )
    monkeypatch.setattr("app.taiwan.daily_update.get_security_master", lambda: master)


@pytest.fixture
def jobs():
    # AsyncIOScheduler needs a *running* loop when it starts, so build it inside one.
    async def _build():
        scheduler = daily_pipeline.start_scheduler()
        return scheduler, {j.id: j for j in scheduler.get_jobs()}

    loop = asyncio.new_event_loop()
    try:
        scheduler, mapping = loop.run_until_complete(_build())
        try:
            yield mapping
        finally:
            scheduler.shutdown(wait=False)
    finally:
        loop.close()


def test_both_taiwan_jobs_are_registered(jobs):
    assert "taiwan_daily_update" in jobs
    assert "taiwan_margin_update" in jobs


def test_first_shift_runs_at_1630_without_margin(jobs):
    job = jobs["taiwan_daily_update"]
    fields = {f.name: str(f) for f in job.trigger.fields}
    assert fields["hour"] == "16"
    assert fields["minute"] == "30"
    assert job.kwargs["refresh_daily"] is True
    assert job.kwargs["refresh_institutional"] is True
    assert job.kwargs["refresh_margin"] is False, "margin is not published yet at 16:30"


def test_second_shift_runs_at_2140_with_margin(jobs):
    job = jobs["taiwan_margin_update"]
    fields = {f.name: str(f) for f in job.trigger.fields}
    assert fields["hour"] == "21"
    assert fields["minute"] == "40"
    assert job.kwargs["refresh_margin"] is True


def test_second_shift_also_retries_the_earlier_datasets(jobs):
    """Already-stored dates are skipped, so retrying costs nothing and covers a failed 16:30."""
    job = jobs["taiwan_margin_update"]
    assert job.kwargs["refresh_daily"] is True
    assert job.kwargs["refresh_institutional"] is True


def test_both_jobs_run_weekdays_only(jobs):
    for jid in ("taiwan_daily_update", "taiwan_margin_update"):
        fields = {f.name: str(f) for f in jobs[jid].trigger.fields}
        assert fields["day_of_week"] == "mon-fri"


@pytest.mark.parametrize("jid", ["taiwan_daily_update", "taiwan_margin_update"])
def test_a_run_late_by_its_whole_grace_still_updates_the_missed_session(jobs, jid):
    """A run delayed past Taipei midnight, up to the end of its grace, still targets the missed day."""
    job = jobs[jid]
    fields = {f.name: str(f) for f in job.trigger.fields}
    missed = datetime(2026, 11, 5, int(fields["hour"]), int(fields["minute"]), tzinfo=TAIPEI_TZ)
    latest_start = missed + timedelta(seconds=job.misfire_grace_time)
    weekdays = SimpleNamespace(is_trading_day=lambda d: d.weekday() < 5)

    assert latest_start > datetime(2026, 11, 6, tzinfo=TAIPEI_TZ)
    assert resolve_target_latest_trading_date(weekdays, as_of_dt=latest_start) == missed.date()


def _stub_services(svc, monkeypatch, calls):
    for name, attr in (
        ("daily", "daily_service"),
        ("institutional", "inst_service"),
        ("margin", "margin_service"),
    ):
        target = getattr(svc, attr)

        def _record(*a, _n=name, **k):
            calls.append(_n)
            return {"dates_requested": 1, "dates_fetched": 1, "dates_skipped": 0,
                    "total_rows_written": 1, "failed_dates": []}

        monkeypatch.setattr(target, "refresh_dates", _record)


def test_margin_toggle_skips_only_margin(monkeypatch):
    svc = TaiwanDailyUpdateService()
    calls: list[str] = []
    _stub_services(svc, monkeypatch, calls)

    res = svc.run_update(refresh_daily=True, refresh_margin=False, force=True)
    assert "margin" not in calls
    assert "institutional" in calls, "the other datasets must still run"
    assert res.margin.status == "skipped"
    assert res.institutional.status != "skipped"


def test_institutional_toggle_skips_only_institutional(monkeypatch):
    svc = TaiwanDailyUpdateService()
    calls: list[str] = []
    _stub_services(svc, monkeypatch, calls)

    res = svc.run_update(refresh_daily=False, refresh_institutional=False, force=True)
    assert "institutional" not in calls
    assert "margin" in calls, "the other datasets must still run"
    assert res.institutional.status == "skipped"
    assert res.margin.status != "skipped"


def test_defaults_still_refresh_everything(monkeypatch):
    """Existing callers pass neither flag and must keep refreshing all three."""
    svc = TaiwanDailyUpdateService()
    calls: list[str] = []
    _stub_services(svc, monkeypatch, calls)

    svc.run_update(force=True)
    assert set(calls) == {"daily", "institutional", "margin"}


class _UpdateService:
    def __init__(self, order: list[str], daily_status: str = "success", error: Exception | None = None):
        self.order = order
        self.daily_status = daily_status
        self.error = error

    def __call__(self):
        return self

    def run_update(self, **_kwargs):
        self.order.append("update")
        if self.error is not None:
            raise self.error
        status = SimpleNamespace(status=self.daily_status, note=None)
        return SimpleNamespace(
            overall_status=self.daily_status, daily=status, institutional=status, margin=status
        )


def _run_first_shift(jobs, monkeypatch, service: _UpdateService, order: list[str]) -> None:
    from app.taiwan import daily_update

    monkeypatch.setattr(daily_update, "TaiwanDailyUpdateService", service)
    monkeypatch.setattr(daily_pipeline, "refresh_enriched_cache", lambda _l: order.append("enriched"))
    monkeypatch.setattr(daily_pipeline, "refresh_strategy_cache", lambda _l: order.append("strategy"))
    job = jobs["taiwan_daily_update"]
    job.func(**job.kwargs)


def _record_benchmark(monkeypatch, order: list[str]) -> None:
    monkeypatch.setattr(
        daily_pipeline, "refresh_benchmark_index", lambda _l: order.append("benchmark")
    )


def test_scheduled_update_refreshes_the_index_before_the_update(jobs, monkeypatch):
    order: list[str] = []
    _record_benchmark(monkeypatch, order)

    _run_first_shift(jobs, monkeypatch, _UpdateService(order), order)

    assert order == ["benchmark", "update", "enriched", "strategy"]


def test_scheduled_update_refreshes_the_index_even_when_the_update_raises(jobs, monkeypatch):
    order: list[str] = []
    _record_benchmark(monkeypatch, order)

    _run_first_shift(jobs, monkeypatch, _UpdateService(order, error=RuntimeError("boom")), order)

    assert order == ["benchmark", "update"]


def test_scheduled_update_refreshes_the_index_when_daily_bars_failed(jobs, monkeypatch):
    order: list[str] = []
    _record_benchmark(monkeypatch, order)

    _run_first_shift(jobs, monkeypatch, _UpdateService(order, daily_status="failed"), order)

    assert order == ["benchmark", "update"]


def test_the_index_retry_runs_every_ten_minutes(jobs):
    assert jobs["taiwan_index_retry"].trigger.interval == timedelta(minutes=10)


def _store_bars(root, symbol: str, days: list[date]) -> TaiwanDailyStore:
    store = TaiwanDailyStore(root)
    store.write_batch(
        pl.DataFrame({"symbol": [symbol] * len(days), "date": days, "close": [100.0] * len(days)}).with_columns(
            *(pl.lit(None, dtype=pl.Float64).alias(c) for c in ("open", "high", "low", "volume", "amount")),
            pl.lit(None, dtype=pl.Int64).alias("quote_ts"),
        )
    )
    return store


def _run_index_retry(jobs, monkeypatch, tmp_path, stock_days, index_days, index_symbol=TAIEX.symbol) -> list[str]:
    stock = _store_bars(tmp_path / "daily", "2330.TWSE", stock_days)
    index = _store_bars(tmp_path / "index_daily", index_symbol, index_days)
    monkeypatch.setattr("app.taiwan.daily_store.TaiwanDailyStore", lambda: stock)
    monkeypatch.setattr(
        "app.taiwan.index_daily.get_index_daily_service",
        lambda: TaiwanIndexDailyService(store=index, client=MagicMock(), calendar=stock),
    )
    labels: list[str] = []
    monkeypatch.setattr(daily_pipeline, "refresh_benchmark_index", labels.append)
    jobs["taiwan_index_retry"].func()
    return labels


D1, D2 = date(2026, 12, 28), date(2026, 12, 29)


def test_the_index_retry_refetches_when_the_latest_stock_session_has_no_index_bar(jobs, monkeypatch, tmp_path):
    assert _run_index_retry(jobs, monkeypatch, tmp_path, [D1, D2], [D1]) == ["index retry"]


def test_the_index_retry_sends_nothing_once_the_index_is_current(jobs, monkeypatch, tmp_path):
    assert _run_index_retry(jobs, monkeypatch, tmp_path, [D1, D2], [D1, D2]) == []


def test_the_index_retry_is_not_satisfied_by_another_index_of_the_same_day(jobs, monkeypatch, tmp_path):
    labels = _run_index_retry(jobs, monkeypatch, tmp_path, [D1], [D1], index_symbol=TPEX_INDEX.symbol)
    assert labels == ["index retry"]


def test_the_index_retry_sends_nothing_without_stock_bars(jobs, monkeypatch, tmp_path):
    assert _run_index_retry(jobs, monkeypatch, tmp_path, [], []) == []


class _TwseMonths:
    """Serves the listed days of each requested month; an exception instead of a list is raised."""

    def __init__(self, months: dict[str, list[date] | Exception]) -> None:
        self.months = months

    def get(self, _url, params):
        days = self.months.get(params["date"][:6], [])
        if isinstance(days, Exception):
            raise days
        rows = [[d.strftime("%Y/%m/%d"), "100", "101", "99", "100"] for d in days]
        return SimpleNamespace(json=lambda: {"data": rows})


DEC30, DEC31, JAN4 = date(2026, 12, 30), date(2026, 12, 31), date(2027, 1, 4)


@pytest.mark.real_benchmark_refresh
@pytest.mark.parametrize(
    ("stock_before", "stock_after", "first_december"),
    [
        pytest.param([DEC30], [DEC31], [DEC30], id="index-refreshed-before-the-stock-bar"),
        pytest.param([DEC30], [DEC31, JAN4], [DEC30], id="a-later-session-already-has-its-index-bar"),
        pytest.param([DEC30, DEC31], [], [DEC30], id="december-answered-without-its-last-session"),
        pytest.param([DEC30, DEC31], [], [], id="december-answered-empty"),
        pytest.param([DEC30, DEC31], [], RuntimeError("timed out"), id="december-failed"),
    ],
)
def test_the_index_retry_recovers_the_last_session_of_a_past_month(
    jobs, monkeypatch, tmp_path, stock_before, stock_after, first_december
):
    stock = _store_bars(tmp_path / "daily", "2330.TWSE", stock_before)
    index = _store_bars(tmp_path / "index_daily", TAIEX.symbol, [DEC30])
    client = _TwseMonths({"202612": first_december, "202701": [JAN4]})
    service = TaiwanIndexDailyService(store=index, client=client, calendar=stock)
    monkeypatch.setattr("app.taiwan.daily_store.TaiwanDailyStore", lambda: stock)
    monkeypatch.setattr("app.taiwan.index_daily.get_index_daily_service", lambda: service)
    monkeypatch.setattr("app.taiwan.index_daily._today", lambda: JAN4)
    monkeypatch.setattr("app.taiwan.realtime.calendar.taipei_today", lambda: JAN4)
    monkeypatch.setattr(daily_pipeline, "_backfill_regime_index", lambda _l: None)
    monkeypatch.setattr(daily_pipeline, "_refresh_regime_history", lambda _l: None)

    daily_pipeline.refresh_benchmark_index("test")
    if stock_after:
        _store_bars(tmp_path / "daily", "2330.TWSE", stock_after)
    assert index.scan_range([TAIEX.symbol], DEC31, DEC31).is_empty()

    client.months["202612"] = [DEC30, DEC31]
    jobs["taiwan_index_retry"].func()

    assert index.scan_range([TAIEX.symbol], DEC31, DEC31)["date"].to_list() == [DEC31]


@pytest.mark.real_benchmark_refresh
def test_the_index_retry_fills_gaps_inside_several_past_months_and_ignores_older_ones(
    jobs, monkeypatch, tmp_path
):
    today = date(2026, 12, 31)
    weekdays = [d for i in range(120) if (d := today - timedelta(days=i)).weekday() < 5][::-1]
    window = weekdays[-60:]
    october_gap, november_gap, outside = date(2026, 10, 14), date(2026, 11, 11), weekdays[-61]
    assert october_gap in window and november_gap in window
    stock = _store_bars(tmp_path / "daily", "2330.TWSE", weekdays)
    index = _store_bars(
        tmp_path / "index_daily", TAIEX.symbol,
        [d for d in weekdays if d not in (october_gap, november_gap, outside)],
    )
    client = MagicMock()
    client.get.side_effect = _TwseMonths(
        {m: [d for d in window if d.strftime("%Y%m") == m] for m in ("202610", "202611", "202612")}
    ).get
    service = TaiwanIndexDailyService(store=index, client=client, calendar=stock)
    monkeypatch.setattr("app.taiwan.daily_store.TaiwanDailyStore", lambda *_: stock)
    monkeypatch.setattr("app.taiwan.index_daily.get_index_daily_service", lambda: service)
    monkeypatch.setattr("app.taiwan.index_daily._today", lambda: today)
    monkeypatch.setattr("app.taiwan.realtime.calendar.taipei_today", lambda: today)
    monkeypatch.setattr(daily_pipeline, "_refresh_regime_history", lambda _l: None)

    jobs["taiwan_index_retry"].func()

    stored = index.scan_range([TAIEX.symbol], weekdays[0], today)["date"].to_list()
    assert [d for d in weekdays if d not in stored] == [outside]
    requested = [call.kwargs["params"]["date"][:6] for call in client.get.call_args_list]
    assert [requested.count(m) for m in ("202610", "202611", "202612")] == [1, 1, 1]
    client.get.reset_mock()
    jobs["taiwan_index_retry"].func()
    client.get.assert_not_called()


def test_an_unreadable_store_does_not_break_the_index_retry(jobs, monkeypatch, caplog):
    def broken():
        raise OSError("unreadable")

    monkeypatch.setattr("app.taiwan.daily_store.TaiwanDailyStore", broken)
    jobs["taiwan_index_retry"].func()

    assert any("index retry check failed" in r.getMessage() for r in caplog.records)


@pytest.mark.real_benchmark_refresh
def test_a_failed_index_refresh_still_recomputes_the_picks(jobs, monkeypatch):
    from app.taiwan import index_daily

    def unreachable():
        raise RuntimeError("exchange unreachable")

    monkeypatch.setattr(index_daily, "get_index_daily_service", unreachable)
    order: list[str] = []

    _run_first_shift(jobs, monkeypatch, _UpdateService(order), order)

    assert order == ["update", "enriched", "strategy"]
