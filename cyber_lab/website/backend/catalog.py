#!/usr/bin/env python3
"""
CyberLab Catalog Engine
Parses the master lab catalog from the `lab` script and caches it as JSON.
Provides structured categories, search, filtering, and port extraction.
"""

import json
import logging
import os
import posixpath
import re
import subprocess
import shutil
from typing import Any

logger = logging.getLogger("cyberlab.catalog")

def _resolve_repo_root() -> str:
    env_root = os.environ.get("CYBERLAB_ROOT")
    default_root = os.path.dirname(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    )
    root = os.path.normpath(env_root or default_root)

    # Inside Docker (Docker-out-of-Docker), align REPO_ROOT with host mount source path
    # so relative bind mounts and compose working_dir labels match ./lab and ./lab-tui.
    if os.path.exists("/.dockerenv") and os.path.exists("/var/run/docker.sock"):
        try:
            import socket
            import subprocess

            cid = socket.gethostname()
            proc = subprocess.run(
                ["docker", "inspect", cid, "--format", "{{json .Mounts}}"],
                capture_output=True,
                text=True,
                timeout=5,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                mounts = json.loads(proc.stdout.strip())
                for m in mounts:
                    if m.get("Destination") == root and m.get("Source"):
                        host_src = os.path.normpath(m["Source"])
                        if host_src != root:
                            if not os.path.exists(host_src):
                                os.makedirs(os.path.dirname(host_src), exist_ok=True)
                                os.symlink(root, host_src)
                            return host_src
        except Exception as e:
            logger.debug("Docker host path auto-detection skipped: %s", e)

    return root


REPO_ROOT = _resolve_repo_root()

LAB_SCRIPT = os.path.join(REPO_ROOT, "lab")
CACHE_FILE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "catalog_cache.json"
)

CATEGORIES = [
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

CATEGORY_TITLES = {
    "01_ethical_hacking": "Ethical Hacking & Scanning",
    "02_web_pentesting": "Web Pentesting & OWASP",
    "03_network_security": "Network Security",
    "04_network_pentesting": "Network Pentesting & Middleware",
    "05_exploit_writing": "Exploit Writing & Binary",
    "06_cloud_k8s_ai": "Cloud, Kubernetes & LLM/AI Security",
    "07_devsecops": "DevSecOps & CI/CD Pipeline",
    "08_oauth_iot": "OAuth, API Gateway & IoT/SCADA",
    "09_tools": "Dedicated Security Tooling Suite",
    "10_vulhub_skf": "Vulhub & OWASP-SKF Practice Targets",
}

CUSTOM_LABS_DIR = os.path.join(REPO_ROOT, "Custom_Labs")
_CUSTOM_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,50}$")

_TAG_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("SQLi", re.compile(r"\bsqli\b|sql[\s_-]*injection|mysql.*inj|postgres.*inj|mongodb.*inj|nosql.*inj|union\s+select", re.I)),
    ("XSS", re.compile(r"\bxss\b|cross[\s_-]*site[\s_-]*script", re.I)),
    ("RCE", re.compile(r"\brce\b|remote[\s_-]*code[\s_-]*exec|command[\s_-]*exec|command[\s_-]*inj|os[\s_-]*command|code[\s_-]*exec|shellshock", re.I)),
    ("SSRF", re.compile(r"\bssrf\b|server[\s_-]*side[\s_-]*request[\s_-]*forgery", re.I)),
    ("XXE", re.compile(r"\bxxe\b|xml[\s_-]*external[\s_-]*entity", re.I)),
    ("SSTI", re.compile(r"\bssti\b|server[\s_-]*side[\s_-]*template|template[\s_-]*injection", re.I)),
    ("Deserialization", re.compile(r"deserializ|unpickle|pickle|ysoserial|fastjson|xstream|gadget[\s_-]*chain|object[\s_-]*injection", re.I)),
    ("Auth Bypass", re.compile(r"auth[\s_-]*bypass|authentication[\s_-]*bypass|broken[\s_-]*auth|improper[\s_-]*auth|access[\s_-]*control|\bjwt\b|bypass.*auth", re.I)),
    ("Container Escape", re.compile(r"container[\s_-]*escape|docker[\s_-]*escape|breakout|cgroup|privileged[\s_-]*container|docker\.sock", re.I)),
    ("OAuth/OIDC", re.compile(r"\boauth\b|\boidc\b|openid|\bsaml\b|\bsso\b|08_oauth_iot|oauth_oidc", re.I)),
    ("CI/CD", re.compile(r"ci/cd|ci_cd|ci-cd|jenkins|gitlab|github[\s_-]*actions|pipeline|devsecops|07_devsecops|supply[\s_-]*chain|artifactory|nexus", re.I)),
    ("Kubernetes", re.compile(r"kubernetes|\bk8s\b|helm|kubelet|etcd|kubectl|pod[\s_-]*escape", re.I)),
    ("Cloud", re.compile(r"\bcloud\b|\baws\b|\bgcp\b|\bazure\b|\bs3\b|\biam\b|\bec2\b|lambda|terraform|cloud_k8s_ai|localstack|minio", re.I)),
    ("Web3", re.compile(r"web3|smart[\s_-]*contract|solidity|ethereum|blockchain|defi|erc20|reentrancy", re.I)),
    ("IoT", re.compile(r"\biot\b|firmware|scada|modbus|mqtt|zigbee|hardware[\s_-]*hack|coap", re.I)),
    ("Privilege Escalation", re.compile(r"privilege[\s_-]*escalat|\bprivesc\b|\bsudo\b|\bsuid\b|capabilities|\blpe\b", re.I)),
    ("Binary/Exploit", re.compile(r"05_exploit_writing|buffer[\s_-]*overflow|heap[\s_-]*overflow|stack[\s_-]*overflow|\brop\b|format[\s_-]*string|use[\s_-]*after[\s_-]*free|binary[\s_-]*exploit|\bpwn\b|shellcode", re.I)),
]

