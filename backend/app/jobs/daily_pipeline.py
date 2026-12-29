"""台股调度管道 — 台股盘后增量更新与假日表刷新。

A 股日K/enriched 盘后管道(run_now)、盘前维表同步(pre_market_instruments)
与其配套调度、job 追踪、市场环境/主线计算触发已随 A 股功能整体下线。
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta
from pathlib import Path

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from app.taiwan.enriched_reader import ENRICHED_DIR_NAME

logger = logging.getLogger(__name__)


def refresh_enriched_cache(label: str) -> None:
    """Reload the in-memory enriched cache from what the update just published.

    run_update publishes indicators to disk but never refreshes this cache, so
    it can still hold the intraday realtime write — a handful of watchlist
    symbols stamped with today's date. Screening reads that cache whenever its
    date matches the basis date and does not check how many rows are in it, so
    without this reload a market-wide scan can run against those few symbols.
    """
    app_state = _get_app_state()
    repo = getattr(app_state, "repo", None) if app_state is not None else None
    if repo is None:
        logger.warning("enriched cache refresh (%s) skipped: repo unavailable", label)
        return
    try:
        repo.rebuild_views()
        repo.refresh_cache()
        logger.info(
            "enriched cache refreshed (%s): as_of=%s", label, repo.enriched_latest_date()
        )
    except Exception as e:
        logger.exception("enriched cache refresh (%s) failed: %s", label, e)

def refresh_strategy_cache(label: str) -> None:
    """Recompute the dashboard strategy cache for the latest day, record its pick snapshot, then
    recompute the ETF strategy cache.

    A record or ETF failure is only logged and leaves the written stock cache intact. A stock
    cache write failure is logged and the computed picks are still recorded.
    """
    app_state = _get_app_state()
    if app_state is None:
        logger.warning("strategy cache refresh (%s) skipped: app state unavailable", label)
        return
    engine = getattr(app_state, "strategy_engine", None)
    repo = getattr(app_state, "repo", None)
    if engine is None or repo is None:
        logger.warning("strategy cache refresh (%s) skipped: engine/repo unavailable", label)
        return
    try:
        from app.api.screener import StrategyCacheWriteError, compute_and_cache_all
        from app.services.screener import ScreenerService
        from app.services.strategy_pick_history import RunReport

        signal_date = ScreenerService(repo).latest_date()
        if signal_date is None:
            logger.warning("strategy cache refresh (%s) skipped: no basis date", label)
            return
        ScreenerService.clear_history_cache()
        data_dir = repo.store.data_dir
        input_mtime = _enriched_partition_mtime(data_dir, signal_date)
        report = RunReport()
        try:
            as_of, results = compute_and_cache_all(
                repo, engine, as_of=signal_date, run_report=report
            )
        except StrategyCacheWriteError as e:
            logger.exception("strategy cache write (%s) failed: %s", label, e)
            as_of, results = e.as_of, e.results
        else:
            logger.info(
                "strategy cache refreshed (%s): as_of=%s, strategies=%d",
                label, as_of, len(results),
            )
    except Exception as e:
        logger.exception("strategy cache refresh (%s) failed: %s", label, e)
        return
    if as_of != signal_date:
        logger.warning(
            "strategy picks not recorded (%s): computed as_of %s != %s", label, as_of, signal_date
        )
        return
    try:
        from app.services import strategy_pick_history

        strategy_pick_history.record(data_dir, signal_date, results, report, label, input_mtime)
    except Exception:
        logger.exception("strategy picks record (%s) failed for %s", label, signal_date)
    try:
        _, etf_results = compute_and_cache_all(repo, engine, asset_type="etf", as_of=signal_date)
        logger.info(
            "ETF strategy cache refreshed (%s): as_of=%s, strategies=%d",
            label, signal_date, len(etf_results),
        )
    except Exception as e:
        logger.exception("ETF strategy cache refresh (%s) failed: %s", label, e)


BENCHMARK_REFRESH_DAYS = 60
BENCHMARK_RETRY_MINUTES = 10
# About 60 sessions plus holidays, so the regime MA60 exists from the first stock session on.
REGIME_INDEX_WARMUP_DAYS = 100

# Ends before the next day's 16:00 post-close cutoff, so a late after-close run, even one past
# Taipei midnight, still resolves the missed session as its target trading day.
TAIWAN_UPDATE_MISFIRE_GRACE_SECONDS = 18 * 3600


def refresh_benchmark_index(label: str) -> date | None:
    """Refetch recent TAIEX bars, bypassing the current-month cache period.

    Returns the latest stored index date in the window afterwards. Never raises.
    """
    try:
        from app.taiwan.benchmarks import TAIEX
        from app.taiwan.index_daily import get_index_daily_service
        from app.taiwan.realtime.calendar import taipei_today

        today = taipei_today()
        frame = get_index_daily_service().read_range(
            TAIEX.symbol,
            today - timedelta(days=BENCHMARK_REFRESH_DAYS),
            today,
            refresh_current_month=True,
        )
        latest = frame["date"].max() if not frame.is_empty() else None
        logger.info("benchmark index refreshed (%s): latest=%s", label, latest)
    except Exception as e:
        logger.exception("benchmark index refresh (%s) failed: %s", label, e)
        latest = None
    _backfill_regime_index(label)
    _refresh_regime_history(label)
    return latest


def retry_missing_benchmark_index() -> None:
    """Refetch TAIEX while any stock session in the MA60 window has no TAIEX bar. Never raises."""
    try:
        from app.services.regime_builder import REGIME_MA_WINDOW
        from app.taiwan.benchmarks import TAIEX
        from app.taiwan.daily_store import TaiwanDailyStore
        from app.taiwan.index_daily import get_index_daily_service

        sessions = TaiwanDailyStore().available_dates()[-REGIME_MA_WINDOW:]
        if not sessions:
            return
        # The index store also holds TPEx rows, so the partition existing proves nothing.
        service = get_index_daily_service()
        bars = service.store.scan_range([TAIEX.symbol], sessions[0], sessions[-1])
        missing = sorted(set(sessions) - set(bars["date"].to_list()))
        if not missing:
            return
        # A past month counts as complete once its last session is stored, and that may have been
        # judged before the stock bars arrived, so a plain read would skip these months.
        for session in missing:
            service.force_refetch(TAIEX.symbol, session)
    except Exception:
        logger.warning("benchmark index retry check failed", exc_info=True)
        return
    logger.warning(
        "no TAIEX bar for %d stock sessions, latest %s; refetching", len(missing), missing[-1]
    )
    refresh_benchmark_index("index retry")


def _first_stock_session() -> date | None:
    from app.taiwan.daily_store import TaiwanDailyStore

    dates = TaiwanDailyStore().available_dates()
    return dates[0] if dates else None


def _backfill_regime_index(label: str) -> None:
    """Reach back far enough that the first stock session already has a TAIEX MA60."""
    try:
        from app.taiwan.benchmarks import TAIEX
        from app.taiwan.index_daily import get_index_daily_service
        from app.taiwan.realtime.calendar import taipei_today

        first = _first_stock_session()
        if first is None:
            return
        get_index_daily_service().ensure_range(
            TAIEX.symbol, first - timedelta(days=REGIME_INDEX_WARMUP_DAYS), taipei_today()
        )
    except Exception as e:
        logger.warning("regime index backfill (%s) failed: %s", label, e)


def _refresh_regime_history(label: str) -> None:
    try:
        from app.config import settings
        from app.services.regime_builder import refresh_regime_history

        frame = refresh_regime_history(settings.data_dir)
        logger.info(
            "regime history refreshed (%s): sessions=%d latest=%s",
            label, frame.height, frame["date"].max() if frame.height else None,
        )
    except Exception as e:
        logger.warning("regime history refresh (%s) failed: %s", label, e)


def refresh_quarterly_financials(label: str) -> None:
    """Archive the latest official quarter's statements for display only. Never raises.

    Its 24 statement lists share TaiwanOfficialFundamentals' per-day cache, so a later run on the
    same Taipei date sends no request for a list that already loaded.
    """
    try:
        from app.taiwan.quarterly_financials import refresh_latest_quarter

        report = refresh_latest_quarter()
        logger.info(
            "quarterly financials archived (%s): added=%d unchanged=%d revised=%d "
            "ambiguous=%d failed_lists=%d",
            label, report.added, report.unchanged, report.revised,
            len(report.ambiguous), len(report.failures),
        )
    except Exception as e:
        logger.exception("quarterly financials archive (%s) failed: %s", label, e)


def refresh_monthly_revenue(label: str) -> None:
    """Archive both exchanges' latest official monthly revenue for display only. Never raises.

    Its 2 lists share TaiwanOfficialFundamentals' per-day cache, so a later run on the same
    Taipei date sends no request for a list that already loaded.
    """
    try:
        from app.taiwan.monthly_revenue import refresh_latest_month

        report = refresh_latest_month()
        logger.info(
            "monthly revenue archived (%s): added=%d unchanged=%d revised=%d "
            "ambiguous=%d failed_lists=%d",
            label, report.added, report.unchanged, report.revised,
            len(report.ambiguous), len(report.failures),
        )
    except Exception as e:
        logger.exception("monthly revenue archive (%s) failed: %s", label, e)


def _enriched_partition_mtime(data_dir: Path, day: date) -> float | None:
    """Never raises: a missing or unreadable mtime only disables the stale-input check."""
    try:
        path = Path(data_dir) / ENRICHED_DIR_NAME / f"date={day.isoformat()}" / "part.parquet"
        return path.stat().st_mtime
    except FileNotFoundError:
        return None
    except Exception:
        logger.warning("enriched partition mtime unreadable for %s", day, exc_info=True)
        return None


def start_scheduler() -> AsyncIOScheduler:
    """Start the scheduler: the Taiwan after-close updates and the holiday schedule refresh."""
    scheduler = AsyncIOScheduler(timezone="Asia/Taipei")

    # 台股盤後增量更新, 分兩班。官方全市場快照端點: Daily (TWSE 1 + TPEx 1) +
    # Inst (2) + Margin (2) = ~6 次 HTTP 請求 / 日。
    # 拆班原因: 交易所公布資券餘額的時間晚於三大法人, 單一 16:30 班次抓不到當日
    # 資券, 於是資券永遠落後一個交易日, 資料狀態也就天天顯示「尚未完全更新」。
    def _scheduled_taiwan_update(label: str, **datasets: bool) -> None:
        try:
            _update_and_publish(label, **datasets)
        finally:
            refresh_quarterly_financials(label)
            refresh_monthly_revenue(label)

    def _update_and_publish(
        label: str,
        *,
        refresh_daily: bool,
        refresh_institutional: bool,
        refresh_margin: bool,
    ) -> None:
        refresh_benchmark_index(label)
        try:
            from app.taiwan.daily_update import TaiwanDailyUpdateService
            svc = TaiwanDailyUpdateService()
            result = svc.run_update(
                refresh_daily=refresh_daily,
                refresh_institutional=refresh_institutional,
                refresh_margin=refresh_margin,
            )
            logger.info(
                "Scheduled Taiwan update (%s) finished: overall=%s, daily=%s, inst=%s, margin=%s",
                label, result.overall_status, result.daily.status,
                result.institutional.status, result.margin.status,
            )
            if result.daily.note:
                logger.info("Scheduled Taiwan update (%s) daily note: %s", label, result.daily.note)
            if result.institutional.note:
                logger.info("Scheduled Taiwan update (%s) institutional note: %s", label, result.institutional.note)
        except Exception as e:
            logger.exception("Scheduled Taiwan update (%s) job failed: %s", label, e)
            return
        # run_update reports a soft failure by status rather than by raising, so an
        # exception handler alone would recompute picks off stale prices.
        # Gate on the daily bars specifically, not overall_status: a failed daily fetch
        # alongside a successful institutional one aggregates to "partial"
        # (daily_update.py: any failed + any success -> partial), which would let
        # exactly the stale-price case through. A later dataset lagging is fine here
        # because the strategies read daily bars.
        if result.daily.status == "failed":
            logger.warning(
                "strategy cache refresh (%s) skipped: daily bars failed to update", label
            )
            return
        refresh_enriched_cache(label)
        refresh_strategy_cache(label)

    # 16:30 — 日線與三大法人 (兩者在此時已公布)
    scheduler.add_job(
        _scheduled_taiwan_update,
        trigger=CronTrigger(day_of_week="mon-fri", hour=16, minute=30, timezone="Asia/Taipei"),
        id="taiwan_daily_update",
        kwargs={
            "label": "daily+institutional",
            "refresh_daily": True,
            "refresh_institutional": True,
            "refresh_margin": False,
        },
        misfire_grace_time=TAIWAN_UPDATE_MISFIRE_GRACE_SECONDS,
        coalesce=True,
        max_instances=1,
        replace_existing=True,
    )

    # 21:40 - margin, which the exchange publishes later. Daily bars and institutional flows run
    # again so a failed or early 16:30 run gets a second chance: provisional days are refetched
    # here, after the daily final cutoff, which finalizes them; other stored days are skipped.
    from app.taiwan.daily_update import MARGIN_PUBLISH_HOUR, MARGIN_PUBLISH_MINUTE

    scheduler.add_job(
        _scheduled_taiwan_update,
        trigger=CronTrigger(
            day_of_week="mon-fri",
            hour=MARGIN_PUBLISH_HOUR,
            minute=MARGIN_PUBLISH_MINUTE,
            timezone="Asia/Taipei",
        ),
        id="taiwan_margin_update",
        kwargs={
            "label": "margin",
            "refresh_daily": True,
            "refresh_institutional": True,
            "refresh_margin": True,
        },
        misfire_grace_time=TAIWAN_UPDATE_MISFIRE_GRACE_SECONDS,
        coalesce=True,
        max_instances=1,
        replace_existing=True,
    )

    # The TAIEX fetch often fails at 16:30, and without that bar no pick is downgraded by the
    # market filter. Only local files are read once no bar is missing.
    scheduler.add_job(
        retry_missing_benchmark_index,
        trigger=IntervalTrigger(minutes=BENCHMARK_RETRY_MINUTES),
        id="taiwan_index_retry",
        misfire_grace_time=3600,
        coalesce=True,
        max_instances=1,
        replace_existing=True,
    )

    def _refresh_holiday_schedule() -> None:
        from app.taiwan.realtime import holidays

        holidays.refresh_upcoming_years()

    # The store fetches each year at most once per day, so a short interval only bounds how
    # long a fresh install or a new year stays unverified.
    scheduler.add_job(
        _refresh_holiday_schedule,
        trigger=IntervalTrigger(hours=3),
        id="taiwan_holiday_refresh",
        next_run_time=datetime.now().astimezone() + timedelta(seconds=30),
        misfire_grace_time=3600,
        coalesce=True,
        max_instances=1,
        replace_existing=True,
    )

    scheduler.start()
    logger.info(
        "scheduler started; taiwan@16:30 (daily+inst) & 21:40 (margin) mon-fri, "
        "index retry@%dmin, holiday schedule@3h",
        BENCHMARK_RETRY_MINUTES,
    )
    return scheduler


# app_state 延迟引用(start_scheduler 在 lifespan 早期调用, app.state 可能还没就绪)
_app_state_ref = None


def set_app_state(app_state) -> None:
    """lifespan 注册 app.state 引用, 供 scheduled job 访问单例。"""
    global _app_state_ref
    _app_state_ref = app_state


def _get_app_state():
    return _app_state_ref
