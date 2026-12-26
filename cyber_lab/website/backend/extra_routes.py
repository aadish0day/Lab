#!/usr/bin/env python3
"""
CyberLab Extra Routes
OAST Callback Catcher, HTTP Micro-Repeater, PoC Reader, Forensics,
Guardrails, Learning Paths, Tags, and Custom Lab APIs.
"""

import os
import secrets
import socket
import struct
import threading
import time
from collections import deque
from datetime import UTC, datetime
from typing import Any

import httpx
from fastapi import APIRouter, Body, HTTPException, Query, Request
from pydantic import BaseModel, Field

from .catalog import catalog
from .docker_manager import docker_manager

extra_router = APIRouter()

_OAST_LOCK = threading.Lock()
_OAST_MAX_EVENTS = 200
_OAST_MAX_BODY_BYTES = 8192
_oast_events: deque[dict[str, Any]] = deque(maxlen=_OAST_MAX_EVENTS)
_oast_tokens: dict[str, dict[str, Any]] = {}

_PROBE_ALLOWED_METHODS = {"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"}
_PROBE_MAX_BODY_BYTES = 65536
_POC_MAX_FILE_BYTES = 16384
_OAST_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"]


class OastTokenRequest(BaseModel):
    label: str = ""


class HttpProbeRequest(BaseModel):
    port: int
    method: str = "GET"
    path: str = "/"
    headers: dict[str, str] = Field(default_factory=dict)
    body: str = ""
    follow_redirects: bool = False


class VerifyFlagRequest(BaseModel):
    flag: str


class MemoryLimitRequest(BaseModel):
    mem_mb: int


class CustomLabRequest(BaseModel):
    slug: str
    compose_yaml: str
    readme_md: str = ""
    description: str = ""


def _require_lab(name: str) -> dict[str, Any]:
    lab = catalog.get_lab(name)
    if not lab:
        raise HTTPException(status_code=404, detail=f"Lab '{name}' not found.")
    return lab


def _get_default_gateway_ip() -> str | None:
    """Read default IPv4 gateway IP from Linux /proc/net/route if available."""
    try:
        with open("/proc/net/route", "r", encoding="utf-8") as f:
            lines = f.read().splitlines()
        for line in lines[1:]:
            fields = line.strip().split()
            if len(fields) >= 3 and fields[1] == "00000000":
                gw_hex = fields[2]
                if len(gw_hex) == 8 and gw_hex != "00000000":
                    return socket.inet_ntoa(struct.pack("=I", int(gw_hex, 16)))
    except Exception:
        pass
    return None


# ------------------------------------------------------------------------------
# 1. OAST Callback Catcher
# ------------------------------------------------------------------------------


@extra_router.post("/api/oast/tokens")
async def create_oast_token(req: OastTokenRequest | None = Body(default=None)):
    label = (req.label if req else "").strip()[:120]
    token = secrets.token_hex(8)
    created_at = datetime.now(UTC).isoformat().replace("+00:00", "Z")
    with _OAST_LOCK:
        _oast_tokens[token] = {"created_at": created_at, "label": label}
    bridge_ip = _get_default_gateway_ip() or "host.docker.internal"
    return {
        "success": True,
        "token": token,
        "url_path": f"/oast/{token}",
        "bridge_ip": bridge_ip,
        "label": label,
        "created_at": created_at,
    }


@extra_router.get("/api/oast/events")
async def get_oast_events(token: str | None = Query(None)):
    with _OAST_LOCK:
        events = list(reversed(_oast_events))
        tokens = dict(_oast_tokens)
    if token:
        events = [ev for ev in events if ev.get("token") == token]
    return {"success": True, "events": events, "tokens": tokens}


@extra_router.delete("/api/oast/events")
async def clear_oast_events():
    with _OAST_LOCK:
        _oast_events.clear()
    return {"success": True}


