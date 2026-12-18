# Agent Persona Hub — single-container image (Quick Start).
#
# One image carrying the whole stack, no Caddy and no separate database
# container (see issue #22): Hono serves the prebuilt web UI plus the REST
# API and MCP endpoint on :8080, and DynamoDB Local runs internally
# against the /data volume. Run it with e.g.:
#
#   docker run -d --name agent-persona-hub -p 8080:8080 \
#     -v persona-data:/data ghcr.io/iamdavidmt/agentpersonahub:latest
#
# The multi-container images (docker/api, docker/web, docker/caddy) are no
# longer published; they remain for local from-source compose builds. Build
# context is the repo root (pnpm workspace); see docker-compose.yml.
FROM node:26-bookworm-slim AS builder
RUN npm install -g pnpm@9.14.4
WORKDIR /app

# Manifests first so the install layer caches independently of source changes.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/api/package.json packages/api/package.json
COPY packages/web/package.json packages/web/package.json
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/api packages/api
COPY packages/web packages/web

# Shared must build first (the API and web import its dist). Compile the API
# with tsc directly: the package `build` script also bundles a Lambda zip
# (scripts/bundle.js, needs `zip`), which this container does not need.
RUN pnpm --filter @agenthub/shared build \
 && pnpm --filter @agenthub/api exec tsc -p tsconfig.build.json \
 && pnpm --filter @agenthub/api deploy --prod /prod/api

# The web bundle calls the API same-origin under /api (the API serves it
# there — see WEB_DIST_DIR handling in packages/api/src/app.ts), so the UI
# works from any host that can reach the published port, not just localhost.
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN pnpm --filter @agenthub/web build

# DynamoDB Local, copied into the runner below. The pin matches
# docker-compose.yml; the Java jar + native libs are architecture-specific,
# so Buildx pulls the variant matching the target platform.
FROM amazon/dynamodb-local:1.18.0 AS dynamodb-local

FROM node:26-bookworm-slim AS runner
# Java runs DynamoDB Local; everything else (readiness probes, healthcheck)
# goes through Node, so no curl/wget is needed.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-17-jre-headless \
 && rm -rf /var/lib/apt/lists/*

# Version baked in by the publish workflow (release tag on main, sha-<commit> on PRs);
# empty for local builds, where the API falls back to the package version.
# Deployment marker tells the web UI footer which update instructions fit.
ARG AGENTPERSONAHUB_VERSION=
ENV NODE_ENV=production \
    STORAGE=dynamo \
    DYNAMODB_ENDPOINT=http://127.0.0.1:8000 \
    PORT=8080 \
    WEB_DIST_DIR=/app/web-dist \
    AGENTPERSONAHUB_DATA_DIR=/data \
    AGENTPERSONAHUB_DEPLOYMENT=single \
    AGENTPERSONAHUB_VERSION=$AGENTPERSONAHUB_VERSION
WORKDIR /app

COPY --from=builder /prod/api ./
COPY --from=builder /app/packages/web/dist ./web-dist
COPY --from=dynamodb-local /home/dynamodblocal /opt/dynamodblocal
COPY docker/single/entrypoint.sh /usr/local/bin/agentpersonahub-entrypoint
RUN chmod +x /usr/local/bin/agentpersonahub-entrypoint \
 && mkdir -p /data \
 && chown node:node /data /opt/dynamodblocal

# DynamoDB Local's data files live here; mount a volume to persist them
# across container recreation (the entrypoint chowns a fresh volume).
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=6 --start-period=40s \
  CMD ["node", "-e", "const p = process.env.PORT || 8080; fetch(`http://127.0.0.1:${p}/health`).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
ENTRYPOINT ["/usr/local/bin/agentpersonahub-entrypoint"]
