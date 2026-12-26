#!/usr/bin/env python3
"""
Unit and Integration Test Suite for CyberLab Extra Routes (`backend/extra_routes.py`).

Validates:
1. OAST Callback Catcher (`/api/oast/tokens`, `/api/oast/events`, `/oast/{token}...`, 200-event ring buffer, 8KB body cap).
2. HTTP Micro-Repeater (`POST /api/labs/{name}/http-probe` validation, SSRF prevention, live local probe, 64KB body cap).
3. PoC Reader (`GET /api/labs/{name}/poc`, traversal protection, 16KB cap).
4. Catalog & Feature Endpoints (`/api/paths`, `/api/tags`, `/api/catalog/reload`, `/api/catalog/custom-lab`,
   `/diff`, `/file-content`, `/topology`, `/diagnose`, `/verify-flag`, `/memory-limit`, `/guardrails`).
"""

import os
import sys
import tempfile
import threading
import unittest
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import AsyncMock, patch

warnings.filterwarnings("ignore")

# Auto-re-exec into local virtualenv if dependencies like fastapi are missing in current python
try:
    import fastapi  # noqa: F401
    import httpx  # noqa: F401
except ImportError:
    venv_py = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), ".venv", "bin", "python"
    )
    if os.path.isfile(venv_py) and sys.executable != venv_py:
        if sys.argv and "unittest" in sys.argv[0]:
            args = [venv_py, "-m", "unittest"] + sys.argv[1:]
        elif sys.argv and "pytest" in sys.argv[0]:
            args = [venv_py, "-m", "pytest"] + sys.argv[1:]
        else:
            args = [venv_py, os.path.abspath(__file__)] + sys.argv[1:]
        os.execv(venv_py, args)
    else:
        raise

WEBSITE_DIR = os.path.dirname(os.path.abspath(__file__))
if WEBSITE_DIR not in sys.path:
    sys.path.insert(0, WEBSITE_DIR)

from backend.catalog import catalog
from backend.docker_manager import docker_manager
from backend.main import app
from fastapi.testclient import TestClient


class _MockProbeHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/large":
            payload = b"A" * 70000
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        body = f"GET {self.path}".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.send_header("X-Probe-Test", "ok")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        req_body = self.rfile.read(length).decode("utf-8", errors="replace")
        resp = f"POST:{self.path}:{req_body}".encode()
        self.send_response(201)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(resp)))
        self.end_headers()
        self.wfile.write(resp)

    def log_message(self, format, *args):
        return


class TestOastCallbackCatcher(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app, base_url="http://localhost")

    def setUp(self):
        self.client.delete("/api/oast/events")

    def test_create_token_and_capture_methods(self):
        res = self.client.post("/api/oast/tokens", json={"label": "ssrf-check"})
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data["success"])
        token = data["token"]
        self.assertTrue(token)
        self.assertEqual(data["url_path"], f"/oast/{token}")
        self.assertTrue(data["bridge_ip"])

        # Test all supported HTTP methods on /oast/{token} and /oast/{token}/{subpath}
        for method in ("GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"):
            resp = self.client.request(
                method,
                f"/oast/{token}/exfil/step?x=1",
                headers={"X-Oast-Test": method},
                content=b"hello-oast" if method not in ("GET", "HEAD") else None,
            )
            self.assertEqual(resp.status_code, 200)
            if method != "HEAD":
                body = resp.json()
                self.assertEqual(body["status"], "captured")
                self.assertEqual(body["token"], token)
                self.assertTrue(body["id"])

        events_res = self.client.get(f"/api/oast/events?token={token}")
        self.assertEqual(events_res.status_code, 200)
        ev_data = events_res.json()
        self.assertTrue(ev_data["success"])
        self.assertIn(token, ev_data["tokens"])
        self.assertEqual(len(ev_data["events"]), 7)
        methods_seen = {e["method"] for e in ev_data["events"]}
        self.assertEqual(
            methods_seen, {"GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"}
        )

        # Filtering by unknown token returns 0 events
        other = self.client.get("/api/oast/events?token=nonexistent-token-xyz")
        self.assertEqual(other.status_code, 200)
        self.assertEqual(len(other.json()["events"]), 0)

    def test_body_cap_ring_buffer_and_clear(self):
        tok_res = self.client.post("/api/oast/tokens", json={"label": "cap-test"})
        token = tok_res.json()["token"]

        # Body capped at 8192 bytes
        oversized = b"B" * 10000
        self.client.post(f"/oast/{token}", content=oversized)
        ev = self.client.get(f"/api/oast/events?token={token}").json()["events"][0]
        self.assertEqual(len(ev["body"]), 8192)
        self.assertTrue(ev["body_truncated"])

        # Ring buffer caps at 200 events
        for i in range(205):
            self.client.get(f"/oast/{token}/n/{i}")
        all_events = self.client.get("/api/oast/events").json()["events"]
        self.assertEqual(len(all_events), 200)

        # DELETE clears events
        clr = self.client.delete("/api/oast/events")
        self.assertEqual(clr.status_code, 200)
        self.assertEqual(clr.json(), {"success": True})
        self.assertEqual(len(self.client.get("/api/oast/events").json()["events"]), 0)


