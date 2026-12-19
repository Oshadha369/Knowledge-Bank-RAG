"""Starts the real server command, as a person or Docker would."""

import os
import subprocess
import sys
from pathlib import Path

API = Path(__file__).resolve().parent.parent


def start(env_extra: dict[str, str]) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("KB_")}
    env.update(env_extra)
    env["PYTHONPATH"] = str(API / "src")
    return subprocess.run(
        [sys.executable, "-m", "uvicorn", "--factory", "kb_api.main:create_app", "--port", "0"],
        cwd=API / "tests",  # not the folder with a real .env, so only the environment counts
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )


def test_the_server_refuses_to_start_without_a_database_address() -> None:
    done = start({})
    assert done.returncode != 0
    for name in (
        "KB_DATABASE_URL",
        "KB_SUPABASE_URL",
        "KB_VALKEY_URL",
        "KB_STORAGE_BUCKET",
        "KB_STORAGE_ACCESS_KEY_ID",
        "KB_STORAGE_SECRET_ACCESS_KEY",
    ):
        assert name in done.stderr
    assert "Traceback" not in done.stderr


def test_the_message_does_not_repeat_the_password() -> None:
    done = start(
        {
            "KB_DATABASE_URL": "mysql://user:secret-pass@localhost/db",
            "KB_SUPABASE_URL": "https://abc.supabase.co",
            "KB_VALKEY_URL": "valkey://localhost:6379/0",
            "KB_STORAGE_BUCKET": "kb-files",
            "KB_STORAGE_ACCESS_KEY_ID": "id-not-for-logs",
            "KB_STORAGE_SECRET_ACCESS_KEY": "secret-not-for-logs",
        }
    )
    assert done.returncode != 0
    assert "KB_DATABASE_URL" in done.stderr
    assert "secret-pass" not in done.stderr + done.stdout
    assert "secret-not-for-logs" not in done.stderr + done.stdout


def test_the_interactive_api_pages_can_be_switched_off() -> None:
    from fastapi.testclient import TestClient

    from kb_api.main import create_app
    from tests.conftest import make_settings

    for enabled, expected in ((True, 200), (False, 404)):
        app = create_app(make_settings(api_docs=enabled))
        with TestClient(app) as client:
            assert client.get("/docs").status_code == expected
            assert client.get("/openapi.json").status_code == expected
            assert client.get("/api/v1/health").status_code == 200
