#!/usr/bin/env bash
# Marker-only end-to-end validation for CVE-2026-84383.
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
BASE_COMPOSE=(docker compose --project-directory "$ROOT" -f "$ROOT/compose.yaml")
LAB_COMPOSE=(docker compose --project-directory "$ROOT" -f "$ROOT/compose.yaml" -f "$ROOT/compose.noaslr.yaml")

DISCOURSE_IMAGE=discourse/discourse@sha256:709c40fed5ea6fc8d2945aff57fd9bd4b11629195d1bda03eb3ec55b92e3e44a
VULNERABLE_BASE=libheif-cve-2026-84383-lab:vulnerable
PATCHED_BASE=libheif-cve-2026-84383-lab:patched-1.23.2
VULNERABLE_IMAGE=libheif-cve-2026-84383-lab:deterministic-vulnerable
PATCHED_IMAGE=libheif-cve-2026-84383-lab:deterministic-patched

POC=$ROOT/fixtures/marker-only-cve-2026-84383.heic
BENIGN=$ROOT/fixtures/benign-u16-32x32.heic
MARKER=/tmp/cve-2026-84383-rce-marker
KEY_FILE=/tmp/cve-2026-84383-api-key
RESPONSE=/tmp/cve-2026-84383-http-response.json
KEY_DESCRIPTION="temporary CVE-2026-84383 marker lab key"

APP=

log() {
  printf '[cve-2026-84383] %s\n' "$*"
}

app_id() {
  "${BASE_COMPOSE[@]}" ps -q app
}

refresh_app_id() {
  APP=$(app_id)
  [[ -n $APP ]]
}

wait_healthy() {
  local state attempt
  for ((attempt = 1; attempt <= 240; attempt++)); do
    refresh_app_id || true
    state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$APP" 2>/dev/null || true)
    if [[ $state == healthy ]]; then
      log "app healthy"
      return 0
    fi
    if (( attempt % 12 == 0 )); then
      log "waiting for first-boot migrations (${attempt}/240, state=${state:-missing})"
    fi
    sleep 5
  done
  if [[ -n $APP ]]; then
    docker logs --tail 150 "$APP" || true
  fi
  return 1
}

remove_temporary_key() {
  [[ -n $APP ]] || return 0
  docker inspect "$APP" >/dev/null 2>&1 || return 0
  docker exec --user discourse --workdir /var/www/discourse "$APP" \
    env RAILS_ENV=production TEMP_KEY_DESCRIPTION="$KEY_DESCRIPTION" \
    bundle exec rails runner \
    'ApiKey.where(description: ENV.fetch("TEMP_KEY_DESCRIPTION")).destroy_all' \
    >/dev/null 2>&1 || true
  docker exec "$APP" rm -f "$KEY_FILE" >/dev/null 2>&1 || true
}

cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  set +e
  refresh_app_id >/dev/null 2>&1 || true
  remove_temporary_key
  if [[ -n $APP ]]; then
    docker exec "$APP" rm -f "$MARKER" "$KEY_FILE" "$RESPONSE" \
      /tmp/marker-only-cve-2026-84383.heic /tmp/benign-u16-32x32.heic \
      >/dev/null 2>&1
  fi
  "${LAB_COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1
  log "containers, volumes, temporary key, inputs, and marker removed"
  exit "$rc"
}

trap cleanup EXIT INT TERM

build_images() {
  if [[ ${LAB_REBUILD:-0} == 1 ]] || ! docker image inspect "$VULNERABLE_BASE" >/dev/null 2>&1; then
    log "building vulnerable libheif 1.23.1 application image"
    "${BASE_COMPOSE[@]}" build app
  fi

  if [[ ${LAB_REBUILD:-0} == 1 ]] || ! docker image inspect "$PATCHED_BASE" >/dev/null 2>&1; then
    log "building patched libheif 1.23.2 control image"
    docker build --platform linux/amd64 \
      --build-arg "DISCOURSE_IMAGE=$DISCOURSE_IMAGE" \
      --build-arg "VULNERABLE_IMAGE=$VULNERABLE_BASE" \
      -f "$ROOT/Dockerfile.patched" -t "$PATCHED_BASE" "$ROOT"
  fi

  if [[ ${LAB_REBUILD:-0} == 1 ]] || ! docker image inspect "$VULNERABLE_IMAGE" >/dev/null 2>&1; then
    log "building deterministic vulnerable wrapper"
    NOASLR_BASE_IMAGE=$VULNERABLE_BASE NOASLR_IMAGE=$VULNERABLE_IMAGE \
      "${LAB_COMPOSE[@]}" build app
  fi

  if [[ ${LAB_REBUILD:-0} == 1 ]] || ! docker image inspect "$PATCHED_IMAGE" >/dev/null 2>&1; then
    log "building deterministic patched wrapper"
    NOASLR_BASE_IMAGE=$PATCHED_BASE NOASLR_IMAGE=$PATCHED_IMAGE \
      "${LAB_COMPOSE[@]}" build app
  fi
}