class TestHttpMicroRepeater(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app, base_url="http://localhost")
        cls.known_lab = next(iter(catalog.labs.keys()))
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _MockProbeHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_probe_validation_errors(self):
        # Missing lab -> 404
        res = self.client.post(
            "/api/labs/__missing_lab_xyz__/http-probe",
            json={"port": 80, "method": "GET", "path": "/"},
        )
        self.assertEqual(res.status_code, 404)

        # Invalid ports -> 400
        for bad_port in (0, -1, 65536, 99999):
            res = self.client.post(
                f"/api/labs/{self.known_lab}/http-probe",
                json={"port": bad_port, "method": "GET", "path": "/"},
            )
            self.assertEqual(res.status_code, 400)

        # Unsupported method -> 400
        res = self.client.post(
            f"/api/labs/{self.known_lab}/http-probe",
            json={"port": self.port, "method": "TRACE", "path": "/"},
        )
        self.assertEqual(res.status_code, 400)

        # External URL / SSRF path injection -> 400
        for bad_path in (
            "http://example.com/",
            "https://169.254.169.254/latest/meta-data",
            "//evil.example/foo",
            "user@evil.com/path",
            "/ok\r\nInjected: 1",
        ):
            res = self.client.post(
                f"/api/labs/{self.known_lab}/http-probe",
                json={"port": self.port, "method": "GET", "path": bad_path},
            )
            self.assertEqual(
                res.status_code, 400, f"Expected 400 for path {bad_path!r}"
            )

    def test_probe_live_get_post_and_body_cap(self):
        with patch("os.path.exists", return_value=False):
            res_get = self.client.post(
                f"/api/labs/{self.known_lab}/http-probe",
                json={"port": self.port, "method": "GET", "path": "/hello?a=1"},
            )
            self.assertEqual(res_get.status_code, 200)
            g = res_get.json()
            self.assertTrue(g["success"])
            self.assertEqual(g["status_code"], 200)
            self.assertEqual(g["body"], "GET /hello?a=1")
            self.assertEqual(g["headers"].get("x-probe-test"), "ok")

            res_post = self.client.post(
                f"/api/labs/{self.known_lab}/http-probe",
                json={
                    "port": self.port,
                    "method": "POST",
                    "path": "submit",
                    "body": "id=42",
                },
            )
            self.assertEqual(res_post.status_code, 200)
            p = res_post.json()
            self.assertTrue(p["success"])
            self.assertEqual(p["status_code"], 201)
            self.assertEqual(p["body"], "POST:/submit:id=42")

            # Body capped at 64KB
            res_large = self.client.post(
                f"/api/labs/{self.known_lab}/http-probe",
                json={"port": self.port, "method": "GET", "path": "/large"},
            )
            self.assertEqual(res_large.status_code, 200)
            lg = res_large.json()
            self.assertTrue(lg["success"])
            self.assertEqual(len(lg["body"]), 65536)
            self.assertTrue(lg["truncated"])


