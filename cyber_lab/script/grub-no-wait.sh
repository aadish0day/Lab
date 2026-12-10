#!/usr/bin/env bash
# Configure GRUB to boot immediately without waiting at the boot menu.

set -euo pipefail

GRUB_DEFAULT="/etc/default/grub"
TIMEOUT_SECONDS="${1:-0}"

if [[ ! "$TIMEOUT_SECONDS" =~ ^[0-9]+$ ]]; then
  echo "Usage: $0 [timeout_seconds]" >&2
  echo "Error: timeout_seconds must be a non-negative integer (got '$TIMEOUT_SECONDS')." >&2
  exit 1
fi

if [[ $EUID -ne 0 ]]; then
  echo "Error: run this script as root (e.g., sudo $0)." >&2
  exit 1
fi

if [[ ! -f "$GRUB_DEFAULT" ]]; then
  echo "Error: $GRUB_DEFAULT not found." >&2
  exit 1
fi

BACKUP_PATH="${GRUB_DEFAULT}.bak.$(date +%Y%m%d%H%M%S)"
cp "$GRUB_DEFAULT" "$BACKUP_PATH"
echo "Backed up $GRUB_DEFAULT to $BACKUP_PATH"

set_grub_var() {
  local key="$1"
  local value="$2"

  if grep -Eq "^#?${key}=" "$GRUB_DEFAULT"; then
    sed -i -E "s|^#?${key}=.*|${key}=${value}|" "$GRUB_DEFAULT"
  else
    printf '\n%s=%s\n' "$key" "$value" >> "$GRUB_DEFAULT"
  fi
}

TIMEOUT_STYLE="menu"
if [[ "$TIMEOUT_SECONDS" -eq 0 ]]; then
  TIMEOUT_STYLE="hidden"
fi

# Skip menu wait on both normal boots and after an unclean shutdown.
set_grub_var "GRUB_TIMEOUT_STYLE" "$TIMEOUT_STYLE"
set_grub_var "GRUB_TIMEOUT" "$TIMEOUT_SECONDS"
set_grub_var "GRUB_RECORDFAIL_TIMEOUT" "$TIMEOUT_SECONDS"

if command -v update-grub >/dev/null 2>&1; then
  update-grub
elif command -v grub-mkconfig >/dev/null 2>&1; then
  grub-mkconfig -o /boot/grub/grub.cfg
elif command -v grub2-mkconfig >/dev/null 2>&1; then
  if [[ -f /boot/grub2/grub.cfg ]]; then
    grub2-mkconfig -o /boot/grub2/grub.cfg
  else
    echo "Error: grub2-mkconfig found, but /boot/grub2/grub.cfg does not exist." >&2
    exit 1
  fi
else
  echo "Error: no GRUB config generator found (update-grub, grub-mkconfig, grub2-mkconfig)." >&2
  exit 1
fi

echo "GRUB updated: timeout=${TIMEOUT_SECONDS}s, style=${TIMEOUT_STYLE}."
