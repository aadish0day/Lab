#!/usr/bin/env python3
"""
CyberLab Web Controller API Server
FastAPI application serving REST API, live WebSockets, and frontend assets.
"""

import asyncio
from contextlib import asynccontextmanager
import json
import os
import time
from typing import Optional

from fastapi import FastAPI, HTTPException, Query, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .catalog import catalog
from .docker_manager import docker_manager
from .extra_routes import extra_router
from .terminal import TerminalSession


@asynccontextmanager
async def lifespan(_app: FastAPI):
    async def _ttl_reaper():
        while True:
            try:
                await asyncio.sleep(15)
                await docker_manager.enforce_expired_ttls()
            except asyncio.CancelledError:
                break
            except Exception:
                pass

    task = asyncio.create_task(_ttl_reaper())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="CyberLab Web Controller",
    description="24/7 Web Control Center for CyberLab Docker Environments",
    version="2.6.0",
    lifespan=lifespan,
)

# Enable CORS for local and network access
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(extra_router)

STATIC_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static"
)


class BulkRequest(BaseModel):
    labs: list[str]


class TTLRequest(BaseModel):
    minutes: int


class AttachToolRequest(BaseModel):
    tool: str


class RemoveImageRequest(BaseModel):
    image: str


class RemoveImagesBulkRequest(BaseModel):
    images: list[str]


# ------------------------------------------------------------------------------
# REST API Endpoints
# ------------------------------------------------------------------------------


@app.get("/api/categories")
async def get_categories():
    return {
        "categories": catalog.get_categories_summary(),
        "folder_tree": catalog.get_folder_tree(),
    }


@app.get("/api/tree")
async def get_tree():
    return {"tree": catalog.get_folder_tree()}


@app.get("/api/labs")
async def get_labs(
    category: str | None = None,
    search: str | None = None,
    folder: str | None = None,
    running_only: bool = False,
):
    all_labs = catalog.list_labs(category=category, search=search, folder=folder)
    status_map = await docker_manager.get_labs_status()

    enriched = []
    for lab in all_labs:
        st = status_map.get(
            lab["name"],
            {"running": False, "containers": [], "ports_mapped": [], "count": 0},
        )
        if running_only and not st["running"]:
            continue
        item = dict(lab)
        item["status"] = st
        enriched.append(item)

    return {"total": len(catalog.labs), "filtered": len(enriched), "labs": enriched}


@app.get("/api/labs/{name}")
async def get_lab(name: str):
    lab = catalog.get_lab(name)
    if not lab:
        raise HTTPException(status_code=404, detail=f"Lab '{name}' not found.")
    status_map = await docker_manager.get_labs_status()
    st = status_map.get(
        name, {"running": False, "containers": [], "ports_mapped": [], "count": 0}
    )
    return {**lab, "status": st}


@app.post("/api/labs/{name}/ttl")
async def set_lab_ttl(name: str, req: TTLRequest):
    res = docker_manager.set_lab_ttl(name, req.minutes)
    if not res.get("success"):
        raise HTTPException(status_code=404, detail=res.get("error", "Lab not found"))
    return res


@app.post("/api/labs/{name}/attach-tool")
async def attach_tool(name: str, req: AttachToolRequest):
    res = await docker_manager.attach_tool_to_lab(name, req.tool)
    if not res.get("success"):
        raise HTTPException(
            status_code=400, detail=res.get("error", "Failed to attach tool container")
        )
    return res


@app.post("/api/labs/{name}/{action}")
async def lab_action(name: str, action: str):
    lab = catalog.get_lab(name)
    if not lab:
        raise HTTPException(status_code=404, detail=f"Lab '{name}' not found.")

    if action == "start":
        res = await docker_manager.start_lab(name)
    elif action == "stop":
        res = await docker_manager.stop_lab(name)
    elif action == "restart":
        res = await docker_manager.restart_lab(name)
    elif action == "pull":
        res = await docker_manager.pull_lab(name)
    elif action == "reset":
        res = await docker_manager.reset_lab(name)
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported action '{action}'.")

    return res


@app.get("/api/labs/{name}/preflight")
async def preflight_lab(name: str):
    res = await docker_manager.check_port_conflicts(name)
    if not res.get("success"):
        raise HTTPException(status_code=404, detail=res.get("error", "Lab not found"))
    return res


@app.get("/api/labs/{name}/inspect")
async def inspect_lab(name: str):
    res = await docker_manager.inspect_lab_containers(name)
    if not res.get("success") and "not found" in (res.get("error") or "").lower():
        raise HTTPException(status_code=404, detail=res.get("error", "Lab not found"))
    return res