class TestPocAndFeatureRoutes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app, base_url="http://localhost")
        cls.known_lab = next(iter(catalog.labs.keys()))

    def test_poc_reader_safety_and_cap(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            poc_path = os.path.join(tmpdir, "poc.py")
            with open(poc_path, "wb") as f:
                f.write(b"print('poc')\n" + b"X" * 20000)

            fake_lab = {
                "name": "fake-poc-lab",
                "abs_path": tmpdir,
                "poc_files": [
                    {"filename": "poc.py", "rel_path": "poc.py", "size_bytes": 20013},
                    {
                        "filename": "passwd",
                        "rel_path": "../../etc/passwd",
                        "size_bytes": 100,
                    },
                ],
            }
            with patch.object(catalog, "get_lab", return_value=fake_lab):
                res = self.client.get("/api/labs/fake-poc-lab/poc")
                self.assertEqual(res.status_code, 200)
                data = res.json()
                self.assertTrue(data["success"])
                self.assertEqual(len(data["files"]), 1)
                self.assertEqual(data["files"][0]["filename"], "poc.py")
                self.assertEqual(len(data["files"][0]["content"]), 16384)
                self.assertTrue(data["files"][0]["truncated"])

        # Missing lab -> 404
        self.assertEqual(self.client.get("/api/labs/__missing__/poc").status_code, 404)

    def test_paths_tags_reload_and_custom_lab(self):
        paths_res = self.client.get("/api/paths")
        self.assertEqual(paths_res.status_code, 200)
        self.assertTrue(paths_res.json()["success"])
        self.assertIsInstance(paths_res.json()["paths"], list)
        self.assertGreater(len(paths_res.json()["paths"]), 0)

        tags_res = self.client.get("/api/tags")
        self.assertEqual(tags_res.status_code, 200)
        self.assertTrue(tags_res.json()["success"])
        self.assertIsInstance(tags_res.json()["tags"], list)
        self.assertGreater(len(tags_res.json()["tags"]), 0)

        with patch.object(
            catalog, "reload", return_value={"total": len(catalog.labs)}
        ) as mock_reload:
            reload_res = self.client.post("/api/catalog/reload")
            self.assertEqual(reload_res.status_code, 200)
            self.assertTrue(reload_res.json()["success"])
            mock_reload.assert_called_once()

        with patch.object(
            catalog,
            "save_custom_lab",
            return_value={"success": False, "error": "Invalid slug"},
        ):
            bad_custom = self.client.post(
                "/api/catalog/custom-lab",
                json={
                    "slug": "../bad",
                    "compose_yaml": "services: {}",
                    "readme_md": "# Bad",
                    "description": "bad",
                },
            )
            self.assertEqual(bad_custom.status_code, 400)

        with patch.object(
            catalog,
            "save_custom_lab",
            return_value={"success": True, "lab": {"name": "my-custom-lab"}},
        ) as mock_save:
            ok_custom = self.client.post(
                "/api/catalog/custom-lab",
                json={
                    "slug": "my-custom-lab",
                    "compose_yaml": "services:\n  web:\n    image: nginx:alpine\n",
                    "readme_md": "# Custom",
                    "description": "Custom test lab",
                },
            )
            self.assertEqual(ok_custom.status_code, 200)
            self.assertTrue(ok_custom.json()["success"])
            mock_save.assert_called_once_with(
                "my-custom-lab",
                "services:\n  web:\n    image: nginx:alpine\n",
                "# Custom",
                description="Custom test lab",
            )

    def test_lab_forensics_guardrails_and_flag_routes(self):
        lab = self.known_lab

        # 404 checks for nonexistent lab
        for method, path, payload in (
            ("GET", "/api/labs/__nope__/diff", None),
            ("GET", "/api/labs/__nope__/file-content?path=/etc/hosts", None),
            ("GET", "/api/labs/__nope__/topology", None),
            ("GET", "/api/labs/__nope__/diagnose", None),
            ("GET", "/api/labs/__nope__/guardrails", None),
            ("POST", "/api/labs/__nope__/verify-flag", {"flag": "FLAG{x}"}),
            ("POST", "/api/labs/__nope__/memory-limit", {"mem_mb": 256}),
        ):
            r = self.client.request(method, path, json=payload)
            self.assertEqual(r.status_code, 404)

        with patch.object(
            docker_manager,
            "get_container_diff",
            new=AsyncMock(
                return_value={
                    "success": True,
                    "changes": [{"type": "A", "path": "/tmp/x"}],
                }
            ),
        ) as m_diff:
            r = self.client.get(f"/api/labs/{lab}/diff?container=web")
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r.json()["success"])
            m_diff.assert_awaited_once_with(lab, container="web")

        with patch.object(
            docker_manager,
            "read_container_file",
            new=AsyncMock(
                return_value={
                    "success": True,
                    "path": "/tmp/x",
                    "content": "ok",
                    "truncated": False,
                }
            ),
        ) as m_file:
            r = self.client.get(
                f"/api/labs/{lab}/file-content?path=/tmp/x&container=web"
            )
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["content"], "ok")
            m_file.assert_awaited_once_with(lab, "/tmp/x", container="web")

        with patch.object(
            docker_manager,
            "get_lab_topology",
            new=AsyncMock(
                return_value={
                    "success": True,
                    "lab": lab,
                    "running": False,
                    "ports": [],
                    "containers": [],
                    "networks": [],
                    "attached_tools": [],
                }
            ),
        ) as m_topo:
            r = self.client.get(f"/api/labs/{lab}/topology")
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r.json()["success"])
            m_topo.assert_awaited_once_with(lab)

        with patch.object(
            docker_manager,
            "diagnose_lab_failure",
            new=AsyncMock(
                return_value={"success": True, "lab": lab, "issues": [], "log_tail": ""}
            ),
        ) as m_diag:
            r = self.client.get(f"/api/labs/{lab}/diagnose")
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r.json()["success"])
            m_diag.assert_awaited_once_with(lab)

        with patch.object(
            docker_manager,
            "verify_lab_flag",
            new=AsyncMock(
                return_value={
                    "success": True,
                    "valid": True,
                    "message": "Flag verified!",
                }
            ),
        ) as m_flag:
            r = self.client.post(
                f"/api/labs/{lab}/verify-flag", json={"flag": "FLAG{test}"}
            )
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r.json()["valid"])
            m_flag.assert_awaited_once_with(lab, "FLAG{test}")

        with patch.object(
            docker_manager,
            "check_host_guardrails",
            new=AsyncMock(
                return_value={
                    "success": True,
                    "mem_free_mb": 4096,
                    "mem_total_mb": 8192,
                    "disk_free_gb": 20.0,
                    "warnings": [],
                    "ok": True,
                }
            ),
        ) as m_guard:
            r = self.client.get(f"/api/labs/{lab}/guardrails")
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r.json()["ok"])
            m_guard.assert_awaited_once_with(lab)

        # Memory limit validation (< 64 -> 400) and delegation
        bad_mem = self.client.post(f"/api/labs/{lab}/memory-limit", json={"mem_mb": 32})
        self.assertEqual(bad_mem.status_code, 400)

        with patch.object(
            docker_manager,
            "apply_memory_limit",
            new=AsyncMock(return_value={"success": True, "mem_mb": 512}),
        ) as m_mem:
            ok_mem = self.client.post(
                f"/api/labs/{lab}/memory-limit", json={"mem_mb": 512}
            )
            self.assertEqual(ok_mem.status_code, 200)
            self.assertTrue(ok_mem.json()["success"])
            m_mem.assert_awaited_once_with(lab, 512)


