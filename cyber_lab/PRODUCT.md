# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Solo cybersecurity practitioners, penetration testers, and security learners operating hands-on vulnerability labs on a personal VM or homelab server. Users interact via desktop workstations during extended lab sessions and occasionally check status or control containers from mobile viewports (`390px+`).

## Product Purpose

CyberLab Web Controller provides a fast, 24/7 browser control center for browsing, searching, launching, inspecting, shelling into, and monitoring an 801-lab Docker Compose ecosystem (`Classes/`, `Real_World_Industry_Labs/`, and `tools/`) without memorizing directory paths or typing repetitive CLI commands. Success means going from search or browse to an active container shell or target port link in seconds with zero guesswork about what is running.

## Positioning

Unlike generic Docker dashboards (Portainer, Lazydocker) that treat containers flatly without curriculum/CVE context, or static course portals without live orchestration, CyberLab indexes repository directory structure, parsed CVEs, exposed target ports, README walkthroughs, and Compose definitions into a unified lab workspace backed directly by Docker Engine sockets.

## Operating Context

- **Deployment**: Self-hosted, single-host `docker compose` deployment (`website/docker-compose.yml`, container `cyberlab-web-controller`) binding port `8800` on trusted homelab/VM LAN (`http://192.168.29.227:8800`).
- **Workspace Rituals**: Launching vulnerable targets, copying `./lab start` / `./lab shell` commands, attaching interactive multi-container web shells (`xterm.js`), tailing live streaming container logs, recording per-lab scratchpad notes during exploitation, and monitoring host disk/CPU/RAM usage before bulk cleanup.
- **Data Storage**: Stateless Python/FastAPI backend reading repository manifests + Docker socket directly; cached catalog (`catalog_cache.json`) and browser `localStorage` for pins, recent labs, expanded folders, notes, sort/view preferences, and active UI theme.

## Capabilities and Constraints

- **Confirmed Capabilities**:
  - 801-lab catalog across 3 top-level tracks (`Classes`, `Real_World_Industry_Labs`, `tools`) and 10 canonical categories.
  - Real-time search & filtering by name, CVE ID, port, folder path, Quick Views (`All Labs`, `Running Now`, `Pinned Labs`, `Recently Used`), and `Has CVE`.
  - Streaming lifecycle control (`start`, `stop`, `restart`, `pull`) over WebSockets with live progress/ETA metrics.
  - Multi-container interactive PTY web terminal (`/ws/terminal/{name}?container=...`) and live streaming logs (`/ws/logs/{name}`).
  - Slide-over Inspector Drawer (`Overview & Notes`, `README`, `Compose`) with local scratchpad persistence.
  - Bulk operations (`start`, `stop`, `pull`), Docker telemetry (`docker system df`, `docker stats`), prune, and emergency Stop All.
- **Constraints**:
  - Single-host Docker Compose workflow with no external database and no authentication layer (assumes trusted LAN/VPN access).
  - Runs cleanly on FastAPI + static HTML/Vanilla JS (`website/static/`) + CDN dependencies (`Tailwind`, `IBM Plex Sans`, `JetBrains Mono`, `Lucide`, `xterm.js`, `marked.js`) without a Node build pipeline.
  - CLI scripts (`./lab`, `./lab-tui`) and `website/test_backend.py` contracts must remain intact.

## Brand Commitments

- **Product Name**: CyberLab (Web Controller / Control Center).
- **Operational Tone**: Concise, technical, direct — tool chrome should stay out of the way of container state, CVEs, ports, and shell sessions.

## Evidence on Hand

- Lab catalog & metadata parser: `website/backend/catalog.py` (reads repo `lab` manifest + folder tree + CVE regexes + ports).
- Docker lifecycle & PTY shell backend: `website/backend/docker_manager.py`, `website/backend/terminal.py`, `website/backend/main.py`.
- 23 passing unit/API/WebSocket tests: `website/test_backend.py`.
- Frontend assets: `website/static/index.html`, `website/static/styles.css`, `website/static/app.js`.

## Product Principles

1. **Running state leads visual hierarchy**: Active labs, exposed target ports, and busy task streams stand out immediately against quiet stopped catalog items.
2. **Preserve repository structure without clutter**: Human-readable track labels clarify nested directories while keeping raw paths and CVEs searchable and accessible on demand.
3. **Zero-friction path to target and shell**: Port links open directly against the active VM/host address, and multi-container labs let operators pick or jump straight into any service container shell.
4. **Local-first durability**: Fast, dependency-light static UI backed by Docker Engine state and browser persistence — no external database required.
