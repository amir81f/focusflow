#!/usr/bin/env python3
"""Zero-dependency HTTP server, atomic JSON storage, and packager for FocusFlow."""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import functools
import http.server
import io
import json
import os
import socketserver
import sys
import tempfile
import threading
import urllib.parse
import webbrowser
import zipfile
from pathlib import Path
from typing import Any

VERSION = "1.0.0"
ROOT_DIR = Path(__file__).resolve().parent
WEB_DIR = ROOT_DIR / "web"
DATA_DIR = ROOT_DIR / "data"
DIST_DIR = ROOT_DIR / "dist"
DEFAULT_DATA_FILE = DATA_DIR / "focusflow.json"

MAX_BODY_BYTES = 2 * 1024 * 1024

RELEASE_FILES = (
    "README.md",
    "LICENSE",
    "server.py",
    ".gitignore",
    "web/index.html",
    "web/styles.css",
    "web/logic.js",
    "web/audio.js",
    "web/app.js",
    "tests/test_focusflow.py",
)


def default_state() -> dict[str, Any]:
    """Return clean initial workspace state for first-time users."""
    today = dt.date.today()
    yesterday = (today - dt.timedelta(days=1)).isoformat()
    two_days_ago = (today - dt.timedelta(days=2)).isoformat()
    today_iso = today.isoformat()

    return {
        "tasks": [
            {
                "id": "t-1",
                "title": "Plan top 3 priorities for today",
                "status": "todo",
                "priority": "high",
                "tag": "Planning",
                "estPomodoros": 1,
                "donePomodoros": 0,
                "createdAt": today_iso,
            },
            {
                "id": "t-2",
                "title": "Deep focus sprint (25 min)",
                "status": "in_progress",
                "priority": "high",
                "tag": "Work",
                "estPomodoros": 2,
                "donePomodoros": 1,
                "createdAt": today_iso,
            },
            {
                "id": "t-3",
                "title": "Review daily notes & inbox zero",
                "status": "done",
                "priority": "medium",
                "tag": "Routine",
                "estPomodoros": 1,
                "donePomodoros": 1,
                "createdAt": yesterday,
            },
        ],
        "habits": [
            {
                "id": "h-1",
                "name": "Deep Work 50m",
                "color": "#6366f1",
                "dates": [two_days_ago, yesterday],
            },
            {
                "id": "h-2",
                "name": "Exercise / Walk",
                "color": "#10b981",
                "dates": [two_days_ago, today_iso],
            },
            {
                "id": "h-3",
                "name": "Read 20 Pages",
                "color": "#f59e0b",
                "dates": [yesterday],
            },
        ],
        "sessions": [
            {
                "id": "s-1",
                "date": today_iso,
                "minutes": 25,
                "mode": "focus",
                "taskTitle": "Deep focus sprint (25 min)",
            }
        ],
        "settings": {
            "focusMinutes": 25,
            "shortBreakMinutes": 5,
            "longBreakMinutes": 15,
            "soundEnabled": True,
            "ambientNoise": False,
        },
    }


def validate_state(payload: Any) -> dict[str, Any]:
    """Validate and normalize incoming workspace state."""
    if not isinstance(payload, dict):
        raise ValueError("State payload must be a JSON object.")

    for key in ("tasks", "habits", "sessions"):
        if key not in payload or not isinstance(payload[key], list):
            raise ValueError(f"Field '{key}' must be a list.")

    settings = payload.get("settings", {})
    if not isinstance(settings, dict):
        raise ValueError("Field 'settings' must be an object.")

    defaults = default_state()["settings"]
    normalized_settings = {
        "focusMinutes": _clamp_int(settings.get("focusMinutes", defaults["focusMinutes"]), 1, 120),
        "shortBreakMinutes": _clamp_int(
            settings.get("shortBreakMinutes", defaults["shortBreakMinutes"]), 1, 60
        ),
        "longBreakMinutes": _clamp_int(
            settings.get("longBreakMinutes", defaults["longBreakMinutes"]), 1, 90
        ),
        "soundEnabled": bool(settings.get("soundEnabled", defaults["soundEnabled"])),
        "ambientNoise": bool(settings.get("ambientNoise", defaults["ambientNoise"])),
    }

    return {
        "tasks": payload["tasks"],
        "habits": payload["habits"],
        "sessions": payload["sessions"],
        "settings": normalized_settings,
    }


def _clamp_int(value: Any, low: int, high: int) -> int:
    try:
        num = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Expected integer setting, got {value!r}") from exc
    return max(low, min(high, num))


