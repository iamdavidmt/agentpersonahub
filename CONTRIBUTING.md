# Contributing

Thanks for your interest in Agent Persona Hub.

## Setup

Prerequisites: Docker (with the Compose plugin) and Node 26+/pnpm 9+
(`.nvmrc` pins the Node version; `package.json`'s `packageManager`
field pins pnpm 9.14.4 — install it with `npm i -g pnpm@9.14.4`, as
Node 26 no longer bundles corepack).

```sh
pnpm install
docker compose up -d dynamodb   # DynamoDB Local on :8000 (optional —
                                # STORAGE=memory needs no database)
pnpm dev                        # API/MCP on :3001, web UI on :5173
```

Or run the whole stack in Docker: `docker compose up --build`
(Caddy on :8080 — web UI, API and MCP; see
[README.md](README.md#quick-start-a-single-docker-container)).

## Checks

```sh
pnpm build   # shared + api + web builds
pnpm test    # turbo: shared build + api + web test suites
pnpm lint    # eslint (api + web)
```

CI (`.github/workflows/ci.yml`) runs all three on every push and pull
request. Please make sure they pass before opening a PR.

## Development notes

- New features: write failing tests first (Red → Green → Refactor),
  covering the store, handlers, identity/audit behaviour and MCP tools
  as applicable. Tests mock DynamoDB and also connect a real MCP client
  over HTTP.
- Keep it small: prefer deleting code over adding it, and use what's
  already in the repo (helpers, the shared package, the standard
  library) before reaching for a new dependency.
- Persona/skill format changes live in `packages/shared` and must keep
  `docs/personas.md` and `docs/persona-spec.md` accurate.

## Pull requests

Open an issue first for anything larger than a small fix. Keep PRs
focused, describe what changed and how you verified it (test commands
run), and update docs when behaviour changes.
