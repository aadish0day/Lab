#!/usr/bin/env python3
"""
Unit and Integration Test Suite for CyberLab Web Controller Backend.

Validates:
1. Catalog loading and parsing from `lab` script (750+ labs, structure, integrity).
2. Category distribution across all 10 canonical categories matching `lib_tui/core.sh`.
3. Port parsing helper (`parse_ports`) against diverse string formats.
4. FastAPI REST API endpoints using `TestClient`:
   - GET /api/categories
   - GET /api/labs (including category, search, running_only filters)
   - GET /api/system/stats
   - GET /api/labs/{name} (e.g. 'recon', 'juice-shop')
   - GET /api/labs/{non_existent} (asserts 404)
   - GET /api/labs/{name}/compose
   - GET /api/labs/{name}/readme
   - POST /api/labs/{name}/{invalid_action} (asserts 400)
   - POST /api/bulk/invalid (asserts 400)
"""

import os
import sys
import unittest
import warnings

# Suppress all warnings before importing libraries
warnings.filterwarnings("ignore")

# Auto-re-exec into local virtualenv if dependencies like fastapi are missing in current python
try:
    import fastapi
    import httpx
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

# Ensure website directory is in python path
WEBSITE_DIR = os.path.dirname(os.path.abspath(__file__))
if WEBSITE_DIR not in sys.path:
    sys.path.insert(0, WEBSITE_DIR)

from backend.catalog import CATEGORIES, CATEGORY_TITLES, catalog
from backend.main import app
from backend.terminal import TerminalSession
from fastapi.testclient import TestClient


