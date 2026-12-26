#!/usr/bin/env python3
"""
CyberLab Docker Manager
Asynchronously manages Docker containers, docker-compose lifecycles,
host metrics, and live container states for all 800+ labs.
"""

import asyncio
import hmac
import json
import os
import re
import shutil
import socket
import time
from typing import Any

from .catalog import REPO_ROOT, catalog

_SECRET_ENV_RE = re.compile(
    r"(PASS|PWD|SECRET|TOKEN|KEY|CREDENTIAL|AUTH)", re.IGNORECASE
)


def _normalize_image_ref(ref: str) -> str:
    clean = (ref or "").strip()
    if clean.startswith("docker.io/library/"):
        clean = clean[len("docker.io/library/") :]
    elif clean.startswith("docker.io/"):
        clean = clean[len("docker.io/") :]
    if clean and "@" not in clean and ":" not in clean.rsplit("/", 1)[-1]:
        clean = f"{clean}:latest"
    return clean


def _parse_size_to_bytes(size_str: str) -> int:
    m = re.match(
        r"^\s*([0-9]+(?:\.[0-9]+)?)\s*([KMGT]?i?B)\s*$", size_str or "", re.IGNORECASE
    )
    if not m:
        return 0
    val = float(m.group(1))
    unit = m.group(2).upper()
    mult = {
        "B": 1,
        "KB": 1000,
        "KIB": 1024,
        "MB": 1000**2,
        "MIB": 1024**2,
        "GB": 1000**3,
        "GIB": 1024**3,
        "TB": 1000**4,
        "TIB": 1024**4,
    }.get(unit, 1)
    return int(val * mult)


def compose_cmd(lab: dict[str, Any]) -> list[str]:
    """`docker compose` for this lab; discovered labs carry a unique project name."""
    project = ["-p", lab["project"]] if lab.get("project") else []
    return ["docker", "compose", *project]