class TestLocalOriginGuard(unittest.TestCase):
    def test_guard(self):
        from starlette.websockets import WebSocketDisconnect

        ok = TestClient(app, base_url="http://localhost")
        self.assertNotEqual(ok.get("/api/labs").status_code, 403)
        self.assertNotEqual(
            TestClient(app, base_url="http://172.17.0.1:8800")
            .get("/api/labs")
            .status_code,
            403,
        )
        # DNS rebinding: attacker domain resolving to us
        self.assertEqual(
            TestClient(app, base_url="http://evil.example")
            .get("/api/labs")
            .status_code,
            403,
        )
        # cross-site fetch from a page the user visits
        self.assertEqual(
            ok.get("/api/labs", headers={"Origin": "https://evil.example"}).status_code,
            403,
        )
        self.assertNotEqual(
            ok.get("/api/labs", headers={"Origin": "http://localhost"}).status_code, 403
        )
        # cross-site WebSocket to the terminal
        with self.assertRaises(WebSocketDisconnect):
            with ok.websocket_connect(
                "/ws/terminal/x", headers={"Origin": "https://evil.example"}
            ):
                pass
        # OAST callbacks come from anywhere
        self.assertNotEqual(
            TestClient(app, base_url="http://evil.example")
            .get("/oast/abc", headers={"Origin": "https://x"})
            .status_code,
            403,
        )


class TestDiscovery(unittest.TestCase):
    def test_nested_compose_gets_unique_project(self):
        from unittest import mock

        from backend import catalog as c

        with tempfile.TemporaryDirectory() as root:
            for d in ("Classes/01_x/one/lab", "Classes/01_x/two/lab", "website"):
                os.makedirs(os.path.join(root, d))
                with open(os.path.join(root, d, "compose.yml"), "w") as f:
                    f.write("services: {}\n")
            with mock.patch.object(c, "REPO_ROOT", root):
                found = c.catalog._build_discovered_labs({})
        self.assertEqual(sorted(found), ["one-lab", "two-lab"])
        self.assertEqual(found["one-lab"]["project"], "one-lab")


class TestBuildkitLines(unittest.TestCase):
    def test_steps_and_output(self):
        from backend.main import buildkit_lines

        event = {
            "vertexes": [{"name": "a", "completed": "t"}, {"name": "b"}],
            "logs": [{"data": "aGkK"}],
        }
        self.assertEqual(buildkit_lines(event), ["a: done", "hi"])


class PreflightConfigTests(unittest.TestCase):
    """Preflight reports compose problems (missing .env / FLAG) before Start."""

    def setUp(self):
        self.client = TestClient(app, base_url="http://localhost")

    def _preflight(self, code, stderr):
        with patch.object(
            docker_manager, "run_command", AsyncMock(return_value=(code, "", stderr))
        ):
            return self.client.get("/api/labs/juice-shop/preflight").json()

    def test_config_error_is_reported(self):
        res = self._preflight(
            1, "warning: x\nrequired variable FLAG is missing a value: set FLAG\n"
        )
        self.assertTrue(res["success"])
        self.assertIn("FLAG", res["config_error"])

    def test_valid_config_has_no_error(self):
        self.assertEqual(self._preflight(0, "")["config_error"], "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