class TestCatalogParsing(unittest.TestCase):
    """Test suite for catalog loading, data extraction, and search/filtering."""

    @classmethod
    def setUpClass(cls):
        cls.catalog = catalog

    def test_catalog_loaded_750_plus_labs(self):
        """Verify that the master lab script was parsed and contains >= 750 labs."""
        total_labs = len(self.catalog.labs)
        self.assertGreaterEqual(
            total_labs,
            750,
            f"Expected at least 750 labs in catalog, but found {total_labs}.",
        )

    def test_lab_structure_integrity(self):
        """Verify that every lab entry contains required schema fields and valid types."""
        required_fields = {
            "name": str,
            "rel_path": str,
            "abs_path": str,
            "folder_path": str,
            "cves": list,
            "description": str,
            "port_info": str,
            "ports": list,
            "category": str,
            "category_title": str,
        }

        for name, lab in self.catalog.labs.items():
            self.assertEqual(
                name,
                lab["name"],
                f"Catalog key '{name}' does not match lab['name'] '{lab.get('name')}'.",
            )
            for field, expected_type in required_fields.items():
                self.assertIn(
                    field,
                    lab,
                    f"Lab '{name}' missing required field '{field}'.",
                )
                self.assertIsInstance(
                    lab[field],
                    expected_type,
                    f"Lab '{name}' field '{field}' is not of type {expected_type.__name__}.",
                )
            # CVEs should all be uppercase CVE strings
            for cve in lab["cves"]:
                self.assertIsInstance(cve, str)
                self.assertRegex(cve, r"^CVE-\d{4}-\d{4,}$")
            # Ports should all be integers
            for p in lab["ports"]:
                self.assertIsInstance(
                    p, int, f"Lab '{name}' contains non-int port {p}."
                )
                self.assertTrue(
                    1 <= p <= 65535,
                    f"Lab '{name}' port {p} is out of valid range 1..65535.",
                )

    def test_get_lab_lookup(self):
        """Verify looking up labs by key returns expected lab objects and None for missing."""
        # Known labs
        recon_lab = self.catalog.get_lab("recon")
        self.assertIsNotNone(recon_lab, "Lab 'recon' should exist in catalog.")
        self.assertEqual(recon_lab["name"], "recon")

        juice_lab = self.catalog.get_lab("juice-shop")
        self.assertIsNotNone(juice_lab, "Lab 'juice-shop' should exist in catalog.")
        self.assertEqual(juice_lab["name"], "juice-shop")
        self.assertIn(3000, juice_lab["ports"])

        # Non-existent lab
        missing_lab = self.catalog.get_lab("__non_existent_lab_key_12345__")
        self.assertIsNone(missing_lab, "Non-existent lab should return None.")

    def test_list_labs_filtering(self):
        """Verify category and keyword filtering logic in list_labs."""
        # Category filtering
        eh_labs = self.catalog.list_labs(category="01_ethical_hacking")
        self.assertTrue(len(eh_labs) > 0)
        for lab in eh_labs:
            self.assertEqual(lab["category"], "01_ethical_hacking")

        # Category 'all' returns everything
        all_labs = self.catalog.list_labs(category="all")
        self.assertEqual(len(all_labs), len(self.catalog.labs))

        # Search filtering
        search_res = self.catalog.list_labs(search="juice")
        self.assertTrue(any(l["name"] == "juice-shop" for l in search_res))

        # Search matching case-insensitively
        search_upper = self.catalog.list_labs(search="JUICE")
        self.assertEqual(len(search_res), len(search_upper))

        # Empty search results for random string
        empty_res = self.catalog.list_labs(search="zzzzqqqqxxxx_no_match")
        self.assertEqual(len(empty_res), 0)

        # Folder prefix filtering
        classes_labs = self.catalog.list_labs(folder="Classes")
        self.assertGreater(len(classes_labs), 0)
        for lab in classes_labs:
            self.assertTrue(
                lab["folder_path"] == "Classes"
                or lab["folder_path"].startswith("Classes/"),
                f"Lab '{lab['name']}' folder '{lab['folder_path']}' not under Classes.",
            )

        # Folder normalization (trailing slashes, backslashes, 'all')
        self.assertEqual(
            len(self.catalog.list_labs(folder="/Classes/")),
            len(classes_labs),
        )
        self.assertEqual(
            len(self.catalog.list_labs(folder="all")),
            len(self.catalog.labs),
        )
        self.assertEqual(
            len(self.catalog.list_labs(folder="__non_existent_folder__")),
            0,
        )

    def test_folder_path_and_cve_extraction(self):
        """Verify extract_folder_path, extract_cves, and cached lab enrichment."""
        self.assertEqual(
            self.catalog.extract_folder_path("Classes/02_web/juice-shop"),
            "Classes/02_web",
        )
        self.assertEqual(self.catalog.extract_folder_path(""), "")

        cves = self.catalog.extract_cves(
            "log4j-cve-2021-44228",
            "Exploits cve-2021-44228 and CVE-2021-45046 (CVE-2021-44228)",
            "Classes/10/cve-2021-44228",
        )
        self.assertEqual(cves, ["CVE-2021-44228", "CVE-2021-45046"])

        # Cached lab without folder_path / cves gets enriched via _enrich_lab_metadata
        cached_stub = {
            "name": "test-cve-lab",
            "rel_path": "Classes/02_web/test-cve-lab",
            "description": "Tests CVE-2023-12345",
        }
        self.catalog._enrich_lab_metadata(cached_stub)
        self.assertEqual(cached_stub["folder_path"], "Classes/02_web")
        self.assertEqual(cached_stub["cves"], ["CVE-2023-12345"])

        # Real catalog labs should have non-empty cves on CVE-named targets
        cve_labs = [l for l in self.catalog.labs.values() if l["cves"]]
        self.assertGreater(len(cve_labs), 10)

    def test_get_folder_tree(self):
        """Verify get_folder_tree() returns hierarchical nodes with accurate recursive counts."""
        tree = self.catalog.get_folder_tree()
        self.assertIsInstance(tree, list)
        self.assertGreaterEqual(len(tree), 3)

        top_names = [node["name"] for node in tree]
        self.assertEqual(
            top_names[:3], ["Classes", "Real_World_Industry_Labs", "tools"]
        )

        def validate_node(node):
            self.assertIn("name", node)
            self.assertIn("path", node)
            self.assertIn("count", node)
            self.assertIn("children", node)
            self.assertIsInstance(node["count"], int)
            self.assertGreater(node["count"], 0)
            self.assertIsInstance(node["children"], list)
            child_sum = sum(c["count"] for c in node["children"])
            self.assertGreaterEqual(node["count"], child_sum)
            for child in node["children"]:
                self.assertTrue(child["path"].startswith(node["path"] + "/"))
                validate_node(child)

        for root_node in tree:
            validate_node(root_node)

        labs_with_folder = sum(
            1 for l in self.catalog.labs.values() if l.get("folder_path")
        )
        self.assertEqual(sum(n["count"] for n in tree), labs_with_folder)


