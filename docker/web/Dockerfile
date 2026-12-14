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

# The API URL is baked into the bundle at build time. The browser runs on
# the host, so it must reach the API via the host-mapped port (localhost),
# not the compose service name.
ARG VITE_API_URL=http://localhost:3001
ENV VITE_API_URL=$VITE_API_URL
RUN pnpm --filter @agenthub/shared build \
 && pnpm --filter @agenthub/web build

FROM nginx:alpine
COPY docker/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/packages/web/dist /usr/share/nginx/html
EXPOSE 5173
