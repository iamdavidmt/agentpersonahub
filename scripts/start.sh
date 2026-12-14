#!/bin/sh
# One-line startup: the whole stack in Docker (Caddy :8080 → web/API/MCP
# internal, DynamoDB :8000). Usage (from the repo root, after a one-time
# `pnpm install` for the host-side tooling):  pnpm start
# Ctrl+C stops the containers. Data persists in the dynamodb-data volume;
# `docker compose down -v` wipes it.
set -e
cd "$(dirname "$0")/.."

echo "Building and starting all services in Docker (Caddy proxy on :8080 — web UI, API and MCP — DynamoDB :8000) — Ctrl+C to stop."
exec docker compose up --build
