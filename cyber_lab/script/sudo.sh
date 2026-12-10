#!/usr/bin/env bash
# ============================================================================
# DEBIAN SUDO SETUP & USER CONFIGURATION
# Checks whether sudo is installed and the user is in the sudo/root group.
# Installs sudo if missing, adds the user to the sudo group, fixes PATH, and
# configures a validated /etc/sudoers.d entry. Auto-elevates via sudo or su.
# ============================================================================

set -euo pipefail

# Formatting colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
BOLD='\033[1m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[*]${NC} $*"; }
log_success() { echo -e "${GREEN}[✔]${NC} $*"; }
log_warn() { echo -e "${YELLOW}[!]${NC} $*"; }
log_error() { echo -e "${RED}[✘]${NC} $*"; }

PATH_FIX_FILE="/etc/profile.d/00-default-paths.sh"

is_in_sudo_group() {
    local user="$1"
    id -nG "$user" 2>/dev/null | grep -qwE 'sudo|wheel'
}

# ----------------------------------------------------------------------------
# 1. Pre-check & Elevation (if not running as root)
# ----------------------------------------------------------------------------
CURRENT_UID="$(id -u)"
CALLING_USER="${1:-${SUDO_USER:-$(logname 2>/dev/null || id -un)}}"

if [ "$CURRENT_UID" -ne 0 ]; then
    HAS_SUDO_BIN=0
    IN_SUDO_GROUP=0

    if command -v sudo >/dev/null 2>&1; then
        HAS_SUDO_BIN=1
    else
        log_warn "'sudo' is not installed on this system."
    fi

    if is_in_sudo_group "$CALLING_USER"; then
        IN_SUDO_GROUP=1
    else
        log_warn "User '${CALLING_USER}' is not in the 'sudo' group."
    fi

    # Fast-path: sudo is installed, user is in sudo group, PATH fix exists, and sudo works
    if [ "$HAS_SUDO_BIN" -eq 1 ] && [ "$IN_SUDO_GROUP" -eq 1 ] && [ -f "$PATH_FIX_FILE" ]; then
        if sudo -n true 2>/dev/null || sudo -v 2>/dev/null; then
            log_success "'sudo' is already installed and '${CALLING_USER}' is already configured in 'sudo'."
            exit 0
        fi
    fi

    # If sudo binary exists and current user can already authenticate with sudo, elevate via sudo
    if [ "$HAS_SUDO_BIN" -eq 1 ] && { sudo -n true 2>/dev/null || sudo -v 2>/dev/null; }; then
        exec sudo bash "$0" "$CALLING_USER"
    fi

    echo -e "${YELLOW}${BOLD}Debian root authentication required${NC}"
    if [ "$HAS_SUDO_BIN" -eq 0 ]; then
        echo "'sudo' is not installed yet."
    else
        echo "Sudo is not yet configured for user: ${BOLD}${CALLING_USER}${NC}"
    fi
    echo "Please enter the ${BOLD}root${NC} password to elevate and configure sudo:"
    echo ""

    SCRIPT_PATH="$(readlink -f "$0")"
    exec su - -c "bash '$SCRIPT_PATH' '$CALLING_USER'"
fi

# ----------------------------------------------------------------------------
# 2. Ensure standard sbin paths exist in environment & system profile
# ----------------------------------------------------------------------------
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${PATH}"

if [ ! -f "$PATH_FIX_FILE" ]; then
    log_info "Ensuring /usr/sbin and /sbin are in default system PATH..."
    cat <<'EOF' >"$PATH_FIX_FILE"
# Ensure administrative binaries are in user PATH
case ":$PATH:" in
    *:/usr/local/sbin:*) ;;
    *) export PATH="/usr/local/sbin:$PATH" ;;
esac
case ":$PATH:" in
    *:/usr/sbin:*) ;;
    *) export PATH="/usr/sbin:$PATH" ;;
esac
case ":$PATH:" in
    *:/sbin:*) ;;
    *) export PATH="/sbin:$PATH" ;;
esac
EOF
    chmod 644 "$PATH_FIX_FILE"
    log_success "Configured system PATH in $PATH_FIX_FILE."
fi

# ----------------------------------------------------------------------------
# 3. Install sudo package if missing
# ----------------------------------------------------------------------------
if ! command -v sudo >/dev/null 2>&1; then
    log_info "Installing 'sudo' package via apt..."
    apt-get update -qq
    apt-get install -y sudo
    log_success "'sudo' installed."