stage_inputs() {
  docker cp "$POC" "$APP":/tmp/marker-only-cve-2026-84383.heic
  docker cp "$BENIGN" "$APP":/tmp/benign-u16-32x32.heic
  docker exec "$APP" chmod 0644 \
    /tmp/marker-only-cve-2026-84383.heic /tmp/benign-u16-32x32.heic
}

create_temporary_key() {
  remove_temporary_key
  docker exec --user discourse --workdir /var/www/discourse "$APP" \
    env RAILS_ENV=production TEMP_KEY_DESCRIPTION="$KEY_DESCRIPTION" \
    bundle exec rails runner \
    'k=ApiKey.create!(user_id: Discourse.system_user.id, created_by_id: Discourse.system_user.id, description: ENV.fetch("TEMP_KEY_DESCRIPTION")); File.open("/tmp/cve-2026-84383-api-key", File::WRONLY|File::CREAT|File::EXCL, 0600) { |f| f.puts k.id; f.puts k.key }' \
    >/dev/null
}

http_upload() {
  local input=$1 filename=$2
  docker exec --user discourse \
    -e UPLOAD_PATH="$input" -e UPLOAD_NAME="$filename" "$APP" sh -c '
      key=$(sed -n 2p /tmp/cve-2026-84383-api-key)
      curl -sS -o /tmp/cve-2026-84383-http-response.json -w "%{http_code}" \
        -H "Api-Key: $key" \
        -F "upload_type=composer" \
        -F "file=@${UPLOAD_PATH};type=image/heic;filename=${UPLOAD_NAME}" \
        http://127.0.0.1/uploads.json
    '
}

assert_marker() {
  local uid contents
  uid=$(docker exec "$APP" stat -c %u "$MARKER")
  contents=$(docker exec "$APP" sed -n 1p "$MARKER")
  [[ $uid == 1000 ]]
  [[ $contents == uid=1000\(discourse\)* ]]
  log "fresh marker uid=$uid: $contents"
}

assert_marker_absent() {
  docker exec "$APP" test ! -e "$MARKER"
}

start_app() {
  local base=$1 image=$2
  NOASLR_BASE_IMAGE=$base NOASLR_IMAGE=$image \
    "${LAB_COMPOSE[@]}" up -d --no-deps --force-recreate app
  wait_healthy
  stage_inputs
  create_temporary_key
}

"$ROOT/scripts/preflight.sh"
build_images
"${BASE_COMPOSE[@]}" up -d db redis

log "starting vulnerable deterministic service"
start_app "$VULNERABLE_BASE" "$VULNERABLE_IMAGE"

for run in 1 2; do
  docker exec "$APP" rm -f "$MARKER" "$RESPONSE"
  assert_marker_absent
  status=$(http_upload /tmp/marker-only-cve-2026-84383.heic "cve-2026-84383-run-${run}.heic")
  [[ $status == 200 ]]
  assert_marker
  log "vulnerable HTTP run $run status=$status"
done
remove_temporary_key

log "starting patched deterministic service"
start_app "$PATCHED_BASE" "$PATCHED_IMAGE"

docker exec "$APP" rm -f "$MARKER" "$RESPONSE"
assert_marker_absent
status=$(http_upload /tmp/marker-only-cve-2026-84383.heic cve-2026-84383-patched.heic)
[[ $status == 422 ]]
assert_marker_absent
log "patched exploit control status=$status marker=absent"

docker exec "$APP" rm -f "$MARKER" "$RESPONSE"
assert_marker_absent
status=$(http_upload /tmp/benign-u16-32x32.heic benign-u16-32x32.heic)
[[ $status == 200 ]]
assert_marker_absent
docker exec "$APP" grep -q '"extension":"jpeg"' "$RESPONSE"
log "patched benign control status=$status marker=absent extension=jpeg"

remove_temporary_key
log "PASS: all marker, patched, and benign HTTP gates passed"
