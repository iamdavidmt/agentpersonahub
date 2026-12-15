#!/usr/bin/env bash
# Single-container entrypoint: DynamoDB Local (internal) + the API
# (REST + MCP + built web UI, via Hono static serving).
#
# Starts DynamoDB Local against $AGENTPERSONAHUB_DATA_DIR (default /data,
# the mounted volume), waits until it answers, then starts the API and
# owns both processes: whichever exits first brings the container down
# (with its exit code), and TERM/INT are forwarded to both for a graceful
# shutdown.
#
# The entrypoint itself starts as root only so it can chown a fresh data
# volume; both long-running processes then drop to the unprivileged
# "node" user (via runuser when available).
set -euo pipefail

DATA_DIR="${AGENTPERSONAHUB_DATA_DIR:-/data}"
DB_PORT=8000
mkdir -p "$DATA_DIR"

if [ "$(id -u)" = "0" ]; then
  chown -R node:node "$DATA_DIR"
fi

# Command prefix that drops privileges when running as root.
prefix=()
if [ "$(id -u)" = "0" ] && command -v runuser >/dev/null 2>&1; then
  prefix=(runuser -u node --)
fi

pids=()
shutdown() {
  trap - TERM INT
  if [ "${#pids[@]}" -gt 0 ]; then
    kill "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
}
trap 'shutdown; exit 0' TERM INT

# DynamoDB Local: -sharedDb matches the compose service (one shared DB for
# the SDK's dummy local credentials); its data files live in the volume.
(cd /opt/dynamodblocal && exec "${prefix[@]}" java -Xms16m -Xmx256m -jar DynamoDBLocal.jar -sharedDb -dbPath "$DATA_DIR" -port "$DB_PORT") &
db_pid=$!
pids+=("$db_pid")

echo "Waiting for DynamoDB Local on :$DB_PORT ..."
ready=0
for _ in $(seq 1 60); do
  if ! kill -0 "$db_pid" 2>/dev/null; then
    echo "DynamoDB Local exited before becoming ready." >&2
    shutdown
    exit 1
  fi
  # DynamoDB Local answers HTTP 400 on / once up; fetch resolves on any
  # HTTP response, so this only fails while nothing is listening yet.
  if node -e "fetch('http://127.0.0.1:$DB_PORT/').then(() => process.exit(0)).catch(() => process.exit(1))"; then
    ready=1
    break
  fi
  sleep 0.5
done
if [ "$ready" != "1" ]; then
  echo "Timed out waiting for DynamoDB Local." >&2
  shutdown
  exit 1
fi

# STORAGE / DYNAMODB_ENDPOINT / PORT / WEB_DIST_DIR come from the image
# ENV (see Dockerfile); the API creates its table on this first start.
(cd /app && exec "${prefix[@]}" node dist/local.js) &
pids+=("$!")

set +e
wait -n
code=$?
set -e
shutdown
exit "$code"
