# CyberLab Web Controller (24/7 Docker Edition)

Browser-based control center for the CyberLab Docker ecosystem (801 labs across 10 categories), running 24/7 inside Docker via `docker compose`.

## Quick Start

```bash
cd website
docker compose up -d --build
```

Open your browser:
- **Remote / VM**: `http://<VM-IP>:8800` (e.g. `http://192.168.29.227:8800`)
- **Local**: `http://localhost:8800`

## Managing the Container

```bash
# Check status
docker compose ps

# View logs
docker compose logs -f

# Stop
docker compose down

# Rebuild & restart after changes
docker compose up -d --build
```

## Running Tests

```bash
docker compose exec cyberlab-web python test_backend.py
```

## Features

- **801 Labs Catalog**: Browse 10 categories or search by name, CVE, port, or keyword.
- **Full Lab Lifecycle**: Start (`docker compose up -d`), Stop, Restart, and Pull.
- **Interactive Web Shell**: In-browser terminal (`xterm.js`) attached directly to running lab containers.
- **Live Logs & Config Viewer**: Stream container logs, view `docker-compose.yml`, and read `README.md`.
- **Dynamic Port Links**: Automatically resolves target ports against the current host/VM IP.
- **Bulk Operations & System Telemetry**: Batch start/stop/pull, `docker system df`, live CPU/RAM stats, and one-click Stop All.
