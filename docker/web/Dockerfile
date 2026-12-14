# Agent Persona Hub web UI — static build served by nginx.
# Build context is the repo root (pnpm workspace); see docker-compose.yml.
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
COPY packages/web packages/web

# The API URL is baked into the bundle at build time. Default is the
# relative same-origin "/api": the browser calls the Caddy proxy serving
# this UI (the only published port, :8080), which forwards /api/* to the
# api service — so the UI works from any host that can reach the proxy,
# not just localhost. Override only for a standalone deployment where the
# web origin is served separately from the API (host `pnpm dev` uses
# http://localhost:3001 via packages/web/.env instead; see .env.example).
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN pnpm --filter @agenthub/shared build \
 && pnpm --filter @agenthub/web build

FROM nginx:alpine
COPY docker/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/packages/web/dist /usr/share/nginx/html
EXPOSE 5173
