"""Only the serving process opens backend.log, and it keeps every record when Windows refuses a rotation."""
from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

import pytest


def _make_handler(log_path: Path) -> RotatingFileHandler:
    from app.main import _AppendOnRotateFailureHandler

    handler = _AppendOnRotateFailureHandler(log_path, maxBytes=100, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(message)s"))
    return handler


def _record(message: str) -> logging.LogRecord:
    return logging.LogRecord("app.tests.log_rotation", logging.INFO, __file__, 0, message, None, None)


@pytest.fixture
def live_log_held_open(monkeypatch, tmp_path):
    """Refuse renaming backend.log the way Windows does while another process has it open."""
    log_path = tmp_path / "backend.log"
    state = {"held": True, "refused": 0}

    def refuse_live_file(rename):
        def wrapper(src, dst, *args, **kwargs):
            if state["held"] and Path(src) == log_path:
                state["refused"] += 1
                raise PermissionError(
                    13, "The process cannot access the file because it is being used by another process", str(src)
                )
            return rename(src, dst, *args, **kwargs)

        return wrapper

    monkeypatch.setattr(os, "rename", refuse_live_file(os.rename))
    monkeypatch.setattr(os, "replace", refuse_live_file(os.replace))
    return log_path, state


def test_records_and_backups_survive_a_refused_rotation(live_log_held_open, capsys):
    log_path, state = live_log_held_open
    for index in (1, 2, 3):
        Path(f"{log_path}.{index}").write_text(f"backup {index}\n", encoding="utf-8")
    log_path.write_text("x" * 200 + "\n", encoding="utf-8")

    handler = _make_handler(log_path)
    try:
        handler.handle(_record("first after refused rotation"))
        handler.handle(_record("second after refused rotation"))
    finally:
        handler.close()

    written = log_path.read_text(encoding="utf-8")
    assert written.startswith("x" * 200)
    assert "first after refused rotation" in written
    assert "second after refused rotation" in written
    for index in (1, 2, 3):
        assert Path(f"{log_path}.{index}").read_text(encoding="utf-8") == f"backup {index}\n"
    assert state["refused"] == 1
    reported = [line for line in capsys.readouterr().err.splitlines() if line.strip()]
    assert len(reported) == 1
    assert str(log_path) in reported[0]


def test_rotation_resumes_once_the_live_file_is_released(live_log_held_open):
    log_path, state = live_log_held_open
    log_path.write_text("old " * 50 + "\n", encoding="utf-8")

    handler = _make_handler(log_path)
    handler.rollover_retry_seconds = 0.0
    try:
        handler.handle(_record("written while held"))
        state["held"] = False
        handler.handle(_record("written after release"))
    finally:
        handler.close()

    rotated = Path(f"{log_path}.1").read_text(encoding="utf-8")
    assert rotated.startswith("old ")
    assert "written while held" in rotated
    assert log_path.read_text(encoding="utf-8") == "written after release\n"
    assert not Path(f"{log_path}.rotating").exists()


BACKEND_DIR = Path(__file__).resolve().parents[1]
URL_SECRET = "lifespan-secret-0123456789"

_STARTUP_PROBE = f"""
import asyncio, json, logging
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

import app.main as main_module
from app.config import settings

log_path = settings.data_dir / "backend.log"


def backend_log_handlers():
    root = logging.getLogger()
    return [h for h in root.handlers if Path(getattr(h, "baseFilename", "")) == log_path]


after_import = {{"handlers": len(backend_log_handlers()), "log_exists": log_path.exists()}}


@asynccontextmanager
async def application_lifespan(_app):
    logging.getLogger("app.tests.startup").warning(
        "fetch failed: https://example.test/api?token={URL_SECRET}&date=2026-11-30"
    )
    yield


main_module._application_lifespan = application_lifespan


async def serve_once():
    async with main_module.lifespan(SimpleNamespace()):
        pass


asyncio.run(serve_once())
asyncio.run(serve_once())
handlers = backend_log_handlers()
for handler in handlers:
    handler.flush()
print(json.dumps({{
    "after_import": after_import,
    "after_startups": len(handlers),
    "written": log_path.read_text(encoding="utf-8") if log_path.exists() else "",
}}))
"""


@pytest.fixture(scope="module")
def fresh_backend_process(tmp_path_factory) -> dict:
    """Import app.main and run lifespan twice in a fresh interpreter, as a uvicorn worker would."""
    root = tmp_path_factory.mktemp("fresh-backend")
    env = {
        **os.environ,
        "DATA_DIR": str(root / "data"),
        "CACHE_DIR": str(root / "data" / "tmp"),
        "TICKFLOW_ENV_FILE": str(root / "absent.env"),
    }
    completed = subprocess.run(
        [sys.executable, "-c", _STARTUP_PROBE],
        cwd=BACKEND_DIR, env=env, capture_output=True, text=True, encoding="utf-8", timeout=300,
    )
    assert completed.returncode == 0, completed.stderr[-3000:]
    return json.loads(completed.stdout.strip().splitlines()[-1])


def test_importing_app_main_leaves_backend_log_closed(fresh_backend_process):
    # The uvicorn --reload supervisor only imports the app; a handle it opened would block rotation.
    assert fresh_backend_process["after_import"] == {"handlers": 0, "log_exists": False}


def test_lifespan_attaches_one_redacting_backend_log_handler(fresh_backend_process):
    assert fresh_backend_process["after_import"]["handlers"] == 0
    assert fresh_backend_process["after_startups"] == 1
    written = fresh_backend_process["written"]
    assert written.count("fetch failed: https://example.test/api?") == 2
    assert "date=2026-11-30" in written
    assert URL_SECRET not in written