LEARNING_PATHS: list[dict[str, Any]] = [
    {
        "id": "owasp-core",
        "title": "OWASP Core Web AppSec",
        "description": "Foundational web vulnerabilities: SQLi, XSS, SSRF, XXE, SSTI, and authentication bypasses.",
        "difficulty": "Beginner",
        "categories": ["02_web_pentesting", "01_ethical_hacking"],
        "tags": ["SQLi", "XSS", "SSRF", "XXE", "SSTI", "Auth Bypass"],
        "priority_labs": ["dvwa", "juice-shop", "bwapp", "mutillidae", "webgoat", "recon"],
    },
    {
        "id": "middleware-cves",
        "title": "Enterprise Middleware & RCE CVEs",
        "description": "Real-world remote code execution and deserialization CVEs across Tomcat, Jenkins, Log4j, Struts, and CMS stacks.",
        "difficulty": "Intermediate",
        "categories": ["04_network_pentesting", "10_vulhub_skf"],
        "tags": ["RCE", "Deserialization", "SSRF"],
        "priority_labs": [],
    },
    {
        "id": "devsecops-escape",
        "title": "DevSecOps, CI/CD & Container Escapes",
        "description": "Supply-chain poisoning, CI/CD runner abuse, Docker socket breakouts, and Kubernetes privilege escalation.",
        "difficulty": "Advanced",
        "categories": ["07_devsecops", "06_cloud_k8s_ai"],
        "tags": ["CI/CD", "Container Escape", "Kubernetes", "Privilege Escalation"],
        "priority_labs": [],
    },
    {
        "id": "cloud-security",
        "title": "Cloud, IAM & Modern Identity",
        "description": "AWS/GCP misconfigurations, IAM lateral movement, OAuth/OIDC flaws, and AI/LLM security labs.",
        "difficulty": "Advanced",
        "categories": ["06_cloud_k8s_ai", "08_oauth_iot"],
        "tags": ["Cloud", "OAuth/OIDC", "Kubernetes"],
        "priority_labs": [],
    },
    {
        "id": "advanced-web",
        "title": "Advanced Exploitation & Binary/Web3",
        "description": "Chained deserialization, SSTI, binary exploitation, privilege escalation, and smart contract vulnerabilities.",
        "difficulty": "Advanced",
        "categories": ["05_exploit_writing", "02_web_pentesting", "08_oauth_iot"],
        "tags": ["Binary/Exploit", "Deserialization", "SSTI", "Web3", "Privilege Escalation"],
        "priority_labs": [],
    },
]


def extract_tags_and_difficulty(
    rel_path: str, name: str, description: str, readme_text: str = ""
) -> tuple[list[str], str]:
    """Detect security domain tags and assign difficulty ('Beginner', 'Intermediate', 'Advanced')."""
    combined = f"{rel_path or ''} {name or ''} {description or ''} {(readme_text or '')[:4096]}"
    tags: list[str] = [tag for tag, pat in _TAG_PATTERNS if pat.search(combined)]

    low = combined.lower()
    advanced_tags = {
        "Container Escape",
        "Kubernetes",
        "Binary/Exploit",
        "Deserialization",
        "Web3",
        "IoT",
        "Privilege Escalation",
    }
    if (
        any(t in advanced_tags for t in tags)
        or any(
            k in (rel_path or "").lower()
            for k in (
                "05_exploit_writing",
                "06_cloud_k8s_ai",
                "07_devsecops",
                "08_oauth_iot",
                "real_world_industry_labs",
            )
        )
        or re.search(r"\b(advanced|expert|kernel|race[\s_-]*condition|smuggling|gadget|heap)\b", low)
    ):
        difficulty = "Advanced"
    elif (
        any(
            k in (rel_path or "").lower()
            for k in ("01_cyber_security_ethical_hacking", "tools/")
        )
        or any(
            k in (name or "").lower()
            for k in ("dvwa", "juice-shop", "bwapp", "mutillidae", "webgoat", "recon")
        )
        or re.search(r"\b(beginner|intro|introduction|basic|fundamentals|getting[\s_-]*started)\b", low)
    ):
        difficulty = "Beginner"
    else:
        difficulty = "Intermediate"

    return tags, difficulty