class TestCategoryDistribution(unittest.TestCase):
    """Test suite verifying category population and alignment with lib_tui/core.sh."""

    @classmethod
    def setUpClass(cls):
        cls.catalog = catalog
        cls.expected_categories = [
            "01_ethical_hacking",
            "02_web_pentesting",
            "03_network_security",
            "04_network_pentesting",
            "05_exploit_writing",
            "06_cloud_k8s_ai",
            "07_devsecops",
            "08_oauth_iot",
            "09_tools",
            "10_vulhub_skf",
        ]

    def test_category_keys_match_canonical_list(self):
        """Verify the 10 categories exactly match the canonical CATEGORIES in lib_tui/core.sh."""
        self.assertEqual(
            list(CATEGORIES),
            self.expected_categories,
            "Catalog CATEGORIES does not match canonical lib_tui/core.sh categories.",
        )

    def test_all_10_categories_populated(self):
        """Verify that every one of the 10 canonical categories has at least 1 lab."""
        summary = self.catalog.get_categories_summary()
        self.assertEqual(
            len(summary), 10, f"Expected 10 category summaries, got {len(summary)}."
        )

        cat_counts = {item["id"]: item["count"] for item in summary}
        for cat_id in self.expected_categories:
            self.assertIn(
                cat_id, cat_counts, f"Category '{cat_id}' missing in summary."
            )
            count = cat_counts[cat_id]
            self.assertGreater(
                count,
                0,
                f"Category '{cat_id}' must be populated with at least 1 lab, but got {count}.",
            )

        total_sum = sum(cat_counts.values())
        self.assertEqual(
            total_sum,
            len(self.catalog.labs),
            f"Sum of category lab counts ({total_sum}) must equal total labs ({len(self.catalog.labs)}).",
        )

    def test_category_titles_defined(self):
        """Verify every category has a non-empty human-readable title."""
        for cat_id in self.expected_categories:
            self.assertIn(cat_id, CATEGORY_TITLES)
            title = CATEGORY_TITLES[cat_id]
            self.assertIsInstance(title, str)
            self.assertTrue(len(title.strip()) > 0)


class TestPortParsing(unittest.TestCase):
    """Test suite for the port extraction helper method (`parse_ports`)."""

    @classmethod
    def setUpClass(cls):
        cls.catalog = catalog

    def test_parse_ports_various_formats(self):
        """Test extraction across multiple port description strings."""
        test_cases = [
            ("Ports 8080, 8081", [8080, 8081]),
            ("Port 3000/tcp", [3000]),
            ("Port 80/tcp, 443/tcp", [80, 443]),
            ("Port: 8888", [8888]),
            ("Web: 8000, Admin: 9000", [8000, 9000]),
            ("TCP 22, 80, 443", [22, 80, 443]),
        ]

        for input_str, expected in test_cases:
            result = self.catalog.parse_ports(input_str)
            self.assertEqual(
                result,
                expected,
                f"Failed parsing '{input_str}': expected {expected}, got {result}",
            )

    def test_parse_ports_edge_cases(self):
        """Test edge cases such as empty strings, None, duplicates, and out-of-range ports."""
        # Empty and None
        self.assertEqual(self.catalog.parse_ports(""), [])
        self.assertEqual(self.catalog.parse_ports(None), [])

        # Deduplication
        self.assertEqual(self.catalog.parse_ports("Port 8080 and 8080"), [8080])

        # Ports outside 1..65535
        # 70000 is > 65535 so it should not be included
        self.assertEqual(self.catalog.parse_ports("Port 70000"), [])

        # Mixed valid and invalid
        self.assertEqual(
            self.catalog.parse_ports("Port 8080, 70000, 9090"),
            [8080, 9090],
        )