@app.get("/api/labs/{name}/files")
async def list_lab_files(
    name: str,
    container: Optional[str] = Query(None),
    path: str = Query("/tmp"),
):
    return await docker_manager.list_container_files(name, container=container, path=path)


@app.get("/api/labs/{name}/logs")
async def get_lab_logs(
    name: str,
    lines: int = Query(150, ge=1, le=1000),
    container: Optional[str] = Query(None),
):
    return await docker_manager.get_logs(name, lines=lines, container=container)


@app.get("/api/labs/{name}/compose")
async def get_lab_compose(name: str):
    return docker_manager.get_compose_content(name)


@app.get("/api/labs/{name}/readme")
async def get_lab_readme(name: str):
    return docker_manager.get_readme_content(name)


@app.post("/api/bulk/{action}")
async def bulk_action(action: str, req: BulkRequest):
    if action not in ["start", "stop", "pull"]:
        raise HTTPException(status_code=400, detail=f"Invalid bulk action '{action}'.")

    results = []
    for lab_name in req.labs:
        if action == "start":
            res = await docker_manager.start_lab(lab_name)
        elif action == "stop":
            res = await docker_manager.stop_lab(lab_name)
        elif action == "pull":
            res = await docker_manager.pull_lab(lab_name)
        results.append(
            {
                "name": lab_name,
                "success": res.get("success", False),
                "output": res.get("output", ""),
            }
        )

    return {"action": action, "total": len(req.labs), "results": results}


@app.get("/api/system/stats")
async def get_system_stats(quick: bool = Query(False), force: bool = Query(False)):
    return await docker_manager.get_system_telemetry(quick=quick, force=force)


@app.post("/api/system/stop-all")
async def stop_all_containers():
    return await docker_manager.stop_all_cyberlab()


@app.post("/api/system/prune")
async def prune_docker():
    return await docker_manager.prune_system()


@app.get("/api/system/images")
async def list_system_images():
    return await docker_manager.get_system_images()


@app.post("/api/system/images/remove")
async def remove_system_image(req: RemoveImageRequest):
    res = await docker_manager.remove_system_image(req.image)
    if not res.get("success"):
        raise HTTPException(
            status_code=400,
            detail=res.get("output") or res.get("error") or "Failed to remove image",
        )
    return res


@app.post("/api/system/images/remove-bulk")
async def remove_system_images_bulk(req: RemoveImagesBulkRequest):
    res = await docker_manager.remove_system_images(req.images)
    if res.get("error") and not res.get("removed") and not res.get("failed"):
        raise HTTPException(status_code=400, detail=res["error"])
    return res


# ------------------------------------------------------------------------------
# WebSocket Endpoints
# ------------------------------------------------------------------------------


@app.websocket("/ws/terminal/{name}")
async def websocket_terminal(
    websocket: WebSocket,
    name: str,
    container: str | None = Query(None),
):
    session = TerminalSession(websocket, name, container=container)
    await session.run()