@extra_router.api_route("/oast/{token}", methods=_OAST_METHODS)
@extra_router.api_route("/oast/{token}/{subpath:path}", methods=_OAST_METHODS)
async def capture_oast_callback(request: Request, token: str, subpath: str = ""):
    raw_body = await request.body()
    body_text = raw_body[:_OAST_MAX_BODY_BYTES].decode("utf-8", errors="replace")
    event_id = secrets.token_hex(6)
    event = {
        "id": event_id,
        "token": token,
        "timestamp": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "method": request.method,
        "path": request.url.path,
        "query": request.url.query,
        "headers": dict(request.headers),
        "client_ip": request.client.host if request.client else "",
        "body": body_text,
        "body_truncated": len(raw_body) > _OAST_MAX_BODY_BYTES,
    }
    with _OAST_LOCK:
        _oast_events.append(event)
    return {"status": "captured", "token": token, "id": event_id}


# ------------------------------------------------------------------------------
# 2. HTTP Micro-Repeater
# ------------------------------------------------------------------------------


@extra_router.post("/api/labs/{name}/http-probe")
async def http_probe_lab(name: str, req: HttpProbeRequest):
    _require_lab(name)

    if not (1 <= req.port <= 65535):
        raise HTTPException(status_code=400, detail="Port must be between 1 and 65535.")

    method = (req.method or "GET").strip().upper()
    if method not in _PROBE_ALLOWED_METHODS:
        raise HTTPException(
            status_code=400, detail=f"Unsupported HTTP method '{method}'."
        )

    raw_path = (req.path or "/").strip()
    path_no_query = raw_path.split("?", 1)[0]
    if (
        any(ch in raw_path for ch in ("\r", "\n", "\x00"))
        or "://" in raw_path
        or raw_path.startswith("//")
        or "@" in path_no_query
    ):
        raise HTTPException(
            status_code=400,
            detail="Invalid probe path; only relative paths on the local lab port are allowed.",
        )
    clean_path = raw_path if raw_path.startswith("/") else f"/{raw_path}"

    target_host, target_port, joined_net = "127.0.0.1", req.port, None
    if os.path.exists("/.dockerenv"):
        # Labs publish on the host's 127.0.0.1, which a container cannot reach:
        # join the lab's network briefly and talk to its container directly.
        target = await _container_probe_target(name, req.port)
        if target:
            target_host, target_port, joined_net = target

    url = f"http://{target_host}:{target_port}{clean_path}"
    start_ts = time.perf_counter()

    try:
        async with httpx.AsyncClient(
            follow_redirects=req.follow_redirects,
            timeout=10.0,
            verify=False,
        ) as client:
            resp = await client.request(
                method=method,
                url=url,
                headers=req.headers or None,
                content=req.body.encode("utf-8") if req.body else None,
            )
        elapsed_ms = round((time.perf_counter() - start_ts) * 1000, 2)
        body_text = resp.content[:_PROBE_MAX_BODY_BYTES].decode(
            "utf-8", errors="replace"
        )
        return {
            "success": True,
            "status_code": resp.status_code,
            "elapsed_ms": elapsed_ms,
            "headers": dict(resp.headers),
            "body": body_text,
            "truncated": len(resp.content) > _PROBE_MAX_BODY_BYTES,
        }
    except httpx.RequestError as exc:
        elapsed_ms = round((time.perf_counter() - start_ts) * 1000, 2)
        return {
            "success": False,
            "error": str(exc),
            "status_code": 0,
            "elapsed_ms": elapsed_ms,
            "headers": {},
            "body": "",
        }
    finally:
        if joined_net:
            # Stay attached and `docker compose down` cannot remove the lab network.
            await docker_manager.run_command(
                ["docker", "network", "disconnect", joined_net, socket.gethostname()],
                timeout=10,
            )


async def _container_probe_target(
    name: str, host_port: int
) -> tuple[str, int, str] | None:
    """(container_ip, container_port, network) for the lab container publishing host_port."""
    info = await docker_manager.inspect_lab_containers(name)
    containers = info.get("containers") or []
    match = next((c for c in containers if host_port in c.get("ports", {})), None)
    container = match or (containers[0] if containers else None)
    if not container:
        return None
    nets = [
        n
        for n in container["networks"]
        if n["name"] not in ("host", "none", "bridge") and n["ip"]
    ]
    if not nets:
        return None
    net = nets[0]
    # ponytail: concurrent probes on one lab share the attach; the first to finish detaches.
    code, out, err = await docker_manager.run_command(
        [
            "docker", "network", "connect",
            # Never let the lab network take over the default route: Docker would
            # move our published port 8800 to it and reset every open connection.
            "--gw-priority", "-1",
            net["name"], socket.gethostname(),
        ],
        timeout=10
    )
    if code != 0 and "already exists" not in (out + err).lower():
        return None
    port = container["ports"].get(host_port, host_port) if match else host_port
    return net["ip"], port, net["name"]


