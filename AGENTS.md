# Agent Persona Hub — agent/contributor guide

Self-hosted registry for AI personas and reusable skills: Vue web UI +
Hono REST API + MCP server (Streamable HTTP and stdio), storage in
DynamoDB (Local in Docker) or in-memory. Read `README.md` first, then
`CONTRIBUTING.md`, `SECURITY.md`, and `docs/personas.md` /
`docs/persona-spec.md` for the persona format.

## Commands

```sh
pnpm install                       # Node 26+ (see .nvmrc), pnpm 9.14.4
pnpm build                         # turbo: shared + api + web builds
pnpm test                          # turbo: api + web test suites
pnpm lint                          # eslint (api + web), must be clean
pnpm dev                           # host dev servers (needs DynamoDB Local)
docker compose up -d dynamodb      # DynamoDB Local on :8000 only
docker compose up --build          # full stack in Docker (Caddy on :8080; web/api internal-only)
STORAGE=memory pnpm --filter @agenthub/api dev   # API only, no database
```

## Layout

- `packages/shared` — types, constants, persona model and the portable
  bundle format. This is the format source of truth; `docs/persona-spec.md`
  describes it.
- `packages/api` — REST handlers, DynamoDB (`store/dynamo.ts`) and
  in-memory (`store/registry.ts`) registries, MCP server (`mcp/server.ts`).
- `packages/web` — Vue 3 + Vite UI.
- `docker/`, `docker-compose.yml` — container builds and local stack.

## Conventions

- **Conventional Commits** for commit and PR titles (`feat:`, `fix:`,
  `docs:`, `chore:`, `ci:`…).
- **`main` is protected**: no direct pushes. Work on a branch, open a
  PR, wait for the `build-test-lint` check, then merge.
- **Tests first** for new features (Red → Green → Refactor). Cover
  store, handlers, identity/audit behaviour and MCP tools as applicable.
- **No authentication — by design.** Callers self-declare a username
  (`X-Username`); it is attribution/audit only and grants no
  permissions. Do not add auth, accounts, or visibility concepts
  without an issue discussion first. See `SECURITY.md`.
- Update docs (`README.md`, `docs/`) whenever behaviour or formats
  change. Persona format changes live in `packages/shared` and must
  keep both implementations (Markdown + JSON manifest) in sync.
- Prefer deleting code and using existing helpers/deps over adding new
  abstractions or dependencies.
