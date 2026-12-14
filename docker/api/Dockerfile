# Agent Persona Hub API (REST + MCP) — production image.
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
COPY packages/api packages/api

# Shared must build first (the API imports its dist). Compile the API with
# tsc directly: the package `build` script also bundles a Lambda zip
# (scripts/bundle.js, needs `zip`), which this container does not need.
RUN pnpm --filter @agenthub/shared build \
 && pnpm --filter @agenthub/api exec tsc -p tsconfig.build.json \
 && pnpm --filter @agenthub/api deploy --prod /prod/api

FROM node:26-alpine AS runner
ENV NODE_ENV=production PORT=3001
WORKDIR /app
COPY --from=builder /prod/api ./
USER node
EXPOSE 3001
CMD ["node", "dist/local.js"]