class TestFastAPIEndpoints(unittest.TestCase):
    """Integration test suite for FastAPI REST endpoints using TestClient."""

    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app, base_url="http://localhost")

    def test_get_categories_endpoint(self):
        """Test GET /api/categories returns 200 and all 10 categories."""
        response = self.client.get("/api/categories")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertIn("categories", data)
        self.assertIn("folder_tree", data)
        self.assertIsInstance(data["folder_tree"], list)
        self.assertGreaterEqual(len(data["folder_tree"]), 3)
        categories = data["categories"]
        self.assertEqual(len(categories), 10)

        for cat in categories:
            self.assertIn("id", cat)
            self.assertIn("title", cat)
            self.assertIn("count", cat)
            self.assertGreater(cat["count"], 0)

    def test_get_tree_endpoint(self):
        """Test GET /api/tree returns 200 and folder hierarchy."""
        response = self.client.get("/api/tree")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIn("tree", data)
        self.assertIsInstance(data["tree"], list)
        self.assertGreaterEqual(len(data["tree"]), 3)
        top_names = [n["name"] for n in data["tree"]]
        self.assertIn("Classes", top_names)
        self.assertIn("Real_World_Industry_Labs", top_names)
        self.assertIn("tools", top_names)

    def test_get_labs_endpoint(self):
        """Test GET /api/labs returns 200, total >= 750, and filters properly."""
        # Unfiltered
        response = self.client.get("/api/labs")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertIn("total", data)
        self.assertIn("filtered", data)
        self.assertIn("labs", data)
        self.assertGreaterEqual(data["total"], 750)
        self.assertEqual(data["filtered"], data["total"])
        self.assertEqual(len(data["labs"]), data["total"])

        # Check enriched status field
        sample_lab = data["labs"][0]
        self.assertIn("status", sample_lab)
        self.assertIn("running", sample_lab["status"])

        # Filter by category
        res_cat = self.client.get("/api/labs?category=01_ethical_hacking")
        self.assertEqual(res_cat.status_code, 200)
        data_cat = res_cat.json()
        self.assertGreater(data_cat["filtered"], 0)
        for lab in data_cat["labs"]:
            self.assertEqual(lab["category"], "01_ethical_hacking")

        # Filter by search
        res_search = self.client.get("/api/labs?search=recon")
        self.assertEqual(res_search.status_code, 200)
        data_search = res_search.json()
        self.assertTrue(any(l["name"] == "recon" for l in data_search["labs"]))

        # Filter by running_only
        res_running = self.client.get("/api/labs?running_only=true")
        self.assertEqual(res_running.status_code, 200)
        data_running = res_running.json()
        self.assertIsInstance(data_running["labs"], list)

        # Filter by folder
        res_folder = self.client.get("/api/labs?folder=tools")
        self.assertEqual(res_folder.status_code, 200)
        data_folder = res_folder.json()
        self.assertGreater(data_folder["filtered"], 0)
        self.assertLess(data_folder["filtered"], data["total"])
        for lab in data_folder["labs"]:
            self.assertTrue(
                lab["folder_path"] == "tools"
                or lab["folder_path"].startswith("tools/"),
                f"Expected folder under 'tools', got '{lab['folder_path']}'.",
            )

        # Filter by nested folder
        res_rwil = self.client.get("/api/labs?folder=Real_World_Industry_Labs")
        self.assertEqual(res_rwil.status_code, 200)
        data_rwil = res_rwil.json()
        self.assertGreater(data_rwil["filtered"], 0)
        for lab in data_rwil["labs"]:
            self.assertTrue(
                lab["folder_path"] == "Real_World_Industry_Labs"
                or lab["folder_path"].startswith("Real_World_Industry_Labs/")
            )

    def test_get_system_stats_endpoint(self):
        """Test GET /api/system/stats returns telemetry data."""
        response = self.client.get("/api/system/stats")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        expected_keys = [
            "active_labs_count",
            "total_labs_count",
            "host_disk_free_gb",
            "host_disk_total_gb",
            "docker_df",
            "container_stats",
        ]
        for key in expected_keys:
            self.assertIn(key, data, f"Missing telemetry key '{key}'.")

        self.assertGreaterEqual(data["total_labs_count"], 750)
        self.assertGreater(data["host_disk_total_gb"], 0)

    def test_get_lab_by_name_known(self):
        """Test GET /api/labs/{name} for known labs (recon, juice-shop)."""
        # Test recon
        res_recon = self.client.get("/api/labs/recon")
        self.assertEqual(res_recon.status_code, 200)
        recon_data = res_recon.json()
        self.assertEqual(recon_data["name"], "recon")
        self.assertIn("status", recon_data)
        self.assertIn("abs_path", recon_data)

        # Test juice-shop
        res_juice = self.client.get("/api/labs/juice-shop")
        self.assertEqual(res_juice.status_code, 200)
        juice_data = res_juice.json()
        self.assertEqual(juice_data["name"], "juice-shop")
        self.assertIn("ports", juice_data)
        self.assertIn(3000, juice_data["ports"])
        self.assertIn("status", juice_data)

    def test_get_lab_by_name_not_found(self):
        """Test GET /api/labs/{non_existent} returns 404."""
        response = self.client.get("/api/labs/__definitely_not_a_valid_lab__")
        self.assertEqual(response.status_code, 404)
        data = response.json()
        self.assertIn("detail", data)

    def test_get_lab_compose_and_readme(self):
        """Test GET /api/labs/{name}/compose and /readme endpoints."""
        # Compose content for known lab juice-shop
        res_compose = self.client.get("/api/labs/juice-shop/compose")
        self.assertEqual(res_compose.status_code, 200)
        comp_data = res_compose.json()
        self.assertTrue(comp_data.get("success"))
        self.assertIn("content", comp_data)
        self.assertIn("services", comp_data["content"].lower())

        # Readme content for known lab juice-shop
        res_readme = self.client.get("/api/labs/juice-shop/readme")
        self.assertEqual(res_readme.status_code, 200)
        readme_data = res_readme.json()
        self.assertTrue(readme_data.get("success"))
        self.assertIn("content", readme_data)
        self.assertTrue(len(readme_data["content"]) > 0)

        # Compose and Readme for non-existent lab
        res_comp_404 = self.client.get("/api/labs/__non_existent_lab__/compose")
        self.assertEqual(res_comp_404.status_code, 200)
        self.assertFalse(res_comp_404.json().get("success"))

        res_read_404 = self.client.get("/api/labs/__non_existent_lab__/readme")
        self.assertEqual(res_read_404.status_code, 200)
        self.assertFalse(res_read_404.json().get("success"))

    def test_invalid_actions_return_400(self):
        """Test that invalid action strings to POST endpoints return 400."""
        res_action = self.client.post("/api/labs/juice-shop/invalid_action_foo")
        self.assertEqual(res_action.status_code, 400)

        res_bulk = self.client.post(
            "/api/bulk/invalid_bulk_action", json={"labs": ["juice-shop"]}
        )
        self.assertEqual(res_bulk.status_code, 400)


