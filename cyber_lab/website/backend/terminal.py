#!/usr/bin/env python3
"""
CyberLab In-Browser Interactive Terminal Bridge
Uses Linux PTY (openpty/fork) and FastAPI WebSockets to pipe an interactive
shell (/bin/bash or /bin/sh) directly to/from any running lab container.
Supports terminal resize, signals, and graceful cleanup.
"""

import asyncio
import fcntl
import logging
import os
import pty
import struct
import termios

from fastapi import WebSocket, WebSocketDisconnect

from .catalog import catalog
from .docker_manager import docker_manager

logger = logging.getLogger("cyberlab.terminal")


class TerminalSession:
    def __init__(
        self, websocket: WebSocket, lab_name: str, container: str | None = None
    ):
        self.ws = websocket
        self.lab_name = lab_name
        self.container = (
            container  # Optional: specific container name or ID to shell into
        )
        self.master_fd: int | None = None
        self.proc: asyncio.subprocess.Process | None = None

    async def run(self):
        await self.ws.accept()
        lab = catalog.get_lab(self.lab_name)
        if not lab:
            await self.ws.send_text(
                f"\r\n[!] Lab '{self.lab_name}' not found in catalog.\r\n"
            )
            await self.ws.close()
            return

        # Check if container is running
        status_map = await docker_manager.get_labs_status()
        lab_status = status_map.get(self.lab_name, {})
        if not lab_status.get("running"):
            await self.ws.send_text(
                f"\r\n[!] Lab '{self.lab_name}' is currently stopped. Please start the lab first.\r\n"
            )
            await self.ws.close()
            return

        container_ids = lab_status.get("container_ids", [])
        if not container_ids:
            await self.ws.send_text(
                "\r\n[!] No active container found for this lab.\r\n"
            )
            await self.ws.close()
            return

        # Multi-container resolution: if a specific container name/ID is requested, find it
        target_container = container_ids[0]
        if self.container and self.container.strip():
            requested = self.container.strip()
            matched = None
            # Try exact or prefix match on container IDs
            for cid in container_ids:
                if cid == requested or cid.startswith(requested):
                    matched = cid
                    break
            # Try matching by container name (exact, suffix, or substring)
            if not matched:
                containers_info = lab_status.get("containers", [])
                for idx, info in enumerate(containers_info):
                    cname = (
                        info.get("name", "") if isinstance(info, dict) else str(info)
                    )
                    if (
                        cname == requested
                        or cname.endswith(f"-{requested}")
                        or cname.endswith(f"_{requested}")
                        or requested in cname
                    ):
                        matched = (
                            container_ids[idx] if idx < len(container_ids) else cname
                        )
                        break
            if matched:
                target_container = matched
            else:
                await self.ws.send_text(
                    f"\r\n[!] Container '{requested}' not found for lab '{self.lab_name}'. "
                    f"Available: {container_ids}\r\n"
                )
                await self.ws.close()
                return
        logger.info(
            "Attaching interactive PTY shell to container: %s", target_container
        )

        # Distroless images ship no shell; say so instead of leaking the OCI error.
        code, out, err = await docker_manager.run_command(
            ["docker", "exec", target_container, "/bin/sh", "-c", ":"], timeout=10
        )
        if code != 0 and "no such file" in (out + err).lower():
            await self.ws.send_text(
                "\r\n[!] This container has no shell (distroless image). "
                "Use 'Attach & Shell' in the lab details to reach it from a tools container.\r\n"
            )
            await self.ws.close()
            return

        # Open pseudo-terminal
        master_fd, slave_fd = pty.openpty()
        self.master_fd = master_fd

        # Set default window size (80 cols, 24 rows)
        self.set_window_size(80, 24)

        # Exec bash inside container, fallback to sh
        exec_cmd = [
            "docker",
            "exec",
            "-it",
            "-e",
            "TERM=xterm-256color",
            target_container,
            "/bin/sh",
            "-c",
            "if [ -x /bin/bash ]; then exec /bin/bash; else exec /bin/sh; fi",
        ]

        try:
            self.proc = await asyncio.create_subprocess_exec(
                *exec_cmd,
                stdin=slave_fd,
                stdout=slave_fd,
                stderr=slave_fd,
                preexec_fn=os.setsid,
            )
            # Slave FD is inherited by subprocess, close in parent
            os.close(slave_fd)
        except Exception as e:
            os.close(slave_fd)
            os.close(master_fd)
            await self.ws.send_text(f"\r\n[!] Failed to spawn container shell: {e}\r\n")
            await self.ws.close()
            return

        # Read loop from PTY to WebSocket and WebSocket to PTY
        read_task = asyncio.create_task(self.pty_to_ws())
        write_task = asyncio.create_task(self.ws_to_pty())

        done, pending = await asyncio.wait(
            [read_task, write_task], return_when=asyncio.FIRST_COMPLETED
        )

        for task in pending:
            task.cancel()

        self.cleanup()

    def set_window_size(self, cols: int, rows: int):
        if self.master_fd is not None:
            try:
                winsize = struct.pack("HHHH", rows, cols, 0, 0)
                fcntl.ioctl(self.master_fd, termios.TIOCSWINSZ, winsize)
            except Exception as e:
                logger.debug("Failed to set window size: %s", e)

    async def pty_to_ws(self):
        """Read output from container PTY and forward to browser WebSocket."""
        loop = asyncio.get_event_loop()
        while True:
            try:
                data = await loop.run_in_executor(None, self._read_master)
                if not data:
                    break
                await self.ws.send_bytes(data)
            except Exception:
                break

    def _read_master(self) -> bytes:
        if self.master_fd is None:
            return b""
        try:
            return os.read(self.master_fd, 4096)
        except (OSError, ValueError):
            return b""

    async def ws_to_pty(self):
        """Receive input from browser WebSocket and write into container PTY."""
        while True:
            try:
                message = await self.ws.receive()
                if message.get("text"):
                    text = message["text"]
                    # Check for resize control JSON
                    if text.startswith('{"type":"resize"'):
                        import json

                        try:
                            msg = json.loads(text)
                            self.set_window_size(
                                msg.get("cols", 80), msg.get("rows", 24)
                            )
                            continue
                        except Exception:
                            pass
                    if self.master_fd is not None:
                        os.write(self.master_fd, text.encode("utf-8"))
                elif message.get("bytes"):
                    if self.master_fd is not None:
                        os.write(self.master_fd, message["bytes"])
            except WebSocketDisconnect:
                break
            except Exception:
                break

    def cleanup(self):
        if self.master_fd is not None:
            try:
                os.close(self.master_fd)
            except Exception:
                pass
            self.master_fd = None

        if self.proc is not None:
            try:
                self.proc.terminate()
            except Exception:
                pass
            self.proc = None
