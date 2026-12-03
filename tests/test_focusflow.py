"""Automated tests for FocusFlow server, persistence, packaging, and JS logic."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR))

import server  # noqa: E402

JSC_PATH = Path("/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc")


class TestFocusFlowBackend(unittest.TestCase):
    """Verify state persistence, validation, HTTP endpoints, and ZIP packaging."""

    def test_required_assets_present_and_offline_ready(self) -> None:
        index_html = (ROOT_DIR / "web" / "index.html").read_text(encoding="utf-8")
        self.assertIn("FocusFlow", index_html)
        self.assertNotIn("https://", index_html)
        self.assertNotIn("http://", index_html)

        for rel in server.RELEASE_FILES:
            self.assertTrue((ROOT_DIR / rel).is_file(), f"Missing release file: {rel}")

    def test_state_store_validation_and_persistence(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            data_file = Path(tmpdir) / "focusflow.json"
            store = server.StateStore(data_file=data_file)

            initial = store.load()
            self.assertTrue(data_file.is_file())
            self.assertGreaterEqual(len(initial["tasks"]), 1)

            initial["tasks"].append(
                {
                    "id": "t-custom",
                    "title": "=SUM(1,2)",
                    "status": "todo",
                    "priority": "high",
                    "tag": "Test",
                    "estPomodoros": 2,
                    "donePomodoros": 0,
                }
            )
            initial["settings"]["focusMinutes"] = 999  # should clamp to 120
            saved = store.save(initial)
            self.assertEqual(saved["settings"]["focusMinutes"], 120)

            reloaded = store.load()
            self.assertEqual(reloaded["tasks"][-1]["id"], "t-custom")

            csv_text = server.build_csv_report(reloaded)
            self.assertIn("'=SUM(1,2)", csv_text)

            with self.assertRaises(ValueError):
                store.save({"tasks": "not-a-list"})

    def test_http_api_and_static_assets(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            data_file = Path(tmpdir) / "focusflow.json"
            httpd = server.create_server(host="127.0.0.1", port=0, data_file=data_file)
            port = httpd.server_address[1]
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()

            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    health = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(health["app"], "FocusFlow")
                    self.assertEqual(health["version"], server.VERSION)

                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/state", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    state = json.loads(resp.read().decode("utf-8"))

                state["tasks"].append(
                    {
                        "id": "t-http",
                        "title": "API task",
                        "status": "in_progress",
                        "priority": "medium",
                        "tag": "API",
                        "estPomodoros": 1,
                        "donePomodoros": 0,
                    }
                )
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/state",
                    data=json.dumps(state).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="PUT",
                )
                with urllib.request.urlopen(req, timeout=5) as put_resp:
                    self.assertEqual(put_resp.status, 200)
                    updated = json.loads(put_resp.read().decode("utf-8"))
                    self.assertTrue(any(t["id"] == "t-http" for t in updated["tasks"]))

                bad_req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/state",
                    data=b'{"bad": true}',
                    headers={"Content-Type": "application/json"},
                    method="PUT",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(bad_req, timeout=5)
                self.assertEqual(ctx.exception.code, 400)

                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/export/csv", timeout=5) as csv_resp:
                    self.assertEqual(csv_resp.status, 200)
                    csv_body = csv_resp.read().decode("utf-8-sig")
                    self.assertIn("API task", csv_body)

                for path in ("/", "/styles.css", "/logic.js", "/audio.js", "/app.js"):
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=5) as asset_resp:
                        self.assertEqual(asset_resp.status, 200)
                        self.assertGreater(len(asset_resp.read()), 50)
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_build_release_zip(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            out_zip = Path(tmpdir) / "focusflow-test.zip"
            built = server.build_release_zip(output_path=out_zip)
            self.assertEqual(built, out_zip)
            self.assertTrue(out_zip.is_file())

            with zipfile.ZipFile(out_zip, "r") as zf:
                self.assertIsNone(zf.testzip())
                names = set(zf.namelist())
                prefix = f"focusflow-v{server.VERSION}"
                for rel in server.RELEASE_FILES:
                    self.assertIn(f"{prefix}/{rel}", names)


@unittest.skipUnless(JSC_PATH.exists(), "JavaScriptCore (jsc) not available on this OS")
class TestFocusFlowFrontendJS(unittest.TestCase):
    """Run unit checks on FocusFlow logic and boot app.js in a minimal DOM mock."""

    def _run_jsc(self, script: str) -> str:
        proc = subprocess.run(
            [str(JSC_PATH), "-e", script],
            capture_output=True,
            text=True,
            check=True,
        )
        return proc.stdout.strip()

    def test_logic_streaks_heatmap_and_filters(self) -> None:
        logic_path = str(ROOT_DIR / "web" / "logic.js")
        js = f"""
        var window = {{}};
        load({logic_path!r});
        var L = window.FocusLogic;

        if (L.formatMMSS(125) !== "02:05") throw new Error("formatMMSS mismatch");

        var today = new Date(2026, 11, 3); // Dec 3, 2026
        if (L.localDateISO(today) !== "2026-12-03") throw new Error("localDateISO mismatch");
        if (L.shiftLocalDate(today, -2) !== "2026-12-01") throw new Error("shiftLocalDate mismatch");

        var streaks = L.computeHabitStreaks(
            ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-12-02", "2026-12-03"],
            today
        );
        if (streaks.current !== 2 || streaks.longest !== 4) {{
            throw new Error("Unexpected streaks: " + JSON.stringify(streaks));
        }}

        var heatmap = L.buildHeatmap(
            [{{ dates: ["2026-12-03"] }}],
            [{{ date: "2026-12-03", mode: "focus" }}, {{ date: "2026-12-03", mode: "focus" }}],
            today,
            84
        );
        if (heatmap.length !== 84) throw new Error("Expected 84 heatmap days");
        var last = heatmap[heatmap.length - 1];
        if (last.date !== "2026-12-03" || last.count !== 3 || last.level !== 3) {{
            throw new Error("Unexpected last heatmap cell: " + JSON.stringify(last));
        }}

        var filtered = L.filterTasks(
            [
                {{ title: "Write API", tag: "Backend", priority: "high" }},
                {{ title: "Read book", tag: "Personal", priority: "low" }}
            ],
            "backend",
            "high"
        );
        if (filtered.length !== 1 || filtered[0].title !== "Write API") {{
            throw new Error("Task filtering failed");
        }}

        var csv = L.buildLocalCsv({{ tasks: [{{ title: "=EVIL()", status: "todo", priority: "high", tag: "", donePomodoros: 0, estPomodoros: 1 }}], sessions: [] }});
        if (csv.indexOf("'=EVIL()") === -1) throw new Error("CSV formula escape missing");

        print("LOGIC_OK");
        """
        self.assertEqual(self._run_jsc(js), "LOGIC_OK")

    def test_app_boots_cleanly_in_mock_dom(self) -> None:
        web_dir = ROOT_DIR / "web"
        js = f"""
        function makeEl() {{
            var el = {{
                style: {{}},
                classList: {{ add: function(){{}}, remove: function(){{}}, toggle: function(){{}} }},
                className: "",
                value: "",
                checked: true,
                textContent: "",
                innerHTML: "",
                title: "",
                children: [],
                addEventListener: function(){{}},
                setAttribute: function(){{}},
                getAttribute: function(){{ return "focus"; }},
                appendChild: function(c){{ el.children.push(c); return c; }},
                querySelectorAll: function(){{ return []; }},
                closest: function(){{ return null; }},
                focus: function(){{}},
                click: function(){{}},
            }};
            return el;
        }}
        var window = {{
            location: {{ protocol: "file:" }},
            addEventListener: function(){{}},
        }};
        var localStorage = {{
            _d: {{}},
            getItem: function(k){{ return this._d[k] || null; }},
            setItem: function(k, v){{ this._d[k] = String(v); }},
        }};
        var document = {{
            title: "",
            getElementById: function(){{ return makeEl(); }},
            querySelectorAll: function(){{ return []; }},
            createElement: function(){{ return makeEl(); }},
        }};
        function setTimeout(){{ return 1; }}
        function clearTimeout(){{}}
        function setInterval(){{ return 1; }}
        function clearInterval(){{}}

        load({str(web_dir / "logic.js")!r});
        load({str(web_dir / "audio.js")!r});
        load({str(web_dir / "app.js")!r});
        print("APP_BOOT_OK");
        """
        self.assertEqual(self._run_jsc(js), "APP_BOOT_OK")


if __name__ == "__main__":
    unittest.main()