class StateStore:
    """Thread-safe atomic JSON persistence store."""

    def __init__(self, data_file: Path = DEFAULT_DATA_FILE) -> None:
        self.data_file = data_file
        self._lock = threading.Lock()

    def load(self) -> dict[str, Any]:
        with self._lock:
            if not self.data_file.exists():
                seed = default_state()
                self._write_locked(seed)
                return seed
            raw = json.loads(self.data_file.read_text(encoding="utf-8"))
            return validate_state(raw)

    def save(self, payload: Any) -> dict[str, Any]:
        validated = validate_state(payload)
        with self._lock:
            self._write_locked(validated)
        return validated

    def _write_locked(self, data: dict[str, Any]) -> None:
        self.data_file.parent.mkdir(parents=True, exist_ok=True)
        serialized = json.dumps(data, ensure_ascii=False, indent=2)
        fd, tmp_name = tempfile.mkstemp(
            dir=str(self.data_file.parent), prefix=".focusflow-", suffix=".tmp"
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as tmp:
                tmp.write(serialized)
                tmp.flush()
                os.fsync(tmp.fileno())
            os.replace(tmp_name, self.data_file)
        except Exception:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise


def build_csv_report(state: dict[str, Any]) -> str:
    """Generate a clean CSV report of tasks and focus sessions."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Section", "Title / Mode", "Status / Date", "Priority / Minutes", "Tag", "Pomodoros"])

    for t in state.get("tasks", []):
        writer.writerow(
            [
                "Task",
                _safe_csv_cell(t.get("title", "")),
                t.get("status", ""),
                t.get("priority", ""),
                _safe_csv_cell(t.get("tag", "")),
                f"{t.get('donePomodoros', 0)}/{t.get('estPomodoros', 1)}",
            ]
        )

    for s in state.get("sessions", []):
        writer.writerow(
            [
                "Session",
                _safe_csv_cell(s.get("taskTitle", "Free Focus")),
                s.get("date", ""),
                f"{s.get('minutes', 0)} min",
                s.get("mode", "focus"),
                1,
            ]
        )

    return buf.getvalue()


def _safe_csv_cell(val: Any) -> str:
    text = str(val)
    if text and text[0] in ("=", "+", "-", "@"):
        return "'" + text
    return text


class FocusFlowHandler(http.server.SimpleHTTPRequestHandler):
    """Serve static frontend assets and local FocusFlow API endpoints."""

    store: StateStore

    def __init__(self, *args: Any, store: StateStore, **kwargs: Any) -> None:
        self.store = store
        super().__init__(*args, **kwargs)

    def do_GET(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            self._send_json(200, {"status": "ok", "app": "FocusFlow", "version": VERSION})
            return
        if parsed.path == "/api/state":
            self._send_json(200, self.store.load())
            return
        if parsed.path == "/api/export/csv":
            csv_body = build_csv_report(self.store.load()).encode("utf-8-sig")
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="focusflow-report.csv"')
            self.send_header("Content-Length", str(len(csv_body)))
            self.end_headers()
            self.wfile.write(csv_body)
            return
        super().do_GET()

    def do_PUT(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/api/state":
            self._send_json(404, {"error": "Endpoint not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Invalid Content-Length header"})
            return
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(400, {"error": "Request body size out of bounds"})
            return

        raw_bytes = self.rfile.read(length)
        try:
            payload = json.loads(raw_bytes.decode("utf-8"))
            saved = self.store.save(payload)
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
            self._send_json(400, {"error": str(exc)})
            return

        self._send_json(200, saved)

    def _send_json(self, status: int, data: Any) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format: str, *args: object) -> None:
        return


class ReusableTCPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def create_server(
    host: str = "127.0.0.1",
    port: int = 8780,
    data_file: Path = DEFAULT_DATA_FILE,
) -> ReusableTCPServer:
    """Create and bind the FocusFlow server."""
    if not WEB_DIR.is_dir():
        raise FileNotFoundError(f"Web directory missing: {WEB_DIR}")
    store = StateStore(data_file=data_file)
    handler = functools.partial(FocusFlowHandler, directory=str(WEB_DIR), store=store)
    return ReusableTCPServer((host, port), handler)


def build_release_zip(output_path: Path | None = None) -> Path:
    """Package FocusFlow source and tests into a clean downloadable ZIP archive."""
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    archive_path = output_path or (DIST_DIR / f"focusflow-v{VERSION}.zip")
    archive_prefix = Path(f"focusflow-v{VERSION}")

    with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel_path in RELEASE_FILES:
            src = ROOT_DIR / rel_path
            if not src.is_file():
                raise FileNotFoundError(f"Expected release file missing: {src}")
            zf.write(src, arcname=str(archive_prefix / rel_path))

    return archive_path


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run FocusFlow productivity workspace server or package release ZIP."
    )
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8780, help="Port to listen on (default: 8780)")
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Do not open the default browser automatically",
    )
    parser.add_argument(
        "--build-zip",
        action="store_true",
        help="Build dist/focusflow-v<version>.zip and exit",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.build_zip:
        archive = build_release_zip()
        print(f"Built release archive: {archive}")
        return 0

    with create_server(host=args.host, port=args.port) as httpd:
        bound_port = httpd.server_address[1]
        url = f"http://{args.host}:{bound_port}"
        print(f"FocusFlow v{VERSION} running at {url} (Ctrl+C to stop)")
        if not args.no_browser:
            webbrowser.open(url)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down FocusFlow.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
