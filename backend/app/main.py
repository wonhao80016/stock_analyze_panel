"""FastAPI 入口。"""
from __future__ import annotations

import logging
import os
import sys
import time
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app import __version__
from app.api import (
    alerts,
    backtest,
    data,
    ext_data,
    intraday,
    kline,
    monitor_rules,
    screener,
    signals,
    stock_analysis,
    strategy,
    taiwan,
    watchlist,
)
from app.api import auth as auth_api
from app.api import settings as settings_api
from app.api.routes import router as core_router
from app.config import settings
from app.enriched_generation import EnrichedGenerationUnavailableError
from app.extensions.loader import (
    configure_backend_extensions,
    current_extension_context,
    start_backend_extensions,
)
from app.jobs import daily_pipeline
from app.repository import DataStore, KlineRepository
from app.services.auth import AuthStoreCorruptError
from app.services.data_dir_process_lock import DataDirProcessLock
from app.services.matrix_prewarm_owner import MatrixCachePrewarmOwner
from app.services.preferences import PREFERENCES_STORE_UNAVAILABLE_DETAIL, PreferencesStoreError
from app.services.quote_service import QuoteService
from app.taiwan.universe.service import SecurityMasterUnavailableError

logging.basicConfig(
    level=settings.log_level,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


class _AppendOnRotateFailureHandler(RotatingFileHandler):
    """Size-rotating file handler that keeps appending to the live file when rotation fails.

    Windows refuses to rename a file another process holds open.
    """

    rollover_retry_seconds = 60.0

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._rollover_retry_at = 0.0
        self._rollover_failing = False

    def shouldRollover(self, record):  # noqa: N802
        if time.monotonic() < self._rollover_retry_at:
            return False
        return super().shouldRollover(record)

    def doRollover(self):  # noqa: N802
        if self.stream:
            self.stream.close()
            self.stream = None
        # The live file is staged first so a refused rename leaves the backups untouched.
        staged = f"{self.baseFilename}.rotating"
        try:
            if not os.path.exists(staged):
                os.replace(self.baseFilename, staged)
            for index in range(self.backupCount - 1, 0, -1):
                source = f"{self.baseFilename}.{index}"
                if os.path.exists(source):
                    os.replace(source, f"{self.baseFilename}.{index + 1}")
            os.replace(staged, f"{self.baseFilename}.1")
        except OSError as exc:
            self._rollover_retry_at = time.monotonic() + self.rollover_retry_seconds
            if not self._rollover_failing:
                self._rollover_failing = True
                print(
                    f"log rotation of {self.baseFilename} failed, still appending to it: {exc!r}",
                    file=sys.stderr,
                    flush=True,
                )
        else:
            self._rollover_failing = False


from app.services.webhook_adapter import (  # noqa: E402
    UrlSecretRedactingFilter,
    install_url_secret_redaction,
)

install_url_secret_redaction()

_backend_log_handler: _AppendOnRotateFailureHandler | None = None


def _attach_backend_log_handler() -> None:
    """Attach the backend.log handler once per process; frozen builds log to desktop.log instead.

    Called from lifespan: the uvicorn --reload supervisor imports this module but never runs
    lifespan, and a handle it held open would block the worker's rotation on Windows.
    """
    global _backend_log_handler
    if _backend_log_handler is not None or getattr(sys, "frozen", False):
        return
    try:
        log_path = settings.data_dir / "backend.log"
        log_path.parent.mkdir(parents=True, exist_ok=True)
        handler = _AppendOnRotateFailureHandler(
            log_path, maxBytes=10 * 1024 * 1024, backupCount=3,
            mode="a", encoding="utf-8", errors="replace",
        )
    except Exception as exc:
        logger.warning("backend.log unavailable, logging to the terminal only: %s", exc)
        return
    handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s"))
    handler.addFilter(UrlSecretRedactingFilter())
    logging.getLogger().addHandler(handler)
    _backend_log_handler = handler


def _build_strategy_engine(data_dir: Path):
    from app.strategy import config as strategy_config
    from app.strategy.engine import StrategyEngine, user_strategy_dirs

    user_dirs = user_strategy_dirs(data_dir)
    return StrategyEngine(
        strategy_dirs=[Path(__file__).resolve().parent / "strategy" / "builtin", *user_dirs],
        disabled_dirs=() if settings.allow_user_python_strategies else user_dirs,
        override_loader=lambda sid: strategy_config.load_override(data_dir, sid),
    )


@asynccontextmanager
async def _application_lifespan(app: FastAPI):
    logger.info("Itoy 的台股監控看板 v%s starting", __version__)

    # 首次启动: 若配置了 AUTH_PASSWORD 环境变量且未设过密码, 用它初始化。
    # 公网部署免 SSH 端口转发; 已设过密码则不覆盖 (改密码走 UI)。
    try:
        from app.services import auth as auth_service
        auth_service.bootstrap_from_env()
    except Exception as e:  # noqa: BLE001
        logger.warning("auth bootstrap failed: %s", e)

    # 数据层
    store = DataStore()
    repo = KlineRepository(store)
    app.state.repo = repo
    # 在接受回测请求前固定 managed generation，避免首批并发 worker 各自创建版本。
    if settings.backtest_matrix_disk_cache_enabled:
        try:
            repo.get_matrix_data_generation("stock")
        except EnrichedGenerationUnavailableError as exc:
            logger.warning("enriched generation requires a full rebuild: %s", exc)
    # 指标异步预热标志: enriched 缓存在后台线程构建, 完成后置 True
    app.state.indicators_ready = False
    repo._on_warmup_done = lambda: setattr(app.state, "indicators_ready", True)  # noqa: SLF001

    # Polars 缓存预热 — enriched 的重计算 (107万行 compute_indicators) 推后台,
    # instruments/index/ETF 仍同步 (毫秒级)。应用立即 ready, 指标算完后自动替换。
    repo.refresh_cache(background=True)

    # 自定义数据源配置(可选): 失败只记录错误, 不影响 TickFlow 基准路径。
    try:
        from app.data_providers import custom as custom_sources
        custom_sources.load_all()
        logger.info("custom data sources loaded: %d", len(custom_sources.list_sources()))
    except Exception as e:  # noqa: BLE001
        logger.warning("custom data sources init failed: %s", e)

    # 全局行情服务
    qs = QuoteService()
    app.state.quote_service = qs
    qs.set_repo(repo)
    qs.boot_check()

    qs.set_app_state(app.state)

    try:
        daily_pipeline.set_app_state(app.state)
        scheduler = daily_pipeline.start_scheduler()
        app.state.scheduler = scheduler
    except Exception as e:  # noqa: BLE001
        logger.warning("scheduler not started: %s", e)
        app.state.scheduler = None

    try:
        import threading

        from app.services.data_integrity import boot_integrity_check

        timer = threading.Timer(30.0, boot_integrity_check, args=(app.state,))
        timer.daemon = True  # 不阻塞进程退出
        timer.start()
    except Exception as e:  # noqa: BLE001
        logger.warning("integrity boot check scheduling failed: %s", e)

    # Installs from earlier versions may still hold these A-share presets: their data stays
    # readable and manually fetchable, but the pull scheduler never refreshes them.
    _ASHARE_EXT_PRESET_IDS = (
        "ext_gn_ths",
        "ext_hy_ths",
    )

    # 扩展数据定时拉取: 通用调度器, 对任何启用了 pull 的 ExtConfig 生效。
    from app.services.ext_pull import pull_scheduler
    pull_scheduler.start(store.data_dir)
    pull_scheduler.set_excluded_ids(_ASHARE_EXT_PRESET_IDS)
    pull_scheduler.refresh(store.data_dir)
    app.state.pull_scheduler = pull_scheduler

    # 策略引擎
    from app.services.screener import ScreenerService

    _screener_svc = ScreenerService(repo)
    _etf_screener_svc = ScreenerService(repo, asset_type="etf")
    strategy_engine = _build_strategy_engine(store.data_dir)
    app.state.strategy_engine = strategy_engine
    logger.info("strategy engine loaded: %d strategies", len(strategy_engine.list_strategies()))

    matrix_prewarm_owner = MatrixCachePrewarmOwner()

    def _schedule_matrix_cache_prewarm() -> None:
        if (
            not settings.backtest_matrix_disk_cache_enabled
            or not settings.backtest_matrix_cache_prewarm
        ):
            return

        def _prewarm() -> None:
            from app.backtest.engine import BacktestEngine
            from app.backtest.matrix import MatrixPrewarmCancelledError
            from app.backtest.strategy import prewarm_matrix_cache
            from app.services.heavy_job_limiter import (
                HeavyJobCancelledError,
                shared_heavy_job_limiter,
            )

            try:
                latest = repo.latest_enriched_date("stock")
                if latest is None:
                    logger.info("matrix cache prewarm skipped: no stock enriched data")
                    return

                with shared_heavy_job_limiter.slot(
                    "normal",
                    cancel_event=matrix_prewarm_owner.cancel_event,
                ):
                    result = prewarm_matrix_cache(
                        BacktestEngine(repo),
                        strategy_engine,
                        asset_type="stock",
                        latest_date=latest,
                        years=settings.backtest_matrix_cache_prewarm_years,
                        cancel_event=matrix_prewarm_owner.cancel_event,
                    )
                logger.info("matrix cache prewarm done: %s", result)
            except (HeavyJobCancelledError, MatrixPrewarmCancelledError):
                logger.info("matrix cache prewarm cancelled")
            except ValueError as exc:
                # Taiwan enriched data carries no share counts, so the backtest
                # matrix cannot be built from it. That is a skip, not a failure.
                if "fields unavailable" in str(exc):
                    logger.info("matrix cache prewarm skipped: %s", exc)
                else:
                    logger.exception("matrix cache prewarm failed")
            except Exception:  # noqa: BLE001
                logger.exception("matrix cache prewarm failed")

        if not matrix_prewarm_owner.schedule(_prewarm):
            logger.info("matrix cache prewarm already running or shutting down, skip")

    repo._on_refresh_done = _schedule_matrix_cache_prewarm  # noqa: SLF001
    if repo.enriched_ready:
        _schedule_matrix_cache_prewarm()

    # 通用监控规则引擎: 启动时 reload 规则到内存态 (修复重启后告警失效)
    from app.strategy.monitor import MonitorRuleEngine
    from app.strategy import monitor_rules as mr_store
    from app.services import preferences
    from app.services.sector_monitor import SectorMonitorService
    monitor_engine = MonitorRuleEngine()
    sector_monitor_service = SectorMonitorService(repo)
    monitor_engine.set_strategy_engine(strategy_engine)
    monitor_engine.set_data_dir(store.data_dir)
    monitor_engine.set_sector_monitor_service(sector_monitor_service)
    # 复用 ScreenerService 的历史窗口加载器 (三级缓存, 启动预计算命中 ~0ms),
    # 让声明 filter_history 的策略 (如反包) 也能在实时监控里跑选股 → 盘中触发通知。
    monitor_engine.set_history_loader(_screener_svc._load_enriched_history)
    # ETF 版历史加载器: asset_type=etf 的 strategy 型规则用 (只取日K enriched 中证券主档的 ETF)。
    monitor_engine.set_history_loader_etf(_etf_screener_svc._load_enriched_history)

    # 自动迁移: 把旧 strategy_monitor_ids 同步为 type=strategy 规则 (统一到监控页)
    try:
        if preferences.get_strategy_monitor_enabled():
            ids = preferences.get_strategy_monitor_ids()
            if ids:
                names = {s["id"]: s["name"] for s in strategy_engine.list_strategies()}
                mr_store.migrate_strategy_monitors(store.data_dir, ids, names)
                logger.info("strategy monitor migrated: %d strategies", len(ids))
    except Exception as e:  # noqa: BLE001
        logger.warning("strategy monitor migration failed: %s", e)

    try:
        rules = mr_store.load_all(store.data_dir)
        monitor_engine.set_rules(rules)
        logger.info("monitor engine loaded: %d rules", monitor_engine.rule_count)
    except Exception as e:  # noqa: BLE001
        logger.warning("monitor engine load failed: %s", e)
    app.state.monitor_engine = monitor_engine
    app.state.sector_monitor_service = sector_monitor_service

    # 源码内二次开发启动钩子: 仅暴露稳定只读上下文, 单个扩展失败不影响核心启动。
    extension_registry = app.state.extension_registry
    start_backend_extensions(
        current_extension_context(data_dir=store.data_dir, repository=repo),
        extension_registry,
    )

    try:
        yield
    finally:
        repo._on_refresh_done = None  # noqa: SLF001
        if not matrix_prewarm_owner.shutdown(timeout=5.0):
            logger.warning("matrix cache prewarm did not stop within 5 seconds")
        if app.state.scheduler:
            app.state.scheduler.shutdown(wait=False)
        ps = getattr(app.state, "pull_scheduler", None)
        if ps:
            ps.stop()
        qs = getattr(app.state, "quote_service", None)
        if qs:
            qs.stop(persist=False)
        logger.info("shutdown")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Taken before startup work: uvicorn runs startup before binding, so a second process
    # would otherwise start schedulers, monitors and prewarm against the same data_dir.
    process_lock = DataDirProcessLock(settings.data_dir)
    process_lock.acquire()
    try:
        _attach_backend_log_handler()
        async with _application_lifespan(app):
            yield
    finally:
        process_lock.release()


app = FastAPI(
    title="Itoy 的台股監控看板",
    version=__version__,
    description="台股選股、監控與回測面板",
    lifespan=lifespan,
)

# 压缩: 面板的几个端点回传整份缓存 (策略选股快取单次即 3MB 量级), 未压缩直送
# 会让看板与策略库每次开页都拖一份完整 JSON。SSE 由 Starlette 预设排除
# (text/event-stream), 逐块推送的 ndjson 串流则由端点自行标记 identity 跳过 —
# GZipMiddleware 不会 flush 每个 chunk, 压了会把进度事件憋到最后一次吐出。
app.add_middleware(GZipMiddleware, minimum_size=1024)

# ================================================================
# 访问认证中间件
# ================================================================
# The panel is same-origin only (no CORS): any /api/ request whose Origin differs from Host is 403.
# No password: only loopback peers addressing a loopback Host pass; everything else is 403.
# Password set: a valid session cookie is required (401 otherwise); /api/auth/* and probes are exempt.
_AUTH_WHITELIST_PREFIX = ("/api/auth/",)
_AUTH_WHITELIST_EXACT = ("/health", "/api/health", "/openapi.json", "/docs", "/redoc")


@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    path = request.url.path
    # 仅 /api/ 走认证; 静态资源(前端页面/assets)放行, 由前端处理跳转
    if not path.startswith("/api/"):
        return await call_next(request)
    if auth_api._is_cross_origin(request):
        return JSONResponse(
            status_code=403,
            content={"detail": "拒绝跨来源请求", "code": "CROSS_ORIGIN_FORBIDDEN"},
        )
    # 白名单放行(设密码/登录/探活本身不拦)
    if path.startswith(_AUTH_WHITELIST_PREFIX) or path in _AUTH_WHITELIST_EXACT:
        return await call_next(request)

    from app.services import auth as auth_service
    token = request.cookies.get(auth_api.COOKIE_NAME)
    try:
        configured = auth_service.is_configured()
        has_session = configured and bool(token) and auth_service.is_valid_session(token)
    except auth_service.AuthStoreCorruptError as exc:
        return auth_api.auth_store_corrupt_response(exc)
    # 情况 1+2: 未设密码
    if not configured:
        if auth_api._is_local_request(request):
            return await call_next(request)
        return JSONResponse(
            status_code=403,
            content={
                "detail": f"面板尚未初始化访问密码。{auth_api.SETUP_LOCAL_ONLY_DETAIL}",
                "code": "NOT_INITIALIZED",
            },
        )

    # 情况 3: 已设密码, 检查会话
    if has_session:
        return await call_next(request)
    # 未登录: 401(前端跳登录页)
    return JSONResponse(status_code=401, content={"detail": "未登录或会话已过期"})


# 路由
app.include_router(core_router)
app.include_router(auth_api.router)
app.include_router(kline.router)
app.include_router(watchlist.router)
app.include_router(screener.router)
app.include_router(backtest.router)
app.include_router(intraday.router)
app.include_router(data.router)
app.include_router(ext_data.router)
app.include_router(stock_analysis.router)
app.include_router(settings_api.router)
app.include_router(strategy.router)
app.include_router(signals.router)
app.include_router(monitor_rules.router)
app.include_router(alerts.router)
app.include_router(taiwan.router)

# 二次开发路由与小粒度策略在所有核心路由后注册, 禁止覆盖核心路径。
extension_registry, _extension_load_errors = configure_backend_extensions(app)
app.state.extension_registry = extension_registry


@app.exception_handler(EnrichedGenerationUnavailableError)
async def enriched_generation_unavailable_handler(
    request: Request, exc: EnrichedGenerationUnavailableError
) -> JSONResponse:
    return JSONResponse(status_code=503, content={"detail": str(exc)})


@app.exception_handler(SecurityMasterUnavailableError)
async def security_master_unavailable_handler(
    request: Request, exc: SecurityMasterUnavailableError
) -> JSONResponse:
    return JSONResponse(status_code=503, content={"detail": str(exc)})


@app.exception_handler(AuthStoreCorruptError)
async def auth_store_corrupt_handler(request: Request, exc: AuthStoreCorruptError) -> JSONResponse:
    return auth_api.auth_store_corrupt_response(exc)


@app.exception_handler(PreferencesStoreError)
async def preferences_store_error_handler(request: Request, exc: PreferencesStoreError) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"detail": PREFERENCES_STORE_UNAVAILABLE_DETAIL, "code": "PREFERENCES_STORE_UNAVAILABLE"},
    )

# 生产期静态文件(前端 dist)
_static = Path(settings.static_dir)
if _static.exists():
    if (_static / "assets").exists():
        app.mount("/assets", StaticFiles(directory=_static / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa_fallback(full_path: str):  # noqa: ARG001
        """所有未匹配路径回退到 index.html — React Router 接管。

        index.html 禁止缓存 (Cache-Control: no-store), 确保浏览器每次拿到
        最新版本引用的 JS/CSS 文件名 (assets 带 hash, 可长缓存)。
        """
        index = _static / "index.html"
        if index.exists():
            return FileResponse(
                index,
                headers={"Cache-Control": "no-store, must-revalidate"},
            )
        return {"error": "frontend not built"}
