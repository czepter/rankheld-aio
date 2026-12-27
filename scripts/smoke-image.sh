#!/bin/sh
# Boots a built image with its own start commands against a throwaway database
# and fails unless the app answers /api/health and the worker writes its
# heartbeat. Usage: scripts/smoke-image.sh <image>
set -eu

image=${1:?usage: scripts/smoke-image.sh <image>}
name="smoke-$$"

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    for c in app worker; do
      echo "--- $c logs ---"
      docker logs --tail 50 "$name-$c" 2>&1 || true
    done
  fi
  docker rm -f -v "$name-app" "$name-worker" "$name-db" "$name-redis" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# Everything shares the database container's network namespace and talks over
# 127.0.0.1: no network to create and no port published on the host.
docker run -d --name "$name-db" \
  -e POSTGRES_USER=app -e POSTGRES_PASSWORD=app -e POSTGRES_DB=app \
  timescale/timescaledb:2.32.3-pg18 >/dev/null
docker run -d --name "$name-redis" --network "container:$name-db" \
  redis:7-alpine >/dev/null

# -h 127.0.0.1: the init server of a fresh volume listens on the socket only.
# wait_for <what> <container> <command...>
wait_for() {
  what=$1 container=$2
  shift 2
  i=0
  until docker exec "$container" "$@" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -ge 90 ] || [ "$(docker inspect -f '{{.State.Running}}' "$container")" != true ]; then
      echo "smoke: $what failed" >&2
      exit 1
    fi
    sleep 2
  done
  echo "smoke: $what ok"
}

wait_for database "$name-db" pg_isready -h 127.0.0.1 -U app -d app

run() {
  container=$1
  shift
  docker run -d --name "$container" --network "container:$name-db" \
    -e DATABASE_URL=postgres://app:app@127.0.0.1:5432/app \
    -e REDIS_URL=redis://127.0.0.1:6379 \
    -e BETTER_AUTH_URL=http://localhost:3000 \
    -e BETTER_AUTH_SECRET=smoke-test-not-a-real-secret-0123456789 \
    "$image" "$@" >/dev/null
}

# The image's default command: migrations, then the server.
run "$name-app"
wait_for app "$name-app" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

# The command the compose files give the worker service.
run "$name-worker" node .output/server/workers/index.mjs
wait_for worker "$name-worker" node -e "const s=require('node:fs').statSync('/tmp/rankheld-worker-heartbeat');process.exit(Date.now()-s.mtimeMs<90000?0:1)"