def extract_poc_files(abs_path: str) -> list[dict[str, Any]]:
    """Find up to 10 existing script/PoC files inside abs_path."""
    if not abs_path or not os.path.isdir(abs_path):
        return []

    matches: list[tuple[int, str, dict[str, Any]]] = []
    skip_dirs = {".git", "__pycache__", "node_modules", ".venv", "venv"}
    compose_text = ""
    for cname in ("docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"):
        try:
            with open(os.path.join(abs_path, cname), encoding="utf-8", errors="replace") as f:
                compose_text = f.read()
            break
        except OSError:
            continue

    try:
        base_depth = abs_path.rstrip(os.sep).count(os.sep)
        for root, dirs, files in os.walk(abs_path):
            dirs[:] = sorted(d for d in dirs if d not in skip_dirs and not d.startswith("."))
            depth = root.rstrip(os.sep).count(os.sep) - base_depth
            if depth > 2:
                dirs[:] = []
                continue

            for fname in sorted(files):
                low = fname.lower()
                if low.startswith("docker-compose") or low in ("compose.yml", "compose.yaml"):
                    continue
                is_poc = (
                    low.endswith(".py")
                    or low.endswith(".sh")
                    or low.startswith("poc")
                    or low.startswith("exploit")
                    or low.startswith("verify")
                )
                if not is_poc:
                    continue
                # A script the compose file runs or mounts is the lab's own service, not a PoC.
                named_poc = low.startswith(("poc", "exploit", "verify"))
                if not named_poc and fname in compose_text:
                    continue
                full_p = os.path.join(root, fname)
                if not os.path.isfile(full_p):
                    continue
                try:
                    size_bytes = os.path.getsize(full_p)
                except OSError:
                    size_bytes = 0
                rel_p = os.path.relpath(full_p, abs_path).replace("\\", "/")
                priority = 0 if low.startswith(("poc", "exploit", "verify")) else 1
                matches.append(
                    (
                        priority * 10 + depth,
                        rel_p.lower(),
                        {"filename": fname, "rel_path": rel_p, "size_bytes": size_bytes},
                    )
                )
    except Exception:
        return []

    matches.sort(key=lambda item: (item[0], item[1]))
    return [item[2] for item in matches[:10]]


