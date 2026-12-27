#!/usr/bin/env bash
set -euo pipefail
PB_LOCAL_ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
cd "$PB_LOCAL_ROOT"
compose() {
  if [[ -n "${PB_COMPOSE:-}" ]]; then "$PB_COMPOSE" "$@"; else docker compose "$@"; fi
}
local_stack() {
  compose -p "${PB_LOCAL_PROJECT:-pb-local-development}" -f docker/test-compose.yaml -f docker/local-compose.yaml "$@"
}
case "${1:-up}" in
  up|verify)
    test "$(docker version --format '{{.Server.Arch}}')" = amd64 || {
      echo 'Full application requires an x86_64 Linux Docker host. On Apple Silicon select a complete x86 Linux VM through DOCKER_HOST.' >&2
      exit 1
    }
    if [[ "${1:-up}" = up ]]; then
      node docker/verify-upstream.mjs
      local_stack up -d --wait --wait-timeout 240 prepare pbs app
      echo "Application on Docker host: http://127.0.0.1:${PB_LOCAL_PORT:-4173}/app/proxmox-backup/"
      echo 'Use verify to run synthetic backup/restore/scheduling/deletion acceptance and initialize example tasks.'
    else
      if ! local_stack run --rm --no-deps --entrypoint sh verify -c 'test -f /fixture/results/receipt.json'; then
        local_stack run --rm --no-deps verify
      fi
      local_stack up -d --no-deps --force-recreate --wait --wait-timeout 240 pbs
      local_stack up -d --no-deps --force-recreate --wait --wait-timeout 90 app
      local_stack run --rm --no-deps verify --verify-restart
    fi
    ;;
  down) local_stack down --remove-orphans ;;
  logs) local_stack logs --tail=100 app pbs ;;
  *) echo 'Usage: bash docker/local.sh [up|verify|down|logs]' >&2; exit 2 ;;
esac
