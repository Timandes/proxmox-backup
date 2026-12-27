#!/usr/bin/env bash
set -euo pipefail
PB_PROJECT_ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
cd "$PB_PROJECT_ROOT"
compose() {
  if [[ -n "${PB_COMPOSE:-}" ]]; then "$PB_COMPOSE" "$@"; else docker compose "$@"; fi
}
node docker/verify-upstream.mjs
compose -f docker/compose.yaml config --quiet
compose -f docker/test-compose.yaml config --quiet
if [[ "${1:-}" != --no-build ]]; then
  node docker/build.mjs --target test -t proxmox-backup:test
  node docker/build.mjs -t proxmox-backup:local
  node docker/build.mjs -f docker/test-pbs.Dockerfile -t proxmox-backup:acceptance-pbs
fi
node docker/check-image.mjs proxmox-backup:local proxmox-backup:test
node docker/check-ca.mjs proxmox-backup:local
node docker/check-init.mjs proxmox-backup:local
node docker/check-bind.mjs proxmox-backup:local
docker run --rm --platform linux/amd64 --init --entrypoint sh proxmox-backup:test \
  -c 'cc -Wall -Wextra -Werror docker/tests/kernel-probe.c -o /tmp/pb-kernel-probe && /tmp/pb-kernel-probe'
docker run --rm --platform linux/amd64 --init --shm-size=256m proxmox-backup:test npm test -- --test-concurrency=1
docker run --rm --platform linux/amd64 --init proxmox-backup:test \
  node scripts/check-proxmox-backup-scheduling.mjs /app
PB_ACCEPTANCE_PROJECT="pb-acceptance-$(date +%s)-$$"
acceptance() { compose -p "$PB_ACCEPTANCE_PROJECT" -f docker/test-compose.yaml "$@"; }
cleanup() {
  local status=$?
  if [[ "$status" != 0 ]]; then
    acceptance logs --no-color --tail=120 pbs app || true
  fi
  acceptance down --volumes --remove-orphans
  exit "$status"
}
trap cleanup EXIT
acceptance up -d --wait --wait-timeout 240 prepare pbs app
acceptance run --rm --no-deps verify
acceptance up -d --no-deps --force-recreate --wait --wait-timeout 240 pbs
acceptance up -d --no-deps --force-recreate --wait --wait-timeout 90 app
acceptance run --rm --no-deps verify --verify-restart
acceptance stop app
PB_APP_ID=$(acceptance ps -a -q app)
test "$(docker inspect --format '{{.State.ExitCode}}' "$PB_APP_ID")" = 0
node docker/verify-upstream.mjs
echo 'PASS standalone Docker acceptance: real PBS backup, restore, scheduling, persistence and clean shutdown'
