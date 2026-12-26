# CyberLab Web Controller (24/7 Docker Edition)

Browser-based control center for the CyberLab Docker ecosystem (801 labs across 10 categories), running 24/7 inside Docker via `docker compose`.

## Quick Start (Debian VM)

Run this inside a Debian VM, not on your main machine: the controller holds the
Docker socket, so anyone who can open port 8800 has root on that machine.

Network: use a NAT or host-only network so only the VM's host can reach it
(libvirt/virt-manager `default` works as is; VirtualBox needs a host-only
adapter). Do not use bridged networking, which exposes it to your whole LAN.

```bash
sudo apt update && sudo apt install -y git git-lfs curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER" && newgrp docker

git clone https://github.com/aadish0day/Lab.git
cd Lab/cyber_lab/website
docker compose up -d --build
```

On the host, open `http://<vm-ip>:8800` (`ip -4 addr` in the VM shows the IP).
Use the IP address: hostnames other than `localhost` are rejected.

Some labs publish only on the VM's `127.0.0.1`. Reach those with a tunnel from
the host, for example `ssh -L 8000:127.0.0.1:8000 <user>@<vm-ip>`.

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