else
    log_success "'sudo' is already installed."
fi

# ----------------------------------------------------------------------------
# 4. Determine target user (running as root from here)
# ----------------------------------------------------------------------------
TARGET_USER="${1:-${SUDO_USER:-}}"

if [ -z "$TARGET_USER" ] || [ "$TARGET_USER" = "root" ]; then
    # Try finding the first non-system user (UID >= 1000)
    DETECTED_USER="$(awk -F: '$3 >= 1000 && $3 < 60000 {print $1; exit}' /etc/passwd || true)"
    if [ -n "$DETECTED_USER" ]; then
        TARGET_USER="$DETECTED_USER"
    elif [ -t 0 ]; then
        read -rp "Enter username to add to sudo group (leave blank to keep root only): " TARGET_USER
    fi
fi

if [ -z "$TARGET_USER" ] || [ "$TARGET_USER" = "root" ]; then
    log_success "Running as root and no non-root user specified; root already has full privileges."
    exit 0
fi

if ! id "$TARGET_USER" >/dev/null 2>&1; then
    log_error "User '$TARGET_USER' does not exist."
    exit 1
fi

echo -e "${BLUE}=====================================================${NC}"
echo -e "${BOLD}Configuring Sudo Privileges for: ${GREEN}${TARGET_USER}${NC}"
echo -e "${BLUE}=====================================================${NC}"

# ----------------------------------------------------------------------------
# 5. Check and add user to sudo group
# ----------------------------------------------------------------------------
GROUP_ADDED=0
if is_in_sudo_group "$TARGET_USER"; then
    log_success "'$TARGET_USER' is already a member of the 'sudo' group."
else
    log_info "Adding '$TARGET_USER' to 'sudo' group..."
    usermod -aG sudo "$TARGET_USER"
    GROUP_ADDED=1
    log_success "'$TARGET_USER' added to 'sudo' group."
fi

# ----------------------------------------------------------------------------
# 6. Configure sudoers entry
# ----------------------------------------------------------------------------
SUDOERS_FILE="/etc/sudoers.d/99-${TARGET_USER}"
TMP_FILE="$(mktemp)"
cat <<EOF >"$TMP_FILE"
# Sudo privileges for ${TARGET_USER} configured by sudo.sh
${TARGET_USER} ALL=(ALL:ALL) ALL
EOF
chmod 440 "$TMP_FILE"

if [ -f "$SUDOERS_FILE" ] && cmp -s "$TMP_FILE" "$SUDOERS_FILE"; then
    rm -f "$TMP_FILE"
    log_success "Sudoers entry $SUDOERS_FILE is already up to date."
else
    log_info "Setting up sudoers configuration in $SUDOERS_FILE..."
    if visudo -cf "$TMP_FILE" >/dev/null 2>&1; then
        cp "$TMP_FILE" "$SUDOERS_FILE"
        chmod 440 "$SUDOERS_FILE"
        rm -f "$TMP_FILE"
        log_success "Sudoers permissions configured and verified."
    else
        rm -f "$TMP_FILE"
        log_error "Validation of sudoers configuration failed. Aborting sudoers file change."
        exit 1
    fi
fi

# ----------------------------------------------------------------------------
# 7. Verification and Next Steps
# ----------------------------------------------------------------------------
if sudo -l -U "$TARGET_USER" >/dev/null 2>&1; then
    log_success "Verified sudo privileges for '${TARGET_USER}'."
else
    log_warn "Could not verify sudo privileges via 'sudo -l -U ${TARGET_USER}'."
fi

echo ""
echo -e "${GREEN}=====================================================${NC}"
echo -e "${GREEN}${BOLD}✔ Sudo setup completed successfully!${NC}"
echo -e "${GREEN}=====================================================${NC}"
echo ""
echo -e "User ${BOLD}${TARGET_USER}${NC} now has full sudo permissions."

if [ "$GROUP_ADDED" -eq 1 ]; then
    echo ""
    echo -e "${YELLOW}Important:${NC} Group changes take effect on your next login session."
    echo -e "To use sudo ${BOLD}immediately${NC} in your current terminal without logging out, run:"
    echo ""
    echo -e "   ${BOLD}newgrp sudo${NC}"
    echo -e "   or"
    echo -e "   ${BOLD}su - ${TARGET_USER}${NC}"
    echo ""
fi