class Catalog:
    def __init__(
        self, lab_script_path: str = LAB_SCRIPT, cache_file_path: str = CACHE_FILE
    ):
        self.lab_script_path = lab_script_path
        self.cache_file_path = cache_file_path
        self.labs: dict[str, dict[str, Any]] = {}
        self.categories = CATEGORIES
        self.category_titles = CATEGORY_TITLES
        self.load()

    def parse_ports(self, port_str: str) -> list[int]:
        """Extract numeric port list from string like 'Ports 8080, 8081' or 'Port 3000/tcp'."""
        if not port_str:
            return []
        matches = re.findall(r"\b(\d{2,5})\b", port_str)
        ports = []
        for m in matches:
            try:
                p = int(m)
                if 1 <= p <= 65535 and p not in ports:
                    ports.append(p)
            except ValueError:
                pass
        return ports

    @staticmethod
    def extract_folder_path(rel_path: str) -> str:
        """Extract normalized parent folder path from a lab's rel_path."""
        if not rel_path:
            return ""
        clean = rel_path.replace("\\", "/").strip().strip("/")
        parent = posixpath.dirname(clean)
        return parent

    @staticmethod
    def extract_cves(name: str, description: str, rel_path: str) -> list[str]:
        """Extract uppercase deduplicated CVE-YYYY-NNNN+ tags from lab metadata."""
        text = f"{name or ''} {description or ''} {rel_path or ''}"
        matches = re.findall(r"CVE-\d{4}-\d{4,}", text, re.IGNORECASE)
        return list(dict.fromkeys(m.upper() for m in matches))

    @staticmethod
    def extract_compose_images(abs_path: str) -> list[str]:
        """Extract unique normalized image refs declared in the lab's compose file."""
        if not abs_path or not os.path.isdir(abs_path):
            return []
        compose_path = None
        for fname in ("docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"):
            p = os.path.join(abs_path, fname)
            if os.path.isfile(p):
                compose_path = p
                break
        if not compose_path:
            return []
        images: list[str] = []
        try:
            with open(compose_path, "r", encoding="utf-8", errors="replace") as f:
                for line in f:
                    stripped = line.strip()
                    if stripped.startswith("#"):
                        continue
                    m = re.match(r'^image\s*:\s*["\']?([^\s"\'#]+)["\']?', stripped)
                    if m:
                        img = m.group(1).strip()
                        if img and "$" not in img:
                            # Normalize missing tag only when not a digest
                            if "@" not in img and ":" not in img.rsplit("/", 1)[-1]:
                                img = f"{img}:latest"
                            if img not in images:
                                images.append(img)
        except Exception:
            pass
        return images

    @staticmethod
    def extract_walkthrough(abs_path: str) -> tuple[str, str]:
        """Extract verified walkthrough YouTube URL & title from lab README.md if present."""
        if not abs_path or not os.path.isdir(abs_path):
            return "", ""
        readme_path = os.path.join(abs_path, "README.md")
        if not os.path.isfile(readme_path):
            return "", ""
        try:
            with open(readme_path, "r", encoding="utf-8", errors="replace") as f:
                content = f.read()
        except Exception:
            return "", ""

        # Prefer markdown link under Video Walkthrough section if present
        md_match = re.search(
            r"\[([^\]]+)\]\((https?://(?:www\.)?(?:youtube\.com/watch\?v=[^\s)]+|youtu\.be/[^\s)]+))\)",
            content,
            re.IGNORECASE,
        )
        if md_match:
            return md_match.group(2).strip(), md_match.group(1).strip()

        bare_match = re.search(
            r"(https?://(?:www\.)?(?:youtube\.com/watch\?v=[^\s<>)\"']+|youtu\.be/[^\s<>)\"']+))",
            content,
            re.IGNORECASE,
        )
        if bare_match:
            return bare_match.group(1).strip(), "Video Walkthrough"
        return "", ""

    @staticmethod
    def _read_readme_snippet(abs_path: str, max_bytes: int = 4096) -> str:
        if not abs_path or not os.path.isdir(abs_path):
            return ""
        readme_path = os.path.join(abs_path, "README.md")
        if not os.path.isfile(readme_path):
            return ""
        try:
            with open(readme_path, "r", encoding="utf-8", errors="replace") as f:
                return f.read(max_bytes)
        except Exception:
            return ""

    @staticmethod
    def extract_tags_and_difficulty(
        rel_path: str, name: str, description: str, readme_text: str = ""
    ) -> tuple[list[str], str]:
        """Detect security domain tags and assign difficulty ('Beginner', 'Intermediate', 'Advanced')."""
        return extract_tags_and_difficulty(rel_path, name, description, readme_text)

    @staticmethod
    def extract_poc_files(abs_path: str) -> list[dict[str, Any]]:
        """Find up to 10 existing script/PoC files inside abs_path."""
        return extract_poc_files(abs_path)

    @staticmethod
    def _extract_compose_ports(compose_path: str) -> tuple[list[int], str]:
        """Extract host ports declared in a docker-compose.yml file."""
        ports: list[int] = []
        try:
            with open(compose_path, "r", encoding="utf-8", errors="replace") as f:
                in_ports = False
                for line in f:
                    stripped = line.strip()
                    if not stripped or stripped.startswith("#"):
                        continue
                    if re.match(r"^ports\s*:", stripped):
                        in_ports = True
                        continue
                    if in_ports:
                        if stripped.startswith("-"):
                            m = re.search(r"(\d{2,5})\s*:\s*\d{2,5}", stripped)
                            if not m:
                                m = re.search(r"\b(\d{2,5})\b", stripped)
                            if m:
                                p = int(m.group(1))
                                if 1 <= p <= 65535 and p not in ports:
                                    ports.append(p)
                        elif re.match(r"^[a-zA-Z0-9_-]+\s*:", stripped):
                            in_ports = False
        except Exception:
            pass
        port_info = ", ".join(f"Port {p}" for p in ports) if ports else ""
        return ports, port_info

    def _enrich_lab_metadata(self, lab: dict[str, Any]) -> None:
        """Ensure derived fields (abs_path, folder_path, cves, images, walkthrough, tags, difficulty, poc_files) are populated."""
        rel_path = lab.get("rel_path", "")
        lab["abs_path"] = os.path.normpath(os.path.join(REPO_ROOT, rel_path))
        if not lab.get("folder_path"):
            lab["folder_path"] = self.extract_folder_path(rel_path)
        if "cves" not in lab or not isinstance(lab["cves"], list):
            lab["cves"] = self.extract_cves(
                lab.get("name", ""), lab.get("description", ""), rel_path
            )
        if "images" not in lab or not isinstance(lab["images"], list):
            lab["images"] = self.extract_compose_images(lab["abs_path"])
        if "walkthrough_url" not in lab:
            url, title = self.extract_walkthrough(lab["abs_path"])
            lab["walkthrough_url"] = url
            lab["walkthrough_title"] = title
        elif "walkthrough_title" not in lab:
            lab["walkthrough_title"] = "Video Walkthrough" if lab["walkthrough_url"] else ""
        if (
            "tags" not in lab
            or not isinstance(lab["tags"], list)
            or "difficulty" not in lab
            or lab["difficulty"] not in ("Beginner", "Intermediate", "Advanced")
        ):
            readme_snippet = self._read_readme_snippet(lab["abs_path"])
            tags, difficulty = self.extract_tags_and_difficulty(
                rel_path, lab.get("name", ""), lab.get("description", ""), readme_snippet
            )
            if "tags" not in lab or not isinstance(lab["tags"], list):
                lab["tags"] = tags
            if "difficulty" not in lab or lab["difficulty"] not in ("Beginner", "Intermediate", "Advanced"):
                lab["difficulty"] = difficulty
        if "poc_files" not in lab or not isinstance(lab["poc_files"], list):
            lab["poc_files"] = self.extract_poc_files(lab["abs_path"])

    def _build_custom_labs(self, existing_labs: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
        """Scan REPO_ROOT/Custom_Labs for user-created labs containing docker-compose.yml."""
        custom_root = os.path.join(REPO_ROOT, "Custom_Labs")
        custom_labs: dict[str, dict[str, Any]] = {}
        if not os.path.isdir(custom_root):
            return custom_labs

        for entry in sorted(os.listdir(custom_root)):
            sub_dir = os.path.join(custom_root, entry)
            compose_path = os.path.join(sub_dir, "docker-compose.yml")
            if not os.path.isdir(sub_dir) or not os.path.isfile(compose_path):
                continue
            if entry in existing_labs and not existing_labs[entry].get("custom"):
                continue

            rel_path = f"Custom_Labs/{entry}"
            abs_path = os.path.normpath(sub_dir)
            desc = ""
            desc_file = os.path.join(sub_dir, ".description")
            if os.path.isfile(desc_file):
                try:
                    with open(desc_file, "r", encoding="utf-8", errors="replace") as f:
                        desc = f.read().strip()
                except Exception:
                    desc = ""
            readme_snippet = self._read_readme_snippet(abs_path)
            if not desc and readme_snippet:
                for ln in readme_snippet.splitlines():
                    s = ln.strip().lstrip("#").strip()
                    if s and s.lower() != entry.lower():
                        desc = s[:200]
                        break
            if not desc:
                desc = f"Custom lab: {entry}"

            ports, port_info = self._extract_compose_ports(compose_path)
            cves = self.extract_cves(entry, desc, rel_path)
            images = self.extract_compose_images(abs_path)
            walkthrough_url, walkthrough_title = self.extract_walkthrough(abs_path)
            tags, difficulty = self.extract_tags_and_difficulty(
                rel_path, entry, desc, readme_snippet
            )
            poc_files = self.extract_poc_files(abs_path)
            cat = "02_web_pentesting"

            custom_labs[entry] = {
                "name": entry,
                "rel_path": rel_path,
                "abs_path": abs_path,
                "folder_path": self.extract_folder_path(rel_path),
                "cves": cves,
                "images": images,
                "walkthrough_url": walkthrough_url,
                "walkthrough_title": walkthrough_title,
                "tags": tags,
                "difficulty": difficulty,
                "poc_files": poc_files,
                "description": desc,
                "port_info": port_info,
                "ports": ports,
                "category": cat,
                "category_title": CATEGORY_TITLES.get(cat, cat),
                "custom": True,
            }
        return custom_labs

    def load(self, force: bool = False):
        """Load catalog from cache if available and up-to-date, otherwise reparse `lab`."""
        if not force and os.path.exists(self.cache_file_path):
            try:
                if os.path.exists(self.lab_script_path):
                    script_mtime = os.path.getmtime(self.lab_script_path)
                    cache_mtime = os.path.getmtime(self.cache_file_path)
                    if cache_mtime >= script_mtime:
                        with open(self.cache_file_path, "r", encoding="utf-8") as f:
                            data = json.load(f)
                            if data.get("labs"):
                                loaded_labs = {
                                    k: v
                                    for k, v in data["labs"].items()
                                    if not v.get("custom")
                                }
                                for lab in loaded_labs.values():
                                    self._enrich_lab_metadata(lab)
                                loaded_labs.update(self._build_custom_labs(loaded_labs))
                                self.labs = loaded_labs
                                logger.info(
                                    "Loaded %d labs from cache.", len(self.labs)
                                )
                                return
            except Exception as e:
                logger.warning("Failed to load catalog cache: %s. Rebuilding...", e)

        self.rebuild_catalog()

    def rebuild_catalog(self):
        """Parse `lab` master script and build internal database."""
        if not os.path.exists(self.lab_script_path):
            logger.error("Lab script not found at %s", self.lab_script_path)
            return

        labs = {}
        current_sec = ""

        with open(self.lab_script_path, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                line_str = line.strip()
                # Section header tracking
                if "# Classes - 01 Ethical Hacking" in line_str:
                    current_sec = "01_ethical_hacking"
                elif "# Classes - 02 Web Pentesting" in line_str:
                    current_sec = "02_web_pentesting"
                elif "# Classes - 03 Network Security" in line_str:
                    current_sec = "03_network_security"
                elif "# Classes - 04 Network Pentesting" in line_str:
                    current_sec = "04_network_pentesting"
                elif "# Classes - 05 Exploit Writing" in line_str:
                    current_sec = "05_exploit_writing"
                elif "# Real World Industry Labs" in line_str:
                    current_sec = "rwil"
                elif "# Tools -" in line_str or "# Dedicated Tooling Suite" in line_str:
                    current_sec = "09_tools"
                elif any(
                    b in line_str
                    for b in ["# Batch Vulhub", "# Batch 13", "# Batch 14"]
                ):
                    current_sec = "10_vulhub_skf"

                m = re.match(r'LABS\["([^"]+)"\]="([^"]+)"', line_str)
                if m:
                    key = m.group(1)
                    val = m.group(2)
                    parts = val.split("|")
                    rel_path = parts[0].strip()
                    desc = parts[1].strip() if len(parts) > 1 else ""
                    port_info = parts[2].strip() if len(parts) > 2 else ""

                    # Category determination
                    item_cat = current_sec
                    if item_cat == "rwil":
                        if any(
                            x in rel_path
                            for x in [
                                "01_llm_ai_security",
                                "02_cloud_k8s_container_escape",
                                "06_aws_cloud_security",
                                "08_gcp_cloud_security",
                            ]
                        ):
                            item_cat = "06_cloud_k8s_ai"
                        elif "03_devsecops_ci_cd_poisoning" in rel_path:
                            item_cat = "07_devsecops"
                        elif any(
                            x in rel_path
                            for x in [
                                "05_api_gateway_oauth_oidc",
                                "07_web3_smart_contracts",
                                "10_iot_firmware_hardware_hacking",
                            ]
                        ):
                            item_cat = "08_oauth_iot"
                        else:
                            item_cat = "06_cloud_k8s_ai"
                    elif not item_cat:
                        if "01_cyber_security_ethical_hacking" in rel_path:
                            item_cat = "01_ethical_hacking"
                        elif "02_web_penetration_tester" in rel_path:
                            item_cat = (
                                "10_vulhub_skf"
                                if any(x in rel_path for x in ["vulhub", "skf"])
                                else "02_web_pentesting"
                            )
                        elif "03_network_security" in rel_path:
                            item_cat = "03_network_security"
                        elif "04_network_penetration_tester" in rel_path:
                            item_cat = (
                                "10_vulhub_skf"
                                if any(x in rel_path for x in ["vulhub", "skf"])
                                else "04_network_pentesting"
                            )
                        elif "05_exploit_writing" in rel_path:
                            item_cat = "05_exploit_writing"
                        elif rel_path.startswith("tools/"):
                            item_cat = "09_tools"
                        else:
                            item_cat = "10_vulhub_skf"

                    abs_path = os.path.normpath(os.path.join(REPO_ROOT, rel_path))
                    ports = self.parse_ports(port_info)
                    folder_path = self.extract_folder_path(rel_path)
                    if not os.path.isdir(abs_path):
                        continue  # listed in `lab` but deleted from disk
                    cves = self.extract_cves(key, desc, rel_path)
                    images = self.extract_compose_images(abs_path)
                    walkthrough_url, walkthrough_title = self.extract_walkthrough(abs_path)
                    readme_snippet = self._read_readme_snippet(abs_path)
                    tags, difficulty = self.extract_tags_and_difficulty(
                        rel_path, key, desc, readme_snippet
                    )
                    poc_files = self.extract_poc_files(abs_path)

                    labs[key] = {
                        "name": key,
                        "rel_path": rel_path,
                        "abs_path": abs_path,
                        "folder_path": folder_path,
                        "cves": cves,
                        "images": images,
                        "walkthrough_url": walkthrough_url,
                        "walkthrough_title": walkthrough_title,
                        "tags": tags,
                        "difficulty": difficulty,
                        "poc_files": poc_files,
                        "description": desc,
                        "port_info": port_info,
                        "ports": ports,
                        "category": item_cat,
                        "category_title": CATEGORY_TITLES.get(item_cat, item_cat),
                    }

        labs.update(self._build_custom_labs(labs))
        labs.update(self._build_discovered_labs(labs))
        self.labs = labs
        logger.info("Indexed %d labs from master script and Custom_Labs.", len(self.labs))

        # Save cache
        try:
            with open(self.cache_file_path, "w", encoding="utf-8") as f:
                json.dump({"labs": self.labs}, f, indent=2)
        except Exception as e:
            logger.warning("Could not write catalog cache: %s", e)

    def reload(self) -> dict[str, Any]:
        """Force rebuild catalog from disk (`lab` script + `Custom_Labs`) and return summary."""
        self.rebuild_catalog()
        return {"success": True, "count": len(self.labs)}

    def get_learning_paths(self) -> list[dict[str, Any]]:
        """Return curated learning paths matched dynamically against labs in self.labs."""
        result: list[dict[str, Any]] = []
        for track in LEARNING_PATHS:
            track_tags = set(track.get("tags") or [])
            track_cats = set(track.get("categories") or [])
            matched: list[str] = []
            seen: set[str] = set()

            for pname in track.get("priority_labs") or []:
                if pname in self.labs and pname not in seen:
                    matched.append(pname)
                    seen.add(pname)

            scored: list[tuple[int, str]] = []
            for key, lab in self.labs.items():
                if key in seen:
                    continue
                lab_tags = set(lab.get("tags") or [])
                overlap = len(lab_tags & track_tags)
                in_cat = lab.get("category") in track_cats
                if overlap > 0 and (in_cat or overlap >= 2):
                    score = overlap * 10 + (5 if in_cat else 0) + (
                        3 if lab.get("difficulty") == track.get("difficulty") else 0
                    )
                    scored.append((score, key))
                elif not overlap and in_cat and track["id"] == "owasp-core" and lab.get("difficulty") == "Beginner":
                    scored.append((1, key))

            scored.sort(key=lambda item: (-item[0], item[1]))
            for _, key in scored:
                matched.append(key)
                seen.add(key)

            result.append(
                {
                    "id": track["id"],
                    "title": track["title"],
                    "description": track["description"],
                    "difficulty": track["difficulty"],
                    "tags": list(track.get("tags") or []),
                    "count": len(matched),
                    "labs": matched[:50],
                }
            )
        return result

    def get_all_tags(self) -> list[dict[str, Any]]:
        """Return all security tags present in the catalog with lab counts."""
        counts: dict[str, int] = {}
        for lab in self.labs.values():
            for tag in lab.get("tags") or []:
                counts[tag] = counts.get(tag, 0) + 1
        return [
            {"tag": tag, "count": count}
            for tag, count in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0].lower()))
        ]

    def save_custom_lab(
        self, slug: str, compose_yaml: str, readme_md: str = "", description: str = ""
    ) -> dict[str, Any]:
        """Validate and persist a custom lab under Custom_Labs/<slug>/ and reload catalog."""
        clean_slug = (slug or "").strip()
        if not _CUSTOM_SLUG_RE.fullmatch(clean_slug):
            return {
                "success": False,
                "error": "Invalid slug. Must match ^[a-z0-9][a-z0-9_-]{1,50}$.",
            }
        if not compose_yaml or not compose_yaml.strip():
            return {"success": False, "error": "compose_yaml cannot be empty."}

        existing = self.labs.get(clean_slug)
        if existing and not existing.get("custom"):
            return {
                "success": False,
                "error": f"Lab name '{clean_slug}' conflicts with a built-in lab.",
            }

        custom_root = os.path.realpath(os.path.join(REPO_ROOT, "Custom_Labs"))
        os.makedirs(custom_root, exist_ok=True)
        target_dir = os.path.realpath(os.path.join(custom_root, clean_slug))
        if not target_dir.startswith(custom_root + os.sep):
            return {"success": False, "error": "Invalid target directory."}

        if shutil.which("docker"):
            check = subprocess.run(
                ["docker", "compose", "-p", clean_slug, "--project-directory", custom_root, "-f", "-", "config", "-q"],
                input=compose_yaml,
                capture_output=True,
                text=True,
                timeout=30,
            )
            # A missing env file is fine here: it can be added after saving.
            if check.returncode != 0 and "env file" not in check.stderr:
                return {"success": False, "error": f"Invalid compose file: {check.stderr.strip()[-300:]}"}

        os.makedirs(target_dir, exist_ok=True)
        with open(os.path.join(target_dir, "docker-compose.yml"), "w", encoding="utf-8") as f:
            f.write(compose_yaml.rstrip() + "\n")

        clean_desc = (description or "").strip()
        readme_body = (readme_md or "").strip() or (
            f"# {clean_slug}\n\n{clean_desc or 'Custom CyberLab target.'}\n"
        )
        with open(os.path.join(target_dir, "README.md"), "w", encoding="utf-8") as f:
            f.write(readme_body.rstrip() + "\n")

        if clean_desc:
            with open(os.path.join(target_dir, ".description"), "w", encoding="utf-8") as f:
                f.write(clean_desc + "\n")

        repo = os.stat(REPO_ROOT)
        for path in [custom_root, target_dir, *(os.path.join(target_dir, n) for n in os.listdir(target_dir))]:
            try:
                os.chown(path, repo.st_uid, repo.st_gid)
            except OSError:
                pass  # not root (e.g. running directly on the host): already owned by the user

        self.reload()
        return {"success": True, "slug": clean_slug, "lab": self.get_lab(clean_slug)}

    def _build_discovered_labs(self, existing: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
        """Add every compose folder under REPO_ROOT that the `lab` script doesn't list."""
        names = {"docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"}
        known = {os.path.normpath(v["abs_path"]) for v in existing.values()}
        # "website" is this controller: stopping it from its own UI would kill it.
        skip = {"website", "Custom_Labs", "node_modules"}
        by_prefix: dict[tuple[str, ...], str] = {}
        for v in existing.values():
            listed = v["rel_path"].split("/")
            for i in range(len(listed)):
                by_prefix.setdefault(tuple(listed[: i + 1]), v.get("category", "10_vulhub_skf"))
        found: dict[str, dict[str, Any]] = {}
        for root, dirs, files in os.walk(REPO_ROOT):
            dirs[:] = sorted(d for d in dirs if d not in skip and not d.startswith("."))
            if root == REPO_ROOT or root in known or not names & set(files):
                continue
            rel_path = os.path.relpath(root, REPO_ROOT)
            parts = rel_path.split(os.sep)
            compose = next(os.path.join(root, n) for n in sorted(names) if n in files)
            with open(compose, encoding="utf-8", errors="replace") as f:
                text = f.read()
            if not re.search(r"^(services|include)\s*:", text, re.M):
                continue
            short = [p for p in parts[1:] if not re.match(r"\d\d_", p)] or parts
            slug = re.sub(r"[^a-z0-9_]+", "-", "-".join(short).lower()).strip("-_")
            key, i = slug, 2
            while key in existing or key in found:
                key, i = f"{slug}-{i}", i + 1
            # Same category as the listed labs sharing the longest path prefix.
            cat = next(
                (by_prefix[p] for i in range(len(parts), 0, -1) if (p := tuple(parts[:i])) in by_prefix),
                "10_vulhub_skf",
            )
            lab = {
                "name": key,
                "rel_path": rel_path,
                "description": "/".join(short),
                "category": cat,
                "category_title": CATEGORY_TITLES.get(cat, cat),
                "discovered": True,
            }
            self._enrich_lab_metadata(lab)
            lab["ports"], lab["port_info"] = self._extract_compose_ports(compose)
            # Folders like "lab" or "docker" repeat, and compose names projects after the
            # folder, so `up --remove-orphans` would delete another lab's containers.
            if not re.search(r"^name\s*:", text, re.M):
                lab["project"] = key
            found[key] = lab
        return found

    def get_lab(self, name: str) -> dict[str, Any] | None:
        return self.labs.get(name)

    def list_labs(
        self,
        category: str | None = None,
        search: str | None = None,
        folder: str | None = None,
    ) -> list[dict[str, Any]]:
        results = []
        search_lower = search.lower().strip() if search else None
        folder_clean = folder.replace("\\", "/").strip().strip("/") if folder else None
        if folder_clean and folder_clean.lower() == "all":
            folder_clean = None

        for lab in self.labs.values():
            if category and category != "all" and lab["category"] != category:
                continue
            if folder_clean:
                lab_folder = lab.get("folder_path") or self.extract_folder_path(
                    lab.get("rel_path", "")
                )
                if lab_folder != folder_clean and not lab_folder.startswith(
                    folder_clean + "/"
                ):
                    continue
            if search_lower:
                cves_str = " ".join(lab.get("cves") or [])
                tags_str = " ".join(lab.get("tags") or [])
                text_to_match = (
                    f"{lab['name']} {lab['description']} {lab['rel_path']} "
                    f"{lab.get('folder_path', '')} {cves_str} {tags_str} "
                    f"{lab.get('difficulty', '')} {lab['port_info']} {lab['category']}"
                ).lower()
                if search_lower not in text_to_match:
                    continue
            results.append(lab)

        return results

    def get_folder_tree(self) -> list[dict[str, Any]]:
        """Build a nested folder hierarchy (Classes, Real_World_Industry_Labs, tools) with recursive lab counts."""
        root_children: dict[str, dict[str, Any]] = {}

        for lab in self.labs.values():
            folder_path = lab.get("folder_path") or self.extract_folder_path(
                lab.get("rel_path", "")
            )
            if not folder_path:
                continue
            parts = [p for p in folder_path.split("/") if p]
            if not parts:
                continue

            current_map = root_children
            accumulated_parts: list[str] = []
            for part in parts:
                accumulated_parts.append(part)
                node_path = "/".join(accumulated_parts)
                if part not in current_map:
                    current_map[part] = {
                        "name": part,
                        "path": node_path,
                        "direct_count": 0,
                        "children_map": {},
                    }
                node = current_map[part]
                current_map = node["children_map"]
            node["direct_count"] += 1

        def finalize_node(node: dict[str, Any]) -> dict[str, Any]:
            children = [
                finalize_node(child)
                for _, child in sorted(
                    node["children_map"].items(), key=lambda item: item[0].lower()
                )
            ]
            recursive_count = node["direct_count"] + sum(c["count"] for c in children)
            return {
                "name": node["name"],
                "path": node["path"],
                "count": recursive_count,
                "children": children,
            }

        preferred_order = ["Classes", "Real_World_Industry_Labs", "tools"]
        ordered_keys = [k for k in preferred_order if k in root_children]
        remaining_keys = sorted(
            (k for k in root_children if k not in preferred_order),
            key=lambda s: s.lower(),
        )
        return [finalize_node(root_children[k]) for k in [*ordered_keys, *remaining_keys]]

    def get_categories_summary(self) -> list[dict[str, Any]]:
        counts = {c: 0 for c in self.categories}
        for lab in self.labs.values():
            cat = lab.get("category")
            if cat in counts:
                counts[cat] += 1

        summary = []
        for c in self.categories:
            summary.append(
                {"id": c, "title": CATEGORY_TITLES.get(c, c), "count": counts.get(c, 0)}
            )
        return summary


# Global catalog singleton
catalog = Catalog()