class DockerManager:
    def __init__(self, repo_root: str = REPO_ROOT):
        self.repo_root = repo_root
        self._df_cache: list[dict[str, Any]] = []
        self._df_cache_ts: float = 0.0
        self._stats_cache: list[dict[str, Any]] = []
        self._stats_cache_ts: float = 0.0
        self._images_cache: list[dict[str, Any]] = []
        self._images_cache_set: set[str] = set()
        self._images_cache_ts: float = 0.0
        self._ttl_deadlines: dict[str, float] = {}

    async def run_command(
        self, cmd: list[str], cwd: str | None = None, timeout: int = 120
    ) -> tuple[int, str, str]:
        """Run a command asynchronously with timeout."""
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                cwd=cwd or self.repo_root,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout)
            return (
                proc.returncode if proc.returncode is not None else 1,
                stdout.decode("utf-8", errors="replace"),
                stderr.decode("utf-8", errors="replace"),
            )
        except TimeoutError:
            try:
                proc.kill()
            except Exception:
                pass
            return (-1, "", "Command timed out.")
        except Exception as e:
            return (1, "", str(e))

    async def get_all_running_containers(self) -> dict[str, dict[str, Any]]:
        """
        Query all running Docker containers in a single call.
        Returns a map indexed by normalized working directory.
        """
        code, out, _ = await self.run_command(
            ["docker", "ps", "--format", "{{json .}}"], timeout=10
        )
        running_by_dir: dict[str, list[dict[str, Any]]] = {}
        if code != 0 or not out.strip():
            return {}

        for line in out.strip().split("\n"):
            if not line.strip():
                continue
            try:
                c = json.loads(line)
                labels_str = c.get("Labels", "")
                working_dir = None

                # Check labels for compose working dir
                for item in labels_str.split(","):
                    if "com.docker.compose.project.working_dir=" in item:
                        working_dir = item.split(
                            "com.docker.compose.project.working_dir=", 1
                        )[1].strip()
                        break

                if working_dir:
                    norm_dir = os.path.normpath(working_dir)
                    if norm_dir not in running_by_dir:
                        running_by_dir[norm_dir] = []
                    running_by_dir[norm_dir].append(c)
            except Exception:
                pass

        return running_by_dir

    async def _refresh_cached_images(
        self, force: bool = False
    ) -> tuple[list[dict[str, Any]], set[str]]:
        """Query local Docker images once and cache with a 5s TTL."""
        now = time.time()
        if (
            not force
            and self._images_cache_ts > 0
            and (now - self._images_cache_ts < 5.0)
        ):
            return self._images_cache, self._images_cache_set

        code, out, _ = await self.run_command(
            ["docker", "images", "--format", "{{json .}}"], timeout=10
        )
        items: list[dict[str, Any]] = []
        norm_set: set[str] = set()
        if code == 0 and out.strip():
            for line in out.strip().split("\n"):
                if not line.strip():
                    continue
                try:
                    row = json.loads(line)
                    repo = row.get("Repository", "")
                    tag = row.get("Tag", "")
                    if not repo or repo == "<none>" or tag == "<none>":
                        continue
                    full = f"{repo}:{tag}"
                    norm = _normalize_image_ref(full)
                    norm_set.add(full)
                    norm_set.add(norm)
                    items.append(
                        {
                            "image": full,
                            "norm_image": norm,
                            "id": row.get("ID", ""),
                            "size": row.get("Size", "0B"),
                            "size_bytes": _parse_size_to_bytes(row.get("Size", "0B")),
                            "created": row.get("CreatedSince", ""),
                        }
                    )
                except Exception:
                    pass
        self._images_cache = items
        self._images_cache_set = norm_set
        self._images_cache_ts = now
        return items, norm_set

    async def get_labs_status(self) -> dict[str, dict[str, Any]]:
        """
        Returns live running state, cached image readiness, and TTL remaining for all labs.
        """
        running_map, (_, cached_set) = await asyncio.gather(
            self.get_all_running_containers(),
            self._refresh_cached_images(),
        )
        status_dict = {}
        now = time.time()

        for key, lab in catalog.labs.items():
            lab_path = lab["abs_path"]
            norm_lab_path = os.path.normpath(lab_path)
            real_lab_path = os.path.realpath(norm_lab_path)
            containers = running_map.get(norm_lab_path) or running_map.get(
                real_lab_path, []
            )

            is_running = len(containers) > 0
            container_names = [c.get("Names") for c in containers if c.get("Names")]
            container_ids = [c.get("ID") for c in containers if c.get("ID")]
            ports_mapped = [c.get("Ports") for c in containers if c.get("Ports")]

            # Clear stale TTL once container is stopped
            if not is_running and key in self._ttl_deadlines:
                self._ttl_deadlines.pop(key, None)

            ttl_remaining = None
            if is_running and key in self._ttl_deadlines:
                ttl_remaining = max(0, int(self._ttl_deadlines[key] - now))

            req_images = lab.get("images") or []
            is_cached = bool(req_images) and all(
                (_normalize_image_ref(img) in cached_set or img in cached_set)
                for img in req_images
            )

            status_dict[key] = {
                "running": is_running,
                "containers": container_names,
                "container_ids": container_ids,
                "ports_mapped": ports_mapped,
                "count": len(containers),
                "cached": is_cached,
                "ttl_remaining_sec": ttl_remaining,
            }

        return status_dict

    def find_compose_file(self, dir_path: str) -> str | None:
        candidates = [
            "docker-compose.yml",
            "docker-compose.yaml",
            "compose.yml",
            "compose.yaml",
        ]
        for c in candidates:
            p = os.path.join(dir_path, c)
            if os.path.isfile(p):
                return p
        return None

    async def _run_compose(
        self, name: str, subcmd: list[str], timeout: int = 120
    ) -> dict[str, Any]:
        """Shared helper to validate lab directory/compose file and execute a docker compose subcommand."""
        lab = catalog.get_lab(name)
        if not lab:
            return {"success": False, "error": f"Lab '{name}' not found."}

        dir_path = lab["abs_path"]
        if not os.path.isdir(dir_path):
            return {
                "success": False,
                "error": f"Directory '{dir_path}' does not exist.",
            }

        compose_file = self.find_compose_file(dir_path)
        if not compose_file:
            return {
                "success": False,
                "error": "No docker-compose file found in lab directory.",
            }

        cmd = [*compose_cmd(lab), *subcmd]
        code, out, err = await self.run_command(cmd, cwd=dir_path, timeout=timeout)
        self._images_cache_ts = 0.0
        return {
            "success": code == 0,
            "exit_code": code,
            "output": (out + "\n" + err).strip(),
        }

    async def start_lab(self, name: str) -> dict[str, Any]:
        return await self._run_compose(
            name, ["up", "-d", "--remove-orphans"], timeout=180
        )

    async def detach_foreign_containers(self, name: str) -> None:
        """Disconnect attached tools (Attach & Shell, HTTP probe) from the lab's networks,
        otherwise `compose down` fails with "Resource is still in use" and leaves them behind."""
        info = await self.inspect_lab_containers(name)
        containers = info.get("containers") or []
        own = {c["name"] for c in containers}
        nets = {
            n["name"]
            for c in containers
            for n in c["networks"]
            if n["name"] not in ("host", "none", "bridge")
        }
        for net in nets:
            code, out, _ = await self.run_command(
                [
                    "docker",
                    "network",
                    "inspect",
                    net,
                    "--format",
                    "{{range .Containers}}{{.Name}} {{end}}",
                ],
                timeout=10,
            )
            for cname in out.split() if code == 0 else []:
                if cname not in own:
                    await self.run_command(
                        ["docker", "network", "disconnect", "-f", net, cname],
                        timeout=10,
                    )

    async def stop_lab(self, name: str) -> dict[str, Any]:
        self._ttl_deadlines.pop(name, None)
        await self.detach_foreign_containers(name)
        return await self._run_compose(name, ["down"], timeout=60)

    async def restart_lab(self, name: str) -> dict[str, Any]:
        return await self._run_compose(name, ["restart"], timeout=90)

    async def pull_lab(self, name: str) -> dict[str, Any]:
        # Compose files set pull_policy: missing (fast starts); an explicit Pull should still refresh.
        return await self._run_compose(
            name, ["pull", "--policy", "always", "--ignore-buildable"], timeout=300
        )

    async def reset_lab(self, name: str) -> dict[str, Any]:
        """Factory reset lab: wipe volumes via down -v, then bring back fresh containers."""
        await self.detach_foreign_containers(name)
        down_res = await self._run_compose(
            name, ["down", "-v", "--remove-orphans"], timeout=60
        )
        if not down_res.get("success"):
            return down_res
        up_res = await self._run_compose(
            name, ["up", "-d", "--remove-orphans"], timeout=180
        )
        up_res["output"] = (
            down_res.get("output", "") + "\n" + up_res.get("output", "")
        ).strip()
        return up_res

    @staticmethod
    def _resolve_container_ref(
        lab_status: dict[str, Any], requested: str | None
    ) -> str | None:
        container_ids = lab_status.get("container_ids", [])
        if not container_ids:
            return None
        if not requested or not requested.strip():
            return container_ids[0]
        req = requested.strip()
        for cid in container_ids:
            if cid == req or cid.startswith(req):
                return cid
        for idx, cname in enumerate(lab_status.get("containers", [])):
            name_str = cname.get("name", "") if isinstance(cname, dict) else str(cname)
            if (
                name_str == req
                or name_str.endswith(f"-{req}")
                or name_str.endswith(f"_{req}")
                or req in name_str
            ):
                return container_ids[idx] if idx < len(container_ids) else name_str
        return None

    async def get_logs(
        self, name: str, lines: int = 150, container: str | None = None
    ) -> dict[str, Any]:
        lab = catalog.get_lab(name)
        if not lab:
            return {"success": False, "logs": f"Lab '{name}' not found."}

        if container and container.strip():
            status_map = await self.get_labs_status()
            target_cid = self._resolve_container_ref(
                status_map.get(name, {}), container
            )
            if target_cid:
                code, out, err = await self.run_command(
                    ["docker", "logs", "--tail", str(lines), target_cid], timeout=15
                )
                combined = (out + "\n" + err).strip()
                return {
                    "success": code == 0,
                    "logs": combined or "No logs recorded for this container.",
                }

        dir_path = lab["abs_path"]
        cmd = [*compose_cmd(lab), "logs", "--tail", str(lines)]
        code, out, err = await self.run_command(cmd, cwd=dir_path, timeout=15)
        combined = (out + "\n" + err).strip()
        if not combined:
            combined = "No logs recorded (containers may be stopped or initializing)."
        return {"success": True, "logs": combined}

    def get_compose_content(self, name: str) -> dict[str, Any]:
        lab = catalog.get_lab(name)
        if not lab:
            return {"success": False, "error": f"Lab '{name}' not found."}

        compose_file = self.find_compose_file(lab["abs_path"])
        if not compose_file or not os.path.isfile(compose_file):
            return {"success": False, "error": "No compose file found."}

        try:
            with open(compose_file, "r", encoding="utf-8", errors="replace") as f:
                return {
                    "success": True,
                    "filename": os.path.basename(compose_file),
                    "content": f.read(),
                }
        except Exception as e:
            return {"success": False, "error": str(e)}

    def get_readme_content(self, name: str) -> dict[str, Any]:
        lab = catalog.get_lab(name)
        if not lab:
            return {"success": False, "error": f"Lab '{name}' not found."}

        readme_file = os.path.join(lab["abs_path"], "README.md")
        if not os.path.isfile(readme_file):
            return {
                "success": True,
                "content": f"# {name}\n\n**Description**: {lab.get('description', '')}\n\n**Category**: {lab.get('category_title', '')}\n\n**Published Ports**: {lab.get('port_info', 'None')}\n\nNo README.md documentation file present in this lab folder.",
            }

        try:
            with open(readme_file, "r", encoding="utf-8", errors="replace") as f:
                return {"success": True, "content": f.read()}
        except Exception as e:
            return {"success": False, "error": str(e)}

    async def _fetch_docker_df(self) -> list[dict[str, Any]]:
        code_df, out_df, _ = await self.run_command(
            ["docker", "system", "df", "--format", "{{json .}}"], timeout=15
        )
        df_items = []
        if code_df == 0 and out_df.strip():
            for line in out_df.strip().split("\n"):
                try:
                    df_items.append(json.loads(line))
                except Exception:
                    pass
        if df_items:
            self._df_cache = df_items
            self._df_cache_ts = time.time()
        return self._df_cache

    async def _fetch_docker_stats(self) -> list[dict[str, Any]]:
        code_stats, out_stats, _ = await self.run_command(
            ["docker", "stats", "--no-stream", "--format", "{{json .}}"], timeout=15
        )
        container_stats = []
        if code_stats == 0 and out_stats.strip():
            for line in out_stats.strip().split("\n"):
                try:
                    container_stats.append(json.loads(line))
                except Exception:
                    pass
        self._stats_cache = container_stats
        self._stats_cache_ts = time.time()
        return container_stats

    async def _fetch_quick_counts(self) -> tuple[int, int]:
        """Fast (~40ms) query for active labs and total running containers."""
        ps_task = self.run_command(["docker", "ps", "-q"], timeout=5)
        labs_task = self.get_labs_status()
        (code_ps, out_ps, _), running_labs_map = await asyncio.gather(
            ps_task, labs_task
        )
        running_containers_count = (
            len([line for line in out_ps.strip().split("\n") if line.strip()])
            if code_ps == 0 and out_ps.strip()
            else 0
        )
        active_labs_count = sum(1 for s in running_labs_map.values() if s["running"])
        return active_labs_count, running_containers_count

    async def get_system_telemetry(
        self, quick: bool = False, force: bool = False
    ) -> dict[str, Any]:
        """
        Fetch Docker system disk usage, active container count, and host stats.
        Runs commands concurrently and uses short TTL caching so UI stays instant.
        """
        total, used, free = shutil.disk_usage("/")
        disk_free_gb = round(free / (1024**3), 2)
        disk_total_gb = round(total / (1024**3), 2)

        if quick:
            (
                active_labs_count,
                running_containers_count,
            ) = await self._fetch_quick_counts()
            return {
                "active_labs_count": active_labs_count,
                "running_containers_count": running_containers_count,
                "total_labs_count": len(catalog.labs),
                "host_disk_free_gb": disk_free_gb,
                "host_disk_total_gb": disk_total_gb,
                "docker_df": self._df_cache,
                "container_stats": self._stats_cache,
            }

        now = time.time()
        need_df = force or not self._df_cache or (now - self._df_cache_ts > 30.0)
        need_stats = force or (now - self._stats_cache_ts > 5.0)

        counts_coro = self._fetch_quick_counts()
        df_coro = (
            self._fetch_docker_df()
            if need_df
            else asyncio.sleep(0, result=self._df_cache)
        )
        stats_coro = (
            self._fetch_docker_stats()
            if need_stats
            else asyncio.sleep(0, result=self._stats_cache)
        )

        (
            (active_labs_count, running_containers_count),
            df_items,
            container_stats,
        ) = await asyncio.gather(counts_coro, df_coro, stats_coro)

        return {
            "active_labs_count": active_labs_count,
            "running_containers_count": max(
                running_containers_count, len(container_stats)
            ),
            "total_labs_count": len(catalog.labs),
            "host_disk_free_gb": disk_free_gb,
            "host_disk_total_gb": disk_total_gb,
            "docker_df": df_items,
            "container_stats": container_stats,
        }

    async def stop_all_cyberlab(self) -> dict[str, Any]:
        """Stop all running CyberLab containers across the entire project."""
        running_map = await self.get_all_running_containers()
        stopped_count = 0
        logs = []

        for key, lab in catalog.labs.items():
            norm_path = os.path.normpath(lab["abs_path"])
            if norm_path in running_map:
                res = await self.stop_lab(key)
                if res.get("success"):
                    stopped_count += 1
                    logs.append(f"Stopped {key}")
                else:
                    logs.append(f"Failed to stop {key}: {res.get('error', '')}")

        return {"success": True, "stopped_count": stopped_count, "details": logs}

    @staticmethod
    def _format_prune_summary(net_out: str, builder_out: str) -> dict[str, Any]:
        """Parse `docker network prune` & `docker builder prune` stdout into a concise summary."""
        net_lines = [
            ln.strip()
            for ln in (net_out or "").splitlines()
            if ln.strip() and not ln.strip().lower().startswith("deleted networks:")
        ]
        networks_removed = len(net_lines)

        cache_objects_removed = 0
        in_objects = False
        reclaimed = "0B"
        for raw_ln in (builder_out or "").splitlines():
            ln = raw_ln.strip()
            low = ln.lower()
            if low.startswith("total reclaimed space:"):
                reclaimed = ln.split(":", 1)[1].strip() or "0B"
                in_objects = False
            elif low.startswith("deleted build cache objects:"):
                in_objects = True
            elif in_objects and ln:
                cache_objects_removed += 1

        if networks_removed == 0 and cache_objects_removed == 0:
            summary = f"Already clean — no unused networks or build cache ({reclaimed} reclaimed)."
        else:
            parts = []
            if networks_removed:
                parts.append(
                    f"{networks_removed} unused network{'s' if networks_removed != 1 else ''}"
                )
            if cache_objects_removed:
                parts.append(
                    f"{cache_objects_removed} build cache object{'s' if cache_objects_removed != 1 else ''}"
                )
            summary = f"Removed {' and '.join(parts)} · Reclaimed: {reclaimed}"

        return {
            "summary": summary,
            "networks_removed": networks_removed,
            "cache_objects_removed": cache_objects_removed,
            "reclaimed_space": reclaimed,
        }

    async def prune_system(self) -> dict[str, Any]:
        """Prune unused docker networks and builder cache."""
        code1, out1, _ = await self.run_command(["docker", "network", "prune", "-f"])
        code2, out2, _ = await self.run_command(["docker", "builder", "prune", "-f"])
        self._df_cache_ts = 0.0
        self._images_cache_ts = 0.0
        parsed = self._format_prune_summary(out1, out2)
        return {
            "success": code1 == 0 and code2 == 0,
            **parsed,
            "output": parsed["summary"],
        }

    async def check_port_conflicts(self, name: str) -> dict[str, Any]:
        """Check if any host ports required by `name` are already held by another running lab."""
        lab = catalog.get_lab(name)
        if not lab:
            return {"success": False, "error": f"Lab '{name}' not found."}

        status_map, (_, cached_set) = await asyncio.gather(
            self.get_labs_status(),
            self._refresh_cached_images(),
        )
        wanted_ports = set(lab.get("ports") or [])
        conflicts: list[dict[str, Any]] = []

        if wanted_ports:
            for other_name, st in status_map.items():
                if other_name == name or not st.get("running"):
                    continue
                other_lab = catalog.get_lab(other_name)
                other_ports = set((other_lab or {}).get("ports") or [])
                for mapped_str in st.get("ports_mapped") or []:
                    for m in re.findall(r":(\d{2,5})->", mapped_str or ""):
                        other_ports.add(int(m))
                for p in sorted(wanted_ports & other_ports):
                    conflicts.append({"port": p, "owner_lab": other_name})

        req_images = lab.get("images") or []
        missing_images = [
            img
            for img in req_images
            if _normalize_image_ref(img) not in cached_set and img not in cached_set
        ]
        # Catch labs that cannot start as shipped (missing .env / FLAG, bad YAML) up
        # front instead of after the user presses Start.
        config_error = ""
        code_c, _, err_c = await self.run_command(
            [*compose_cmd(lab), "config", "-q"], cwd=lab["abs_path"], timeout=20
        )
        if code_c != 0:
            lines = [ln for ln in (err_c or "").strip().splitlines() if ln.strip()]
            config_error = (lines[-1] if lines else "docker compose config failed")[:300]

        return {
            "success": True,
            "lab": name,
            "conflicts": conflicts,
            "cached": len(missing_images) == 0 and bool(req_images),
            "missing_images": missing_images,
            "config_error": config_error,
        }

    def set_lab_ttl(self, name: str, minutes: int) -> dict[str, Any]:
        """Set or clear an auto-stop TTL countdown in minutes for a lab."""
        if not catalog.get_lab(name):
            return {"success": False, "error": f"Lab '{name}' not found."}
        if minutes <= 0:
            self._ttl_deadlines.pop(name, None)
            return {"success": True, "lab": name, "ttl_remaining_sec": None}
        deadline = time.time() + (minutes * 60)
        self._ttl_deadlines[name] = deadline
        return {"success": True, "lab": name, "ttl_remaining_sec": minutes * 60}

    async def enforce_expired_ttls(self) -> list[str]:
        """Stop any lab whose auto-stop TTL deadline has elapsed."""
        now = time.time()
        expired = [k for k, ts in list(self._ttl_deadlines.items()) if ts <= now]
        stopped = []
        for lab_name in expired:
            self._ttl_deadlines.pop(lab_name, None)
            res = await self.stop_lab(lab_name)
            if res.get("success"):
                stopped.append(lab_name)
        return stopped

    async def inspect_lab_containers(self, name: str) -> dict[str, Any]:
        """Inspect active containers for IPs, networks, states, ports, and sanitized env vars."""
        if not catalog.get_lab(name):
            return {"success": False, "error": f"Lab '{name}' not found."}

        status_map = await self.get_labs_status()
        st = status_map.get(name, {})
        cids = st.get("container_ids") or []
        if not cids:
            return {"success": True, "running": False, "containers": []}

        code, out, err = await self.run_command(
            ["docker", "inspect", *cids], timeout=10
        )
        if code != 0 or not out.strip():
            return {"success": False, "error": err or "docker inspect failed."}

        try:
            raw_list = json.loads(out)
        except Exception as e:
            return {"success": False, "error": str(e)}

        containers = []
        for item in raw_list:
            cfg = item.get("Config") or {}
            state_obj = item.get("State") or {}
            net_settings = item.get("NetworkSettings") or {}

            networks = []
            for net_name, net_data in (net_settings.get("Networks") or {}).items():
                networks.append(
                    {
                        "name": net_name,
                        "ip": net_data.get("IPAddress") or "",
                        "gateway": net_data.get("Gateway") or "",
                    }
                )

            env_vars = []
            for entry in cfg.get("Env") or []:
                k, _, v = entry.partition("=")
                masked = bool(_SECRET_ENV_RE.search(k))
                env_vars.append(
                    {
                        "key": k,
                        "value": "••••••••" if masked and v else v,
                        "masked": masked,
                    }
                )

            containers.append(
                {
                    "id": (item.get("Id") or "")[:12],
                    "name": (item.get("Name") or "").lstrip("/"),
                    "image": cfg.get("Image") or "",
                    "status": state_obj.get("Status") or "unknown",
                    "health": (state_obj.get("Health") or {}).get("Status", ""),
                    "networks": networks,
                    "env": env_vars[:30],
                    # host port -> container port, e.g. {8095: 8095}
                    "ports": {
                        int(b["HostPort"]): int(spec.split("/")[0])
                        for spec, binds in (net_settings.get("Ports") or {}).items()
                        for b in (binds or [])
                        if b.get("HostPort", "").isdigit()
                    },
                }
            )

        return {"success": True, "running": True, "containers": containers}

    async def list_container_files(
        self, name: str, container: str | None = None, path: str = "/tmp"
    ) -> dict[str, Any]:
        """Safely list files inside a running lab container using docker exec ls -la."""
        if not catalog.get_lab(name):
            return {"success": False, "error": f"Lab '{name}' not found."}
        clean_path = (path or "/tmp").strip()
        if (
            not clean_path.startswith("/")
            or "\x00" in clean_path
            or ".." in clean_path.split("/")
        ):
            clean_path = "/tmp"

        status_map = await self.get_labs_status()
        target_cid = self._resolve_container_ref(status_map.get(name, {}), container)
        if not target_cid:
            return {"success": False, "error": "No running container found."}

        code, out, err = await self.run_command(
            ["docker", "exec", target_cid, "ls", "-la", clean_path], timeout=8
        )
        return {
            "success": code == 0,
            "path": clean_path,
            "output": (out if code == 0 else (err or out)).strip(),
        }

    async def attach_tool_to_lab(self, lab_name: str, tool_name: str) -> dict[str, Any]:
        """Ensure target lab & tool container run and connect the tool onto target's Compose bridge network."""
        target_lab = catalog.get_lab(lab_name)
        tool_lab = catalog.get_lab(tool_name)
        if not target_lab or not tool_lab:
            return {"success": False, "error": "Target lab or tool not found."}

        status_map = await self.get_labs_status()
        target_st = status_map.get(lab_name, {})
        if not target_st.get("running") or not target_st.get("container_ids"):
            return {
                "success": False,
                "error": f"Lab '{lab_name}' must be running first.",
            }

        tool_st = status_map.get(tool_name, {})
        if not tool_st.get("running"):
            start_res = await self.start_lab(tool_name)
            if not start_res.get("success"):
                return {
                    "success": False,
                    "error": f"Failed to start tool '{tool_name}': {start_res.get('output') or start_res.get('error')}",
                }
            status_map = await self.get_labs_status()
            tool_st = status_map.get(tool_name, {})

        tool_cids = tool_st.get("container_ids") or []
        if not tool_cids:
            return {
                "success": False,
                "error": f"No active container found for tool '{tool_name}'.",
            }

        inspect_res = await self.inspect_lab_containers(lab_name)
        target_nets = []
        for c in inspect_res.get("containers") or []:
            for net in c.get("networks") or []:
                if net["name"] and net["name"] not in ("host", "none", "bridge"):
                    target_nets.append(net["name"])
        if not target_nets:
            target_nets = [
                net["name"]
                for c in inspect_res.get("containers") or []
                for net in c.get("networks") or []
                if net["name"] not in ("host", "none")
            ]
        if not target_nets:
            return {
                "success": False,
                "error": "Target lab uses host networking or has no attachable bridge network.",
            }

        net_name = target_nets[0]
        tool_cid = tool_cids[0]
        code, out, err = await self.run_command(
            ["docker", "network", "connect", net_name, tool_cid], timeout=10
        )
        msg = (out + "\n" + err).strip()
        if code != 0 and "already exists" not in msg.lower():
            return {"success": False, "error": msg or "Failed to attach network."}

        tool_cname = (tool_st.get("containers") or [tool_cid])[0]
        return {
            "success": True,
            "network": net_name,
            "tool_name": tool_name,
            "tool_container": tool_cname,
            "targets": [
                {"name": c["name"], "ips": [n["ip"] for n in c["networks"] if n["ip"]]}
                for c in inspect_res.get("containers") or []
            ],
        }

    async def get_system_images(self) -> dict[str, Any]:
        """List locally pulled Docker images mapped to catalog labs & active container locks."""
        items, _ = await self._refresh_cached_images(force=True)
        code_ps, out_ps, _ = await self.run_command(
            ["docker", "ps", "-a", "--format", "{{.Image}}"], timeout=10
        )
        active_refs = set()
        if code_ps == 0 and out_ps.strip():
            for line in out_ps.strip().split("\n"):
                active_refs.add(_normalize_image_ref(line))
                active_refs.add(line.strip())

        image_to_labs: dict[str, list[str]] = {}
        for key, lab in catalog.labs.items():
            for img in lab.get("images") or []:
                norm = _normalize_image_ref(img)
                image_to_labs.setdefault(norm, []).append(key)

        enriched = []
        for item in sorted(items, key=lambda x: x["size_bytes"], reverse=True):
            norm = item["norm_image"]
            is_controller = "website-cyberlab-web" in item["image"]
            in_use = (
                is_controller or (item["image"] in active_refs) or (norm in active_refs)
            )
            enriched.append(
                {
                    **item,
                    "labs": sorted(image_to_labs.get(norm, [])),
                    "in_use": in_use,
                }
            )
        return {"success": True, "images": enriched}

    async def remove_system_image(self, image_ref: str) -> dict[str, Any]:
        """Safely remove an unused local Docker image."""
        clean = (image_ref or "").strip()
        if not clean or "website-cyberlab-web" in clean:
            return {
                "success": False,
                "error": "Cannot remove protected controller image.",
            }
        code, out, err = await self.run_command(["docker", "rmi", clean], timeout=30)
        self._images_cache_ts = 0.0
        self._df_cache_ts = 0.0
        return {"success": code == 0, "output": (out + "\n" + err).strip()}

    async def remove_system_images(self, image_refs: list[str]) -> dict[str, Any]:
        """Safely remove multiple selected unused local Docker images."""
        unique_refs: list[str] = []
        seen: set[str] = set()
        for raw in image_refs or []:
            clean = (raw or "").strip()
            if clean and clean not in seen:
                seen.add(clean)
                unique_refs.append(clean)

        if not unique_refs:
            return {
                "success": False,
                "removed": [],
                "failed": [],
                "error": "No valid Docker images selected.",
            }

        removed: list[str] = []
        failed: list[dict[str, str]] = []
        for ref in unique_refs:
            res = await self.remove_system_image(ref)
            if res.get("success"):
                removed.append(ref)
            else:
                failed.append(
                    {
                        "image": ref,
                        "error": res.get("output")
                        or res.get("error")
                        or "Remove failed",
                    }
                )

        return {
            "success": len(removed) > 0 and len(failed) == 0,
            "removed": removed,
            "failed": failed,
        }

    async def get_container_diff(
        self, name: str, container: str | None = None
    ) -> dict[str, Any]:
        """Run `docker diff` on a running lab container and parse A/C/D filesystem changes (up to 250 entries)."""
        if not catalog.get_lab(name):
            return {"success": False, "error": f"Lab '{name}' not found."}

        status_map = await self.get_labs_status()
        target_cid = self._resolve_container_ref(status_map.get(name, {}), container)
        if not target_cid:
            return {"success": False, "error": "No running container found."}

        code, out, err = await self.run_command(
            ["docker", "diff", target_cid], timeout=15
        )
        if code != 0:
            return {
                "success": False,
                "error": (err or out or "docker diff failed.").strip(),
            }

        all_changes: list[dict[str, str]] = []
        for line in out.splitlines():
            stripped = line.strip()
            if not stripped:
                continue
            m = re.match(r"^([ACD])\s+(.+)$", stripped)
            if m:
                all_changes.append({"change": m.group(1), "path": m.group(2).strip()})

        return {
            "success": True,
            "lab": name,
            "container": target_cid,
            "changes": all_changes[:250],
            "total": len(all_changes),
            "truncated": len(all_changes) > 250,
        }

    async def read_container_file(
        self, name: str, path: str, container: str | None = None
    ) -> dict[str, Any]:
        """Safely read up to 32768 bytes of a file inside a running lab container."""
        if not catalog.get_lab(name):
            return {"success": False, "error": f"Lab '{name}' not found."}

        clean_path = (path or "").strip()
        if (
            not clean_path
            or not clean_path.startswith("/")
            or "\x00" in clean_path
            or ".." in clean_path.split("/")
        ):
            return {
                "success": False,
                "path": clean_path,
                "content": "",
                "truncated": False,
                "error": "Invalid container file path.",
            }

        status_map = await self.get_labs_status()
        target_cid = self._resolve_container_ref(status_map.get(name, {}), container)
        if not target_cid:
            return {
                "success": False,
                "path": clean_path,
                "content": "",
                "truncated": False,
                "error": "No running container found.",
            }

        try:
            proc = await asyncio.create_subprocess_exec(
                "docker",
                "exec",
                target_cid,
                "sh",
                "-c",
                'head -c 32768 -- "$1"',
                "--",
                clean_path,
                cwd=self.repo_root,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout_bytes, stderr_bytes = await asyncio.wait_for(
                proc.communicate(), timeout=10
            )
        except TimeoutError:
            try:
                proc.kill()
            except Exception:
                pass
            return {
                "success": False,
                "path": clean_path,
                "content": "",
                "truncated": False,
                "error": "Command timed out.",
            }
        except Exception as e:
            return {
                "success": False,
                "path": clean_path,
                "content": "",
                "truncated": False,
                "error": str(e),
            }

        if proc.returncode != 0:
            err_msg = stderr_bytes.decode("utf-8", errors="replace").strip()
            return {
                "success": False,
                "path": clean_path,
                "content": "",
                "truncated": False,
                "error": err_msg or "Failed to read file.",
            }

        return {
            "success": True,
            "path": clean_path,
            "content": stdout_bytes.decode("utf-8", errors="replace"),
            "truncated": len(stdout_bytes) >= 32768,
        }

    async def get_lab_topology(self, name: str) -> dict[str, Any]:
        """Build network topology for a lab including ports, containers, networks, and attached tools."""
        lab = catalog.get_lab(name)
        if not lab:
            return {"success": False, "error": f"Lab '{name}' not found."}

        inspect_res = await self.inspect_lab_containers(name)
        if not inspect_res.get("success"):
            return inspect_res

        containers = inspect_res.get("containers") or []
        running = bool(inspect_res.get("running"))
        ports = list(lab.get("ports") or [])

        own_names = {c.get("name") for c in containers if c.get("name")}
        own_ids = {c.get("id") for c in containers if c.get("id")}
        net_names: list[str] = []
        for c in containers:
            for net in c.get("networks") or []:
                nname = net.get("name")
                if nname and nname not in ("none", "host") and nname not in net_names:
                    net_names.append(nname)

        networks: list[dict[str, Any]] = []
        attached_tools: list[dict[str, Any]] = []

        if net_names:
            code, out, _ = await self.run_command(
                ["docker", "network", "inspect", *net_names], timeout=10
            )
            if code == 0 and out.strip():
                try:
                    net_objs = json.loads(out)
                except Exception:
                    net_objs = []

                # Map running tool container IDs/names for attribution
                tool_cid_map: dict[str, str] = {}
                if any(l.get("category") == "09_tools" for l in catalog.labs.values()):
                    status_map = await self.get_labs_status()
                    for tname, tlab in catalog.labs.items():
                        if tlab.get("category") != "09_tools":
                            continue
                        tst = status_map.get(tname, {})
                        for cid in tst.get("container_ids") or []:
                            tool_cid_map[cid[:12]] = tname
                        for cname in tst.get("containers") or []:
                            tool_cid_map[str(cname).lstrip("/")] = tname

                seen_tools: set[tuple[str, str]] = set()
                for nobj in net_objs:
                    nname = nobj.get("Name") or ""
                    ipam_cfg = (nobj.get("IPAM") or {}).get("Config") or []
                    subnet = ipam_cfg[0].get("Subnet", "") if ipam_cfg else ""
                    peer_list = []
                    for cid_full, cdata in (nobj.get("Containers") or {}).items():
                        short_id = cid_full[:12]
                        cname = (cdata.get("Name") or "").lstrip("/")
                        ipv4 = (cdata.get("IPv4Address") or "").split("/", 1)[0]
                        is_own = (short_id in own_ids) or (cname in own_names)
                        peer_list.append(
                            {
                                "id": short_id,
                                "name": cname,
                                "ip": ipv4,
                                "is_lab_container": is_own,
                            }
                        )
                        if not is_own and (short_id, nname) not in seen_tools:
                            seen_tools.add((short_id, nname))
                            attached_tools.append(
                                {
                                    "id": short_id,
                                    "name": cname,
                                    "network": nname,
                                    "ip": ipv4,
                                    "tool_lab": tool_cid_map.get(short_id)
                                    or tool_cid_map.get(cname),
                                }
                            )
                    networks.append(
                        {
                            "name": nname,
                            "driver": nobj.get("Driver") or "",
                            "subnet": subnet,
                            "containers": peer_list,
                        }
                    )

        return {
            "success": True,
            "lab": name,
            "running": running,
            "ports": ports,
            "containers": containers,
            "networks": networks,
            "attached_tools": attached_tools,
        }

    async def diagnose_lab_failure(self, name: str) -> dict[str, Any]:
        """Inspect exited/unhealthy containers for a lab and return diagnostic issues + log tail."""
        lab = catalog.get_lab(name)
        if not lab:
            return {"success": False, "error": f"Lab '{name}' not found."}

        dir_path = lab["abs_path"]
        if not os.path.isdir(dir_path) or not self.find_compose_file(dir_path):
            return {
                "success": False,
                "lab": name,
                "issues": [],
                "log_tail": "",
                "error": "Lab directory or compose file not found.",
            }

        code_ps, out_ps, err_ps = await self.run_command(
            [*compose_cmd(lab), "ps", "-a", "--format", "json"],
            cwd=dir_path,
            timeout=15,
        )

        ps_rows: list[dict[str, Any]] = []
        if out_ps.strip():
            raw = out_ps.strip()
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, list):
                    ps_rows = [r for r in parsed if isinstance(r, dict)]
                elif isinstance(parsed, dict):
                    ps_rows = [parsed]
            except Exception:
                for ln in raw.splitlines():
                    ln = ln.strip()
                    if not ln:
                        continue
                    try:
                        obj = json.loads(ln)
                        if isinstance(obj, dict):
                            ps_rows.append(obj)
                    except Exception:
                        pass

        cids = [r.get("ID") for r in ps_rows if r.get("ID")]
        inspect_by_id: dict[str, dict[str, Any]] = {}
        if cids:
            code_insp, out_insp, _ = await self.run_command(
                ["docker", "inspect", *cids], timeout=15
            )
            if code_insp == 0 and out_insp.strip():
                try:
                    for item in json.loads(out_insp):
                        full_id = item.get("Id") or ""
                        inspect_by_id[full_id] = item
                        inspect_by_id[full_id[:12]] = item
                except Exception:
                    pass

        issues: list[dict[str, Any]] = []
        for row in ps_rows:
            cid = row.get("ID") or ""
            cname = (row.get("Name") or row.get("Service") or cid)[:64]
            state_str = (row.get("State") or "").lower()
            health_str = (row.get("Health") or "").lower()

            insp = inspect_by_id.get(cid) or inspect_by_id.get(cid[:12]) or {}
            state_obj = insp.get("State") or {}
            status = state_obj.get("Status") or row.get("State") or "unknown"
            exit_code = state_obj.get("ExitCode", row.get("ExitCode", 0))
            oom_killed = bool(state_obj.get("OOMKilled", False))
            err_msg = state_obj.get("Error") or ""
            health_detail = (state_obj.get("Health") or {}).get("Status") or health_str

            is_bad = (
                oom_killed
                or (
                    status.lower() in ("exited", "dead", "restarting", "created")
                    and (exit_code != 0 or status.lower() in ("dead", "restarting"))
                )
                or health_detail.lower() == "unhealthy"
                or bool(err_msg)
                or (state_str == "exited" and exit_code != 0)
            )
            if not is_bad and status.lower() == "exited":
                is_bad = True

            if is_bad:
                hint = "Check container logs for startup errors."
                if oom_killed or exit_code == 137:
                    hint = "Container terminated with OOMKilled / SIGKILL (137). Try raising the memory limit."
                elif exit_code in (126, 127):
                    hint = (
                        "Entrypoint binary/script missing or lacks execute permissions."
                    )
                elif (
                    "address already in use" in err_msg.lower()
                    or "port" in err_msg.lower()
                ):
                    hint = "Host port conflict prevented container startup."
                elif health_detail.lower() == "unhealthy":
                    hint = "Container failed its Docker healthcheck."

                issues.append(
                    {
                        "container": cname,
                        "id": cid[:12],
                        "status": status,
                        "exit_code": exit_code,
                        "oom_killed": oom_killed,
                        "health": health_detail,
                        "error": err_msg,
                        "hint": hint,
                    }
                )

        if code_ps != 0 and not ps_rows and err_ps.strip():
            issues.append(
                {
                    "container": name,
                    "id": "",
                    "status": "compose_error",
                    "exit_code": code_ps,
                    "oom_killed": False,
                    "health": "",
                    "error": err_ps.strip(),
                    "hint": "docker compose ps failed; check compose YAML syntax or Docker daemon.",
                }
            )

        logs_res = await self.get_logs(name, lines=30)
        log_tail = logs_res.get("logs", "")
        return {
            "success": True,
            "lab": name,
            "issues": issues,
            "log_tail": log_tail,
        }

    @staticmethod
    def _match_flag_candidate(submitted: str, expected_raw: str) -> bool:
        expected = (expected_raw or "").strip()
        if not expected:
            return False
        if expected.lower().startswith("regex:"):
            pattern = expected[6:].strip()
            try:
                return bool(re.fullmatch(pattern, submitted))
            except re.error:
                return False
        return hmac.compare_digest(submitted, expected)

    async def verify_lab_flag(self, name: str, flag: str) -> dict[str, Any]:
        """Validate a submitted CTF/lab flag against host flag/.verify files, container env, or container flag paths."""
        lab = catalog.get_lab(name)
        if not lab:
            return {"success": False, "error": f"Lab '{name}' not found."}

        submitted = (flag or "").strip()
        if not submitted:
            return {"success": True, "valid": False, "message": "Flag cannot be empty."}

        candidates: list[str] = []
        abs_path = lab["abs_path"]

        # 1. Host flag.txt / .verify / sandbox/flag.txt
        for rel_candidate in (
            "flag.txt",
            ".verify",
            os.path.join("sandbox", "flag.txt"),
        ):
            fp = os.path.join(abs_path, rel_candidate)
            if os.path.isfile(fp):
                try:
                    with open(fp, "r", encoding="utf-8", errors="replace") as f:
                        for line in f:
                            ln = line.strip()
                            if not ln or ln.startswith("#"):
                                continue
                            if ln.upper().startswith("FLAG="):
                                ln = ln.split("=", 1)[1].strip().strip("\"'")
                            elif ln.upper().startswith("REGEX="):
                                ln = "regex:" + ln.split("=", 1)[1].strip()
                            if ln:
                                candidates.append(ln)
                except Exception:
                    pass

        # 2. Running container env (FLAG / CTF_FLAG) and standard flag paths
        status_map = await self.get_labs_status()
        cids = (status_map.get(name) or {}).get("container_ids") or []
        if cids:
            code_insp, out_insp, _ = await self.run_command(
                ["docker", "inspect", *cids], timeout=10
            )
            if code_insp == 0 and out_insp.strip():
                try:
                    for item in json.loads(out_insp):
                        for entry in (item.get("Config") or {}).get("Env") or []:
                            k, _, v = entry.partition("=")
                            if k in ("FLAG", "CTF_FLAG") and v.strip():
                                candidates.append(v.strip())
                except Exception:
                    pass

            for cid in cids:
                for cpath in ("/flag", "/flag.txt", "/root/flag.txt", "/app/flag.txt"):
                    code_cat, out_cat, _ = await self.run_command(
                        [
                            "docker",
                            "exec",
                            cid,
                            "sh",
                            "-c",
                            'test -f "$1" && head -c 512 -- "$1"',
                            "--",
                            cpath,
                        ],
                        timeout=6,
                    )
                    if code_cat == 0 and out_cat.strip():
                        for ln in out_cat.strip().splitlines():
                            if ln.strip():
                                candidates.append(ln.strip())

        if not candidates:
            return {
                "success": True,
                "valid": False,
                "message": "No flag definition found for this lab (start the lab if the flag lives inside the container).",
            }

        for cand in candidates:
            if self._match_flag_candidate(submitted, cand):
                return {"success": True, "valid": True, "message": "Flag verified!"}

        return {"success": True, "valid": False, "message": "Incorrect flag."}

    async def check_host_guardrails(self, name: str) -> dict[str, Any]:
        """Check host free/total memory, disk space, and running container count before lab launch."""
        if not catalog.get_lab(name):
            return {"success": False, "error": f"Lab '{name}' not found."}

        mem_info: dict[str, int] = {}
        try:
            with open("/proc/meminfo", "r", encoding="utf-8", errors="replace") as f:
                for line in f:
                    m = re.match(r"^([A-Za-z0-9_()]+):\s+(\d+)\s+kB", line)
                    if m:
                        mem_info[m.group(1)] = int(m.group(2))
        except Exception:
            pass

        total_kb = mem_info.get("MemTotal", 0)
        avail_kb = mem_info.get("MemAvailable")
        if avail_kb is None:
            avail_kb = (
                mem_info.get("MemFree", 0)
                + mem_info.get("Buffers", 0)
                + mem_info.get("Cached", 0)
            )
        mem_total_mb = total_kb // 1024
        mem_free_mb = avail_kb // 1024

        disk_target = self.repo_root if os.path.exists(self.repo_root) else "/"
        _, _, free_bytes = shutil.disk_usage(disk_target)
        disk_free_gb = round(free_bytes / (1024**3), 2)

        code_ps, out_ps, _ = await self.run_command(["docker", "ps", "-q"], timeout=5)
        container_count = (
            len([ln for ln in out_ps.splitlines() if ln.strip()])
            if code_ps == 0 and out_ps.strip()
            else 0
        )

        warnings: list[str] = []
        if mem_total_mb > 0 and mem_free_mb < 512:
            warnings.append(
                f"Low host memory available: {mem_free_mb} MB free (< 512 MB recommended)."
            )
        if disk_free_gb < 2.0:
            warnings.append(
                f"Low host disk space: {disk_free_gb} GB free (< 2.0 GB recommended)."
            )
        if container_count >= 25:
            warnings.append(
                f"High active container count ({container_count} running). Consider stopping unused labs."
            )

        return {
            "success": True,
            "lab": name,
            "mem_free_mb": mem_free_mb,
            "mem_total_mb": mem_total_mb,
            "disk_free_gb": disk_free_gb,
            "container_count": container_count,
            "warnings": warnings,
            "ok": len(warnings) == 0,
        }

    async def apply_memory_limit(self, name: str, mem_mb: int) -> dict[str, Any]:
        """Apply runtime Docker memory limit (--memory and 2x --memory-swap) to a lab's running containers."""
        if not catalog.get_lab(name):
            return {"success": False, "error": f"Lab '{name}' not found."}
        if isinstance(mem_mb, bool) or not isinstance(mem_mb, int) or mem_mb < 64:
            return {"success": False, "error": "mem_mb must be an integer >= 64."}

        status_map = await self.get_labs_status()
        cids = (status_map.get(name) or {}).get("container_ids") or []
        if not cids:
            return {
                "success": False,
                "error": "No running containers found for this lab.",
            }

        code, out, err = await self.run_command(
            [
                "docker",
                "update",
                "--memory",
                f"{mem_mb}m",
                "--memory-swap",
                f"{mem_mb * 2}m",
                *cids,
            ],
            timeout=15,
        )
        return {
            "success": code == 0,
            "lab": name,
            "mem_mb": mem_mb,
            "containers": cids,
            "output": (out + "\n" + err).strip(),
        }

    async def _get_controller_runtime_ids(self) -> dict[str, Any]:
        """
        When running inside Docker (`/.dockerenv`), inspect the controller's own
        container so a full Docker reset preserves the live web server container,
        its active image, its attached network(s), and any mounted volumes.
        """
        info: dict[str, Any] = {
            "container_ids": set(),
            "image_ids": set(),
            "network_ids": set(),
            "network_names": set(),
            "volume_names": set(),
            "is_containerized": False,
        }
        if not os.path.exists("/.dockerenv"):
            return info

        hostname = socket.gethostname().strip()
        if not hostname:
            return info

        code, out, _ = await self.run_command(
            ["docker", "inspect", hostname], timeout=10
        )
        if code != 0 or not out.strip():
            return info

        try:
            items = json.loads(out)
        except Exception:
            return info
        if not isinstance(items, list) or not items:
            return info

        item = items[0]
        cid = (item.get("Id") or "").strip()
        if cid:
            info["is_containerized"] = True
            info["container_ids"].add(cid)
            info["container_ids"].add(cid[:12])

        img_id = (item.get("Image") or "").strip()
        if img_id:
            info["image_ids"].add(img_id)
            if img_id.startswith("sha256:"):
                info["image_ids"].add(img_id[7:19])

        for net_name, net_data in (
            (item.get("NetworkSettings") or {}).get("Networks") or {}
        ).items():
            if net_name:
                info["network_names"].add(net_name)
            nid = (net_data or {}).get("NetworkID") or ""
            if nid:
                info["network_ids"].add(nid)
                info["network_ids"].add(nid[:12])

        for m in item.get("Mounts") or []:
            if (m or {}).get("Type") == "volume" and m.get("Name"):
                info["volume_names"].add(m["Name"])

        return info

    async def reset_docker_environment(self) -> dict[str, Any]:
        """
        Full Docker reset mirroring `docker-reset.sh`:
        1. Tear down active CyberLab Compose projects (`down -v --remove-orphans`)
        2. Remove all containers (`docker rm -f`)
        3. Remove all images (`docker rmi -f` + `docker image prune -af`)
        4. Remove all volumes (`docker volume rm`)
        5. Remove all custom networks (`docker network rm`)
        6. Prune build cache (`docker builder prune -af`)

        When running inside the Dockerized web controller container, the active
        controller container/image/network are preserved so the operation can
        complete and report results back to the browser.
        """
        logs: list[str] = []
        warnings: list[str] = []

        def log(msg: str) -> None:
            logs.append(f"[docker-reset] {msg}")

        def warn(msg: str) -> None:
            warnings.append(msg)
            logs.append(f"[docker-reset] ! {msg}")

        # --- preflight --------------------------------------------------------
        code_info, _, err_info = await self.run_command(["docker", "info"], timeout=10)
        if code_info != 0:
            err_msg = (err_info or "Docker daemon is not running.").strip()
            warn(err_msg)
            return {
                "success": False,
                "error": err_msg,
                "logs": logs,
                "warnings": warnings,
            }

        self_guard = await self._get_controller_runtime_ids()
        controller_preserved = bool(self_guard["is_containerized"])
        if controller_preserved:
            log(
                "Running inside web controller container — preserving active controller resources"
            )

        removed_containers = 0
        removed_images = 0
        removed_volumes = 0
        removed_networks = 0
        reclaimed_space = "0B"

        # 1. Docker Compose teardown for active CyberLab labs -----------------
        self._ttl_deadlines.clear()
        running_map = await self.get_all_running_containers()
        torn_down_paths: set[str] = set()
        for key, lab in catalog.labs.items():
            norm_path = os.path.normpath(lab["abs_path"])
            real_path = os.path.realpath(norm_path)
            matched_containers = running_map.get(norm_path) or running_map.get(
                real_path
            )
            if not matched_containers:
                continue
            if norm_path in torn_down_paths:
                continue
            torn_down_paths.add(norm_path)
            log(f"Compose project '{key}' found — tearing down with volumes")
            code_d, _, err_d = await self.run_command(
                [*compose_cmd(lab), "down", "-v", "--remove-orphans"],
                cwd=lab["abs_path"],
                timeout=60,
            )
            if code_d != 0:
                warn(
                    f"Compose down for '{key}' reported issues (continuing): {(err_d or '').strip()}"
                )

        # 2. Containers --------------------------------------------------------
        code_ps, out_ps, _ = await self.run_command(
            ["docker", "ps", "-aq", "--no-trunc"], timeout=15
        )
        all_cids = (
            [ln.strip() for ln in (out_ps or "").splitlines() if ln.strip()]
            if code_ps == 0
            else []
        )
        target_cids = [
            cid
            for cid in all_cids
            if cid not in self_guard["container_ids"]
            and cid[:12] not in self_guard["container_ids"]
        ]
        if target_cids:
            removed_containers = len(target_cids)
            log(f"Removing {removed_containers} container(s)")
            code_rm, _, err_rm = await self.run_command(
                ["docker", "rm", "-f", *target_cids], timeout=120
            )
            if code_rm != 0:
                warn(f"Some containers could not be removed: {(err_rm or '').strip()}")
        else:
            log("No containers to remove")

        # 3. Images ------------------------------------------------------------
        code_img, out_img, _ = await self.run_command(
            ["docker", "images", "-q", "--no-trunc"], timeout=15
        )
        seen_imgs: set[str] = set()
        target_imgs: list[str] = []
        if code_img == 0:
            for ln in (out_img or "").splitlines():
                iid = ln.strip()
                if not iid or iid in seen_imgs:
                    continue
                seen_imgs.add(iid)
                short_iid = iid[7:19] if iid.startswith("sha256:") else iid[:12]
                if (
                    iid in self_guard["image_ids"]
                    or short_iid in self_guard["image_ids"]
                ):
                    continue
                target_imgs.append(iid)

        if target_imgs:
            removed_images = len(target_imgs)
            log(f"Removing {removed_images} image(s)")
            code_rmi, _, err_rmi = await self.run_command(
                ["docker", "rmi", "-f", *target_imgs], timeout=180
            )
            if code_rmi != 0:
                warn(
                    f"Some images could not be removed directly: {(err_rmi or '').strip()}"
                )
        else:
            log("No images to remove")

        # Catch any images left behind by parent/child references (safe for running controller)
        await self.run_command(["docker", "image", "prune", "-af"], timeout=120)

        # 4. Volumes -----------------------------------------------------------
        code_vol, out_vol, _ = await self.run_command(
            ["docker", "volume", "ls", "-q"], timeout=15
        )
        all_vols = (
            [ln.strip() for ln in (out_vol or "").splitlines() if ln.strip()]
            if code_vol == 0
            else []
        )
        target_vols = [v for v in all_vols if v not in self_guard["volume_names"]]
        if target_vols:
            removed_volumes = len(target_vols)
            log(f"Removing {removed_volumes} volume(s)")
            code_vrm, _, err_vrm = await self.run_command(
                ["docker", "volume", "rm", *target_vols], timeout=60
            )
            if code_vrm != 0:
                warn(f"Some volumes could not be removed: {(err_vrm or '').strip()}")
        else:
            log("No volumes to remove")

        # 5. Custom networks ---------------------------------------------------
        code_net, out_net, _ = await self.run_command(
            [
                "docker",
                "network",
                "ls",
                "--filter",
                "type=custom",
                "--format",
                "{{.ID}}\t{{.Name}}",
            ],
            timeout=15,
        )
        target_nets: list[str] = []
        if code_net == 0:
            for ln in (out_net or "").splitlines():
                if not ln.strip():
                    continue
                nid, _, nname = ln.partition("\t")
                nid = nid.strip()
                nname = nname.strip()
                if (
                    nid in self_guard["network_ids"]
                    or nid[:12] in self_guard["network_ids"]
                    or nname in self_guard["network_names"]
                ):
                    continue
                if nid:
                    target_nets.append(nid)

        if target_nets:
            removed_networks = len(target_nets)
            log(f"Removing {removed_networks} custom network(s)")
            code_nrm, _, err_nrm = await self.run_command(
                ["docker", "network", "rm", *target_nets], timeout=60
            )
            if code_nrm != 0:
                warn(f"Some networks could not be removed: {(err_nrm or '').strip()}")
        else:
            log("No custom networks to remove")

        # 6. Build cache -------------------------------------------------------
        log("Pruning build cache")
        code_bld, out_bld, err_bld = await self.run_command(
            ["docker", "builder", "prune", "-af"], timeout=180
        )
        if code_bld != 0:
            warn(f"Build cache prune reported issues: {(err_bld or '').strip()}")
        else:
            parsed_bld = self._format_prune_summary("", out_bld)
            reclaimed_space = parsed_bld.get("reclaimed_space", "0B")

        # Invalidate caches
        self._df_cache = []
        self._df_cache_ts = 0.0
        self._stats_cache = []
        self._stats_cache_ts = 0.0
        self._images_cache = []
        self._images_cache_set = set()
        self._images_cache_ts = 0.0

        summary = (
            f"Reset complete — {removed_containers} container(s), {removed_images} image(s), "
            f"{removed_volumes} volume(s), {removed_networks} network(s) removed; "
            f"build cache pruned ({reclaimed_space} reclaimed)."
        )
        log("Docker reset complete.")

        return {
            "success": True,
            "containers_removed": removed_containers,
            "images_removed": removed_images,
            "volumes_removed": removed_volumes,
            "networks_removed": removed_networks,
            "build_cache_pruned": code_bld == 0,
            "reclaimed_space": reclaimed_space,
            "controller_preserved": controller_preserved,
            "logs": logs,
            "warnings": warnings,
            "summary": summary,
        }


docker_manager = DockerManager()
