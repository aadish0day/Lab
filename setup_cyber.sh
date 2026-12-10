#!/usr/bin/env bash
# ============================================================================
# setup_cyber.sh — Full VM bootstrap for Cyber Lab
# Runs in order:
#   1. cyber_lab/script/sudo.sh         (ensure sudo is installed & user configured)
#   2. install-docker.sh                (install Docker CE + Lazydocker)
#   3. cyber_lab/script/grub-no-wait.sh (skip GRUB boot menu delay)
# ============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${PATH}"

SUDO_SCRIPT="$ROOT_DIR/cyber_lab/script/sudo.sh"
DOCKER_SCRIPT="$ROOT_DIR/install-docker.sh"
GRUB_SCRIPT="$ROOT_DIR/cyber_lab/script/grub-no-wait.sh"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
BOLD='\033[1m'
NC='\033[0m'

log_step() { echo -e "\n${BLUE}${BOLD}==>${NC} ${BOLD}$*${NC}"; }
log_ok()   { echo -e "${GREEN}[✔]${NC} $*"; }
log_warn() { echo -e "${YELLOW}[!]${NC} $*"; }
log_err()  { echo -e "${RED}[✘]${NC} $*" >&2; }

DOCKER_ONLY=0
FORCE_DOCKER=0
GRUB_TIMEOUT=0
TARGET_USER=""

usage() {
    cat <<EOF
Usage: $0 [options]

Options:
  --user <username>   Target user for sudo/docker group setup
  --timeout <sec>     GRUB boot timeout in seconds (default: 0)
  --docker-only       Install Docker without Lazydocker
  --force-docker      Run install-docker.sh even if Docker is already installed
  -h, --help          Show this help message
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --user)
            [ "$#" -ge 2 ] || { log_err "--user requires a value"; exit 1; }
            TARGET_USER="$2"
            shift 2
            ;;
        --timeout)
            [ "$#" -ge 2 ] || { log_err "--timeout requires a value"; exit 1; }
            GRUB_TIMEOUT="$2"
            shift 2
            ;;
        --docker-only)
            DOCKER_ONLY=1
            shift
            ;;
        --force-docker)
            FORCE_DOCKER=1
            shift
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            log_err "Unknown option: $1"
            usage
            exit 1
            ;;
    esac
done

for required in "$SUDO_SCRIPT" "$DOCKER_SCRIPT" "$GRUB_SCRIPT"; do
    if [ ! -f "$required" ]; then
        log_err "Required script not found: $required"
        exit 1
    fi
done

run_as_root() {
    if [ "$(id -u)" -eq 0 ]; then
        "$@"
    else
        sudo "$@"
    fi
}

# ----------------------------------------------------------------------------
# Step 1: Ensure sudo is installed and user is in sudo group / root
# ----------------------------------------------------------------------------
log_step "Step 1/3: Checking and configuring sudo privileges..."
if [ -n "$TARGET_USER" ]; then
    bash "$SUDO_SCRIPT" "$TARGET_USER"
else
    bash "$SUDO_SCRIPT"
fi

# Resolve effective non-root user for docker group verification
EFFECTIVE_USER="${TARGET_USER:-${SUDO_USER:-$(logname 2>/dev/null || id -un)}}"

# ----------------------------------------------------------------------------
# Step 2: Install Docker (+ Lazydocker unless --docker-only)
# ----------------------------------------------------------------------------
log_step "Step 2/3: Installing Docker..."
NEED_DOCKER_INSTALL=0

if [ "$FORCE_DOCKER" -eq 1 ]; then
    NEED_DOCKER_INSTALL=1
elif ! command -v docker >/dev/null 2>&1; then
    NEED_DOCKER_INSTALL=1
elif [ "$DOCKER_ONLY" -eq 0 ] && ! command -v lazydocker >/dev/null 2>&1; then
    NEED_DOCKER_INSTALL=1
fi

if [ "$NEED_DOCKER_INSTALL" -eq 1 ]; then
    DOCKER_ARGS=()
    if [ "$DOCKER_ONLY" -eq 1 ]; then
        DOCKER_ARGS+=(--docker-only)
    fi
    bash "$DOCKER_SCRIPT" "${DOCKER_ARGS[@]}"
else
    log_ok "Docker (and Lazydocker) already installed — skipping install-docker.sh (use --force-docker to reinstall)."
    if [ "$EFFECTIVE_USER" != "root" ] && id "$EFFECTIVE_USER" >/dev/null 2>&1; then
        if getent group docker >/dev/null 2>&1 && ! id -nG "$EFFECTIVE_USER" | grep -qw docker; then
            run_as_root usermod -aG docker "$EFFECTIVE_USER"
            log_ok "Added '${EFFECTIVE_USER}' to 'docker' group."
        fi
    fi
fi

# ----------------------------------------------------------------------------
# Step 3: Configure GRUB boot timeout (no wait by default)
# ----------------------------------------------------------------------------
log_step "Step 3/3: Configuring GRUB boot timeout (${GRUB_TIMEOUT}s)..."
if [ -f /etc/default/grub ]; then
    run_as_root bash "$GRUB_SCRIPT" "$GRUB_TIMEOUT"
else
    log_warn "/etc/default/grub not found; skipping GRUB configuration."
fi

echo ""
echo -e "${GREEN}=====================================================${NC}"
echo -e "${GREEN}${BOLD}✔ Cyber Lab VM setup complete!${NC}"
echo -e "${GREEN}=====================================================${NC}"
echo -e "Next steps:"
echo -e "  1. Log out and back in (or run: ${BOLD}newgrp docker${NC}) if group membership changed."
echo -e "  2. Explore labs: ${BOLD}cd \"$ROOT_DIR/cyber_lab\" && ./lab list${NC}"