@app.websocket("/ws/logs/{name}")
async def websocket_logs(
    websocket: WebSocket,
    name: str,
    container: Optional[str] = Query(None),
):
    await websocket.accept()
    lab = catalog.get_lab(name)
    if not lab:
        await websocket.send_text(f"Lab '{name}' not found.")
        await websocket.close()
        return

    # Stream logs continuously using docker logs -f (specific container) or docker compose logs -f
    proc = None
    try:
        target_cid = None
        if container and container.strip():
            status_map = await docker_manager.get_labs_status()
            target_cid = docker_manager._resolve_container_ref(
                status_map.get(name, {}), container
            )

        if target_cid:
            proc = await asyncio.create_subprocess_exec(
                "docker",
                "logs",
                "-f",
                "--tail",
                "80",
                target_cid,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        else:
            proc = await asyncio.create_subprocess_exec(
                "docker",
                "compose",
                "logs",
                "-f",
                "--tail",
                "50",
                cwd=lab["abs_path"],
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )

        async def read_stream(stream):
            while True:
                line = await stream.readline()
                if not line:
                    break
                await websocket.send_text(line.decode("utf-8", errors="replace"))

        await asyncio.gather(read_stream(proc.stdout), read_stream(proc.stderr))
    except Exception:
        pass
    finally:
        if proc:
            try:
                proc.terminate()
            except Exception:
                pass
        try:
            await websocket.close()
        except Exception:
            pass


@app.websocket("/ws/task/{name}/{action}")
async def websocket_task(websocket: WebSocket, name: str, action: str):
    """
    Stream live docker compose progress (--progress=json) and log output
    for start, stop, restart, pull, and reset actions.
    """
    await websocket.accept()
    lab = catalog.get_lab(name)
    if not lab:
        await websocket.send_json(
            {"type": "error", "message": f"Lab '{name}' not found."}
        )
        await websocket.close()
        return

    if action not in ["start", "stop", "restart", "pull", "reset"]:
        await websocket.send_json(
            {"type": "error", "message": f"Invalid action '{action}'."}
        )
        await websocket.close()
        return

    dir_path = lab["abs_path"]
    if not os.path.isdir(dir_path):
        await websocket.send_json(
            {"type": "error", "message": f"Directory '{dir_path}' not found."}
        )
        await websocket.close()
        return

    if not docker_manager.find_compose_file(dir_path):
        await websocket.send_json(
            {"type": "error", "message": "No docker-compose file found."}
        )
        await websocket.close()
        return

    subcmds = {
        "start": ["up", "-d", "--remove-orphans"],
        "stop": ["down"],
        "restart": ["restart"],
        "pull": ["pull"],
        "reset": ["up", "-d", "--remove-orphans"],
    }
    cmd = ["docker", "compose", "--progress=json", *subcmds[action]]

    start_ts = time.time()
    await websocket.send_json(
        {
            "type": "started",
            "lab": name,
            "action": action,
            "command": (
                "docker compose down -v --remove-orphans && " + " ".join(cmd)
                if action == "reset"
                else " ".join(cmd)
            ),
            "ts": start_ts,
        }
    )

    proc = None
    try:
        if action == "reset":
            docker_manager._ttl_deadlines.pop(name, None)
            await websocket.send_json(
                {
                    "type": "log",
                    "line": "Wiping volumes & containers (docker compose down -v --remove-orphans)...",
                    "ts": time.time(),
                }
            )
            code_d, out_d, err_d = await docker_manager.run_command(
                ["docker", "compose", "down", "-v", "--remove-orphans"],
                cwd=dir_path,
                timeout=60,
            )
            for l in (out_d + "\n" + err_d).strip().splitlines():
                if l.strip():
                    await websocket.send_json({"type": "log", "line": l, "ts": time.time()})
            if code_d != 0:
                await websocket.send_json(
                    {
                        "type": "complete",
                        "success": False,
                        "exit_code": code_d,
                        "duration": round(time.time() - start_ts, 2),
                    }
                )
                return

        if action == "stop":
            docker_manager._ttl_deadlines.pop(name, None)

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            cwd=dir_path,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )

        queue: asyncio.Queue = asyncio.Queue()

        async def pump_stream(stream, source_name: str):
            while True:
                line = await stream.readline()
                if not line:
                    break
                text = line.decode("utf-8", errors="replace").strip()
                if text:
                    await queue.put((source_name, text))
            await queue.put((source_name, None))

        t1 = asyncio.create_task(pump_stream(proc.stdout, "stdout"))
        t2 = asyncio.create_task(pump_stream(proc.stderr, "stderr"))

        finished_streams = 0
        while finished_streams < 2:
            _, text = await queue.get()
            if text is None:
                finished_streams += 1
                continue

            now_ts = time.time()
            try:
                parsed = json.loads(text)
                if isinstance(parsed, dict) and (
                    "id" in parsed or "status" in parsed or "text" in parsed
                ):
                    await websocket.send_json(
                        {
                            "type": "progress",
                            "data": parsed,
                            "ts": now_ts,
                        }
                    )
                    continue
            except Exception:
                pass

            await websocket.send_json(
                {
                    "type": "log",
                    "line": text,
                    "ts": now_ts,
                }
            )

        await asyncio.gather(t1, t2)
        exit_code = await proc.wait()
        duration = round(time.time() - start_ts, 2)

        await websocket.send_json(
            {
                "type": "complete",
                "success": exit_code == 0,
                "exit_code": exit_code,
                "duration": duration,
            }
        )
    except Exception as e:
        try:
            await websocket.send_json(
                {
                    "type": "complete",
                    "success": False,
                    "exit_code": 1,
                    "duration": round(time.time() - start_ts, 2),
                    "error": str(e),
                }
            )
        except Exception:
            pass
    finally:
        try:
            await websocket.close()
        except Exception:
            pass


# ------------------------------------------------------------------------------
# Frontend Static Files
# ------------------------------------------------------------------------------

if os.path.isdir(STATIC_DIR):
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
async def serve_index():
    index_path = os.path.join(STATIC_DIR, "index.html")
    if os.path.isfile(index_path):
        return FileResponse(index_path)
    return {"message": "CyberLab Web Controller API is running. Static files missing."}