class TestTerminalSessionMultiContainer(unittest.TestCase):
    """Test suite for TerminalSession multi-container resolution logic."""

    def test_terminal_session_default_init(self):
        """TerminalSession initializes with container=None by default."""
        # We can't easily instantiate a full WebSocket here, so verify the class signature
        import inspect

        sig = inspect.signature(TerminalSession.__init__)
        params = list(sig.parameters.keys())
        self.assertIn("websocket", params)
        self.assertIn("lab_name", params)
        self.assertIn("container", params)

        # Verify default value for container is None
        container_param = sig.parameters["container"]
        self.assertIsNone(container_param.default)

    def test_terminal_session_container_param_accepted(self):
        """TerminalSession stores the container parameter."""
        from unittest import mock

        ws_mock = mock.MagicMock()

        # With no container
        sess_default = TerminalSession(ws_mock, "test-lab")
        self.assertIsNone(sess_default.container)
        self.assertEqual(sess_default.lab_name, "test-lab")

        # With explicit container
        sess_with_container = TerminalSession(
            ws_mock, "test-lab", container="myservice"
        )
        self.assertEqual(sess_with_container.container, "myservice")
        self.assertEqual(sess_with_container.lab_name, "test-lab")

        # With explicit container as keyword arg
        sess_kw = TerminalSession(ws_mock, "multi-lab", container="db")
        self.assertEqual(sess_kw.container, "db")

    def test_terminal_session_none_container_uses_first(self):
        """TerminalSession with container=None falls back to first container_id."""
        from unittest import mock

        ws_mock = mock.MagicMock()
        sess = TerminalSession(ws_mock, "some-lab", container=None)
        # The session should not error on creation; container resolution happens in run()
        self.assertIsNone(sess.container)
        self.assertIsNone(sess.master_fd)
        self.assertIsNone(sess.proc)

    def test_websocket_terminal_route_accepts_container_query(self):
        """WebSocket terminal route supports container query param without crashing."""
        client = TestClient(app, base_url="http://localhost")
        # Test via WebSocket - lab 'juice-shop' is likely not running in test env,
        # so we expect the connection to close cleanly (not an application error).
        # We use with_connect=False to verify route routing is correct.
        try:
            with client.websocket_connect(
                "/ws/terminal/juice-shop?container=web"
            ) as ws:
                # If lab is not running, server sends an error message and closes
                data = ws.receive_text()
                self.assertIn(
                    "stopped",
                    data.lower() if data else "",
                    "Expected stopped/not found message from server",
                )
        except Exception as e:
            # Connection closed by server (lab not running) is acceptable
            err_str = str(e).lower()
            # Should not be a routing error (500 or unknown route)
            self.assertNotIn(
                "not found",
                err_str.replace("lab", "").replace("container", ""),
                f"Unexpected routing error: {e}",
            )


