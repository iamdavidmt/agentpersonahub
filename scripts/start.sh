#!/bin/sh
# One-line startup: the whole stack in Docker (DynamoDB :8000, API/MCP
# :3001, web :5173). Usage (from the repo root, after a one-time
# `pnpm install` for the host-side tooling):  pnpm start
# Ctrl+C stops the containers. Data persists in the dynamodb-data volume;
# `docker compose down -v` wipes it.
set -e
cd "$(dirname "$0")/.."

echo "Building and starting all services in Docker (web :5173, API/MCP :3001, DynamoDB :8000) — Ctrl+C to stop."
exec docker compose up --build