# ------------------------------------------------------------------------------
# 3. PoC Reader & Feature Endpoints
# ------------------------------------------------------------------------------


@extra_router.get("/api/labs/{name}/poc")
async def get_lab_pocs(name: str):
    lab = _require_lab(name)
    abs_root = os.path.realpath(lab["abs_path"])
    files: list[dict[str, Any]] = []

    for item in lab.get("poc_files") or []:
        if isinstance(item, dict):
            rel = item.get("rel_path") or item.get("filename") or ""
            filename = item.get("filename") or os.path.basename(rel)
        else:
            rel = str(item)
            filename = os.path.basename(rel)
        if not rel:
            continue

        candidate = os.path.realpath(os.path.join(abs_root, rel))
        if not candidate.startswith(abs_root + os.sep) or not os.path.isfile(candidate):
            continue

        try:
            size_bytes = os.path.getsize(candidate)
            with open(candidate, "rb") as f:
                raw = f.read(_POC_MAX_FILE_BYTES)
            files.append(
                {
                    "filename": filename,
                    "content": raw.decode("utf-8", errors="replace"),
                    "size_bytes": size_bytes,
                    "truncated": size_bytes > _POC_MAX_FILE_BYTES,
                }
            )
        except OSError:
            continue

    return {"success": True, "files": files}


@extra_router.get("/api/labs/{name}/diff")
async def get_lab_diff(name: str, container: str | None = Query(None)):
    _require_lab(name)
    return await docker_manager.get_container_diff(name, container=container)


@extra_router.get("/api/labs/{name}/file-content")
async def get_lab_file_content(
    name: str,
    path: str = Query(...),
    container: str | None = Query(None),
):
    _require_lab(name)
    return await docker_manager.read_container_file(name, path, container=container)


@extra_router.get("/api/labs/{name}/topology")
async def get_lab_topology(name: str):
    _require_lab(name)
    return await docker_manager.get_lab_topology(name)


@extra_router.get("/api/labs/{name}/diagnose")
async def diagnose_lab(name: str):
    _require_lab(name)
    return await docker_manager.diagnose_lab_failure(name)


@extra_router.post("/api/labs/{name}/verify-flag")
async def verify_lab_flag(name: str, req: VerifyFlagRequest):
    _require_lab(name)
    return await docker_manager.verify_lab_flag(name, req.flag)


@extra_router.post("/api/labs/{name}/memory-limit")
async def set_lab_memory_limit(name: str, req: MemoryLimitRequest):
    _require_lab(name)
    if req.mem_mb < 64:
        raise HTTPException(status_code=400, detail="mem_mb must be at least 64 MB.")
    return await docker_manager.apply_memory_limit(name, req.mem_mb)


@extra_router.get("/api/labs/{name}/guardrails")
async def get_lab_guardrails(name: str):
    _require_lab(name)
    return await docker_manager.check_host_guardrails(name)


@extra_router.get("/api/paths")
async def get_learning_paths():
    return {"success": True, "paths": catalog.get_learning_paths()}


@extra_router.get("/api/tags")
async def get_tags():
    return {"success": True, "tags": catalog.get_all_tags()}


@extra_router.post("/api/catalog/reload")
def reload_catalog():
    res = catalog.reload()
    if isinstance(res, dict):
        return {"success": True, **res}
    return {"success": True, "total": len(catalog.labs)}


@extra_router.post("/api/catalog/custom-lab")
def create_custom_lab(req: CustomLabRequest):
    res = catalog.save_custom_lab(
        req.slug,
        req.compose_yaml,
        req.readme_md,
        description=req.description,
    )
    if isinstance(res, dict) and not res.get("success", True):
        raise HTTPException(
            status_code=400,
            detail=res.get("error", "Failed to save custom lab."),
        )
    return res if isinstance(res, dict) else {"success": True}