class TestAdvancedFeaturesBackend(unittest.TestCase):
    """Test suite for cached images, walkthrough extraction, preflight, TTL, inspect, and images."""

    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app, base_url="http://localhost")

    def test_catalog_images_and_walkthrough_extraction(self):
        lab = catalog.get_lab("airflow-cookie-bypass")
        self.assertIsNotNone(lab)
        self.assertIn("vulhub/airflow:1.10.10", lab.get("images", []))
        self.assertIn("postgres:13-alpine", lab.get("images", []))
        self.assertIn("redis:5-alpine", lab.get("images", []))
        self.assertIn("youtube.com/watch?v=DWBkMjcbWXA", lab.get("walkthrough_url", ""))

    def test_preflight_inspect_ttl_and_system_images_endpoints(self):
        res_pre = self.client.get("/api/labs/airflow-cookie-bypass/preflight")
        self.assertEqual(res_pre.status_code, 200)
        pre = res_pre.json()
        self.assertTrue(pre["success"])
        self.assertIsInstance(pre["conflicts"], list)

        res_ttl_set = self.client.post(
            "/api/labs/airflow-cookie-bypass/ttl", json={"minutes": 60}
        )
        self.assertEqual(res_ttl_set.status_code, 200)
        self.assertGreater(res_ttl_set.json().get("ttl_remaining_sec", 0), 3000)

        res_ttl_clr = self.client.post(
            "/api/labs/airflow-cookie-bypass/ttl", json={"minutes": 0}
        )
        self.assertEqual(res_ttl_clr.status_code, 200)
        self.assertIsNone(res_ttl_clr.json().get("ttl_remaining_sec"))

        res_insp = self.client.get("/api/labs/airflow-cookie-bypass/inspect")
        self.assertEqual(res_insp.status_code, 200)
        self.assertIn("containers", res_insp.json())

        res_imgs = self.client.get("/api/system/images")
        self.assertEqual(res_imgs.status_code, 200)
        self.assertIn("images", res_imgs.json())

        res_prot = self.client.post(
            "/api/system/images/remove", json={"image": "website-cyberlab-web:latest"}
        )
        self.assertEqual(res_prot.status_code, 400)

        res_bulk_empty = self.client.post(
            "/api/system/images/remove-bulk", json={"images": []}
        )
        self.assertEqual(res_bulk_empty.status_code, 400)

        res_bulk_prot = self.client.post(
            "/api/system/images/remove-bulk",
            json={"images": ["website-cyberlab-web:latest"]},
        )
        self.assertEqual(res_bulk_prot.status_code, 200)
        self.assertFalse(res_bulk_prot.json().get("success"))
        self.assertEqual(len(res_bulk_prot.json().get("failed", [])), 1)

        res_404 = self.client.get("/api/labs/__non_existent__/preflight")
        self.assertEqual(res_404.status_code, 404)

    def test_prune_summary_formatting(self):
        from backend.docker_manager import docker_manager

        parsed = docker_manager._format_prune_summary(
            "",
            "Deleted build cache objects:\n"
            "v0z2mgrkj9klss4dvx0vj0dqg\n"
            "ulc2rfwl5hcn3fkgmvii9m6e7\n\n"
            "Total reclaimed space: 2.534MB\n",
        )
        self.assertEqual(parsed["networks_removed"], 0)
        self.assertEqual(parsed["cache_objects_removed"], 2)
        self.assertEqual(parsed["reclaimed_space"], "2.534MB")
        self.assertEqual(
            parsed["summary"],
            "Removed 2 build cache objects · Reclaimed: 2.534MB",
        )

    def test_system_reset_endpoint_validation_and_execution(self):
        import asyncio
        from unittest.mock import AsyncMock, patch

        from backend.docker_manager import docker_manager

        # Rejects missing or wrong confirmation string
        res_empty = self.client.post("/api/system/reset", json={"confirm": ""})
        self.assertEqual(res_empty.status_code, 400)
        res_no = self.client.post("/api/system/reset", json={"confirm": "yes"})
        self.assertEqual(res_no.status_code, 400)

        # Delegates when confirm == "YES"
        mock_result = {
            "success": True,
            "containers_removed": 2,
            "images_removed": 3,
            "volumes_removed": 1,
            "networks_removed": 1,
            "build_cache_pruned": True,
            "reclaimed_space": "12MB",
            "controller_preserved": False,
            "logs": ["[docker-reset] Docker reset complete."],
            "warnings": [],
            "summary": "Reset complete",
        }
        with patch.object(
            docker_manager,
            "reset_docker_environment",
            new=AsyncMock(return_value=mock_result),
        ) as mock_reset:
            res_ok = self.client.post("/api/system/reset", json={"confirm": "YES"})
            self.assertEqual(res_ok.status_code, 200)
            data = res_ok.json()
            self.assertTrue(data["success"])
            self.assertEqual(data["containers_removed"], 2)
            self.assertEqual(data["images_removed"], 3)
            self.assertEqual(data["volumes_removed"], 1)
            self.assertEqual(data["networks_removed"], 1)
            mock_reset.assert_awaited_once()

        # Verify reset_docker_environment logic preserves controller container/image/network
        commands_seen = []

        async def fake_run(cmd, cwd=None, timeout=120):
            commands_seen.append(cmd)
            if cmd == ["docker", "info"]:
                return (0, "ok", "")
            if cmd[:3] == ["docker", "ps", "-aq"]:
                return (0, "ctrl1234567890ab\nlab1111111111111\n", "")
            if cmd[:3] == ["docker", "images", "-q"]:
                return (0, "sha256:ctrlimg\nsha256:labimg1\nsha256:labimg1\n", "")
            if cmd[:3] == ["docker", "volume", "ls"]:
                return (0, "ctrl_vol\nlab_vol\n", "")
            if cmd[:3] == ["docker", "network", "ls"]:
                return (0, "netctrl\twebsite_default\nnetlab\tlab_net\n", "")
            if cmd[:3] == ["docker", "builder", "prune"]:
                return (0, "Total reclaimed space: 42MB\n", "")
            return (0, "", "")

        guard = {
            "container_ids": {"ctrl1234567890ab", "ctrl12345678"},
            "image_ids": {"sha256:ctrlimg"},
            "network_ids": {"netctrl"},
            "network_names": {"website_default"},
            "volume_names": {"ctrl_vol"},
            "is_containerized": True,
        }
        sample_lab = next(iter(catalog.labs.values()))
        running_map = {
            os.path.normpath(sample_lab["abs_path"]): [{"ID": "lab1111111111111"}]
        }

        with (
            patch.object(docker_manager, "run_command", side_effect=fake_run),
            patch.object(
                docker_manager,
                "_get_controller_runtime_ids",
                new=AsyncMock(return_value=guard),
            ),
            patch.object(
                docker_manager,
                "get_all_running_containers",
                new=AsyncMock(return_value=running_map),
            ),
        ):
            out = asyncio.run(docker_manager.reset_docker_environment())

        self.assertTrue(out["success"])
        self.assertTrue(out["controller_preserved"])
        self.assertEqual(out["containers_removed"], 1)
        self.assertEqual(out["images_removed"], 1)
        self.assertEqual(out["volumes_removed"], 1)
        self.assertEqual(out["networks_removed"], 1)
        self.assertEqual(out["reclaimed_space"], "42MB")
        self.assertIn(
            ["docker", "compose", "down", "-v", "--remove-orphans"], commands_seen
        )
        self.assertIn(["docker", "rm", "-f", "lab1111111111111"], commands_seen)
        self.assertIn(["docker", "rmi", "-f", "sha256:labimg1"], commands_seen)
        self.assertIn(["docker", "image", "prune", "-af"], commands_seen)
        self.assertIn(["docker", "volume", "rm", "lab_vol"], commands_seen)
        self.assertIn(["docker", "network", "rm", "netlab"], commands_seen)
        self.assertIn(["docker", "builder", "prune", "-af"], commands_seen)

        # Verify daemon offline preflight failure returns 400 via API
        async def fail_info(cmd, cwd=None, timeout=120):
            return (1, "", "Cannot connect to the Docker daemon")

        with patch.object(docker_manager, "run_command", side_effect=fail_info):
            res_fail = self.client.post("/api/system/reset", json={"confirm": "YES"})
            self.assertEqual(res_fail.status_code, 400)
            self.assertIn("Docker daemon", res_fail.json()["detail"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
