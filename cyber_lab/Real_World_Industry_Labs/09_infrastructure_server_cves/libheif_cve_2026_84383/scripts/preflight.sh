#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
ACK_REQUIRED=I_UNDERSTAND_THIS_IS_AN_ISOLATED_LAB

fail() {
  printf '[preflight] ERROR: %s\n' "$*" >&2
  exit 1
}

[[ ${LAB_ACK:-} == "$ACK_REQUIRED" ]] || fail \
  "set LAB_ACK=$ACK_REQUIRED before running the lab"

command -v docker >/dev/null 2>&1 || fail "docker is required"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required"

server=$(docker info --format '{{.OSType}}/{{.Architecture}}' 2>/dev/null) || \
  fail "cannot reach the Docker daemon"
[[ $server == linux/x86_64 || $server == linux/amd64 ]] || fail \
  "validated runtime is native Linux x86_64; Docker server reports $server"

if docker compose --project-directory "$ROOT" -f "$ROOT/compose.yaml" config \
  | grep -Eq '^[[:space:]]+published:'; then
  fail "compose configuration publishes a host port"
fi

(cd "$ROOT" && sha256sum -c SHA256SUMS)
printf '[preflight] Docker=%s; fixtures and internal-network boundary verified\n' "$server"
