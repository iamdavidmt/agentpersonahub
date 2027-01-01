# Agent Persona Hub

[![CI](https://github.com/iamdavidmt/agentpersonahub/actions/workflows/ci.yml/badge.svg)](https://github.com/iamdavidmt/agentpersonahub/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/iamdavidmt/agentpersonahub)](LICENSE)

**Create once. Manage centrally. Distribute everywhere.**

A self-hosted registry for creating, managing, versioning and
distributing AI personas and reusable skills.

> **Current focus (local-first):** the app runs locally against DynamoDB
> Local (docker), and exposes an MCP server that agents can connect to.
> There are no user accounts: callers identify themselves with a
> self-declared username that is recorded in an audit log of every change
> (attribution only — see [SECURITY.md](SECURITY.md) before exposing an
> instance to a network you don't trust). The same DynamoDB single-table
> design runs locally and in AWS.

## Screenshots

| ![Home page](docs/screenshots/home.png) | ![Persona list](docs/screenshots/personas.png) |
|---|---|
| ![Persona profile](docs/screenshots/persona-detail.png) | ![Integrate via MCP](docs/screenshots/integrate.png) |

Screenshots use mock data (three personas and three skills created
through the REST API against an empty in-memory registry).

## Quick start: a single Docker container

No clone, no build, no Node — one published image runs the whole stack:
the web UI (served by the API itself), the REST API, MCP, and DynamoDB
Local internal to the container, persisting to the `/data` volume:

```sh
docker run -d \
  --name agent-persona-hub \
  -p 8080:8080 \
  -v persona-data:/data \
  ghcr.io/iamdavidmt/agentpersonahub:latest
```

Then open <http://localhost:8080> (web UI; REST under `/api`), check
<http://localhost:8080/health> (also at `/api/health`), and point your
agent at the MCP endpoint <http://localhost:8080/mcp> — or give it
<http://localhost:8080/llms.txt> for full connection instructions. Data
persists in the `persona-data` volume across container restarts and
recreation (delete the volume to wipe it; the first start creates the
table and installs only the bootstrap getting-started skill, otherwise
starting empty). The web UI calls the API same-origin, so it also works
when opened from another machine via this host's LAN IP/hostname on
`:8080` — no rebuild with a host-specific API URL is needed.

### Advanced: the multi-container stack (compose file)

Prefer separate containers? The split `api`/`web`/`caddy` images are no
longer published — the multi-container stack is built from source with
the repo's `docker-compose.yml` instead (see
[Run from source](#run-from-source-local) below): `docker compose up
--build` (or `pnpm start`) runs DynamoDB Local + API + web behind the
Caddy proxy, giving the same `:8080` URLs as above with Caddy as the
single published entry point. Data persists in the `dynamodb-data`
volume (`docker compose down -v` wipes it; the app starts empty the
first time, apart from the bootstrap skill).

**Lightest option (agents/MCP only, no web UI):** build just the API
image from source and run it with the in-memory registry — nothing else
to run, data resets on restart:

```sh
docker build -f docker/api/Dockerfile -t agentpersonahub-api:local .
docker run -d --name agent-persona-hub-api -p 3001:3001 -e STORAGE=memory \
  agentpersonahub-api:local
# MCP: http://localhost:3001/mcp   Instructions: http://localhost:3001/llms.txt
```

## Updating

The version you're running is shown in the web UI footer (next to
“Create once…”), with a **How to update** link beside it that shows the
right commands for how your instance was deployed — or check it directly:
`GET /version` returns `{ "version": "…", "deployment": "single"|"compose"|"host" }`
(also under `/api/version` in Docker) and `/health` includes the version.

Updates always run on the Docker host: the app can't update itself from
inside the container. Your data lives in a volume (`persona-data` /
`dynamodb-data`), which none of the commands below touch.

**Single-container image (Quick Start):** pull the new image, then stop and
recreate the container with it. Simply restarting the container does *not*
apply the new image — restart reuses the old one:

```sh
docker pull ghcr.io/iamdavidmt/agentpersonahub:latest
docker stop agent-persona-hub && docker rm agent-persona-hub
docker run -d --name agent-persona-hub -p 8080:8080 \
  -v persona-data:/data ghcr.io/iamdavidmt/agentpersonahub:latest
```

Reuse whatever container name, ports, and volume your instance was
originally started with. To pin a specific release instead of `:latest`,
substitute its version tag (e.g. `:0.1.0`) for `:latest` in both places.

**Compose stack (built from source** — the split api/web/caddy images are
no longer published): pull the latest code and rebuild/recreate:

```sh
git pull
docker compose up -d --build
```

**Host dev:** `git pull && pnpm install && pnpm dev` (see “Run from
source” below).

## Run from source (local)

Prerequisites: Docker (with the Compose plugin). Node 26+/pnpm 9+ are
only needed for host-side development (see below).

A single command builds and starts the whole stack in Docker — web UI,
API/MCP, and DynamoDB Local (`pnpm install` first is only needed for
host-side development below):

```sh
pnpm start     # docker compose up --build (the whole stack)
```

Equivalently, by hand: `docker compose up --build`. Stop with Ctrl+C, or
`docker compose down` in detached mode.

To build the single-container image from source instead (web UI served
by the API itself, DynamoDB Local inside the container on `/data`):

```sh
docker build -f docker/single/Dockerfile -t agentpersonahub:local .
docker run -d --name agent-persona-hub -p 8080:8080 \
  -v persona-data:/data agentpersonahub:local
```

The compose services live in the root `docker-compose.yml` (Dockerfiles in
`docker/api/`, `docker/web/` and `docker/caddy/`; only Caddy publishes a host port — `:8080` — while web
`:5173` and api `:3001` stay on the internal Docker network. The web
bundle is built with `VITE_API_URL=/api`, so the browser calls the API
same-origin via Caddy, which strips the `/api` prefix before proxying to
the API's root-mounted routes). Data persists in the `dynamodb-data` volume. On
first start the API creates the `agenthub` table (single-table schema in
`packages/api/src/db/keys.ts`) and starts **empty** of personas and demo
skills — only the bootstrap getting-started skill is installed;
restarts reuse existing data. To wipe everything:
delete the table (or `docker compose down -v`) and restart.

Prefer the hot-reloading host dev servers? Start only the database with
`docker compose up -d dynamodb`, then `pnpm dev` on the host.

Both Docker setups (single container, or the compose stack via Caddy)
give you the same published port and paths:

| Service | URL |
|---|---|
| Web UI | http://localhost:8080/ |
| API (REST) | http://localhost:8080/api/… (e.g. `http://localhost:8080/api/personas`, the persona collection's legacy path) |
| API health | http://localhost:8080/health (also `/api/health`) |
| **MCP server** | **http://localhost:8080/mcp** (Streamable HTTP; also `/api/mcp`) |

The REST/API paths in the tables below are relative to the API root
(`/personas` — the legacy path for the persona collection — `/mcp`, …): under
Docker prefix them with `/api` (or use the root `/mcp`, `/health`,
`/llms.txt` aliases both Docker setups also serve). Host dev
(`pnpm dev`, no Caddy/Docker) is unchanged: web UI on
http://localhost:5173, API/MCP directly on http://localhost:3001
(e.g. http://localhost:3001/mcp).

No Docker handy? Run just the API with the in-memory registry instead
(starts empty; data resets on restart; no web UI):

```sh
STORAGE=memory pnpm --filter @agenthub/api dev
```

Local mode specifics:

- **DynamoDB Local storage.** Personas/skills live in DynamoDB Local
  (`packages/api/src/store/dynamo.ts`, single-table design from
  `db/keys.ts`) and survive API restarts. If DynamoDB Local is not running
  the API exits with a hint; use `STORAGE=memory` for an empty in-memory
  registry (`store/registry.ts`) with no database at all. (Demo seed content
  exists only as a test fixture via `createSeededRegistry`; local dev starts
  with no personas or demo skills — only the bootstrap getting-started skill
  is installed at startup, so the handle in the setup instructions resolves
  on a fresh instance.)
- **No accounts — username identity.** Callers declare a username with the
  `X-Username` header (REST and HTTP MCP; `AGENTPERSONAHUB_USERNAME` env for
  stdio MCP — the legacy `AGENTHUB_USERNAME` name is still accepted as a
  fallback; default `anonymous`). The web UI sends the name from its “Acting as”
  field (stored in localStorage, default `localdev`). Items are stamped with
  their creator username and every mutation is appended to the audit log
  (`GET /audit`, web UI at `/audit`) under the caller username. It is
  attribution only. Workspace scope (`X-Workspace-Id`, validated
  server-side) additionally confines each caller to global assets plus
  its active workspace's — see [`docs/workspaces.md`](docs/workspaces.md).

Run services individually:

```sh
pnpm --filter @agenthub/api dev        # API + MCP on :3001 (watch mode)
pnpm --filter @agenthub/api local      # API + MCP on :3001 (no watch)
pnpm --filter @agenthub/web dev        # Web UI on :5173
pnpm --filter @agenthub/api mcp:stdio  # MCP over stdio (spawned by agent harnesses)
```

All configuration variables (`STORAGE`, `DYNAMODB_*`, `PORT`,
`WEB_ORIGIN`, `WEB_DIST_DIR`, `AGENTPERSONAHUB_USERNAME`, `RATE_LIMIT_*`, `VITE_API_URL`) are
listed with defaults in `packages/api/.env.example` and
`packages/web/.env.example`.

## MCP server

Personas and MCP clients connect to Agent Persona Hub over **Streamable HTTP**:

```
http://localhost:8080/mcp
```

(that's the Docker/Caddy stack; host dev servers instead serve MCP
directly at `http://localhost:3001/mcp` — and `/api/mcp` works too behind
Caddy.)

Tools exposed:

| Tool | Description |
|---|---|
| `list_persona_records` | Personas (or `scope: "mine"` for yours), with optional search/tag/category |
| `get_persona_record` | Read one persona by `id`, or creator `username` + `slug` |
| `create_persona` | Create a persona stamped with the caller username as creator |
| `update_persona` | Update a persona (content-changing saves bump `revision` and snapshot it; audit-logged) |
| `delete_persona` | Delete a persona (audit-logged) |
| `get_persona_bundle` | Export a persona as a portable persona bundle |
| `import_persona_bundle` | Create a persona from a portable persona bundle |
| `list_personas` | Persona distribution list (category/tag/author filters) |
| `search_personas` | Search personas by name/description/role/tags/expertise |
| `get_persona` | Read one canonical persona (optional `revision`) |
| `get_persona_file` | Read one file from a persona bundle (e.g. adapter output) |
| `get_persona_bundle` | Export a persona bundle (`universal`, `opencode`, `openclaw` or `kilo`) |
| `list_skills` | Skills (or `scope: "mine"`), with search/tag/category |
| `get_skill` | Read one skill by `id`, or creator `username` + `slug` (`compact: true` returns `fileManifest` without file payloads) |
| `list_skill_files` | List package file metadata (`path`, `encoding`, `mimeType`, `size`, `hash`) for a skill |
| `get_skill_file` | Fetch a single file (`SKILL.md` or relative path, text or `base64` binary) at a revision |
| `create_skill` | Create a reusable skill stamped with the caller username as creator (`files` adds package files) |
| `update_skill` | Update a skill (versioned on save, like personas; audit-logged; `files` replaces package files) |
| `delete_skill` | Delete a skill (audit-logged) |
| `export_skill_bundle` | Export a skill as `SKILL.md` + `manifest.json` + package files |
| `import_skill_bundle` | Create a skill from a portable bundle files map |
| `clone_persona` / `clone_skill` | Clone a global asset into a workspace as an independent copy (with `sourceAssetId`/`sourceVersion`/`clonedAt` provenance) |
| `list_workspaces`, `get_workspace`, `create_workspace`, `update_workspace`, `delete_workspace` | Manage workspaces (deletion needs `confirm`, plus `cascade` while non-empty) |
| `get_active_workspace` / `select_workspace` | Discover the current workspace context, or validate and switch to another workspace (stdio session; HTTP selection applies to the current request — use `X-Workspace-Id` for persistence) |
| `get_workspace_context` | The active workspace's instructions — only inside that workspace |

Skills can include full Agent Skills-compatible packages (arbitrary safe
relative paths for text `utf8` and binary `base64` files alongside
`SKILL.md`) via `files: [{path, content, encoding?}]` on
`create_skill`/`update_skill`; `get_skill` returns them (or pass
`compact: true` + `list_skill_files` / `get_skill_file` for progressive
disclosure). The New/Edit skill form in the web UI provides a hierarchical
package explorer/editor, and the skill detail page previews or downloads
files and portable ZIPs. See
[docs/personas.md](docs/personas.md#skill-supporting-documents) for paths,
limits and the portable bundle format.

**Persona instructions:** `GET /llms.txt` on the API serves plain-text
instructions an AI agent can follow to connect and use this MCP server.
As its first step after connecting, llms.txt (like the MCP server's
initialize instructions and the `get_started` prompt) tells the agent to
read the official **Using Agent Persona Hub** skill — handle
`agentpersonahub/using-agent-persona-hub` — by calling
`get_skill` with that username/slug. Local startup installs that skill
(`ensureAgentHubMcpSkill`) on an otherwise empty registry — a fresh
instance has no personas or skills yet apart from it, and empty
`list_persona_records`/`list_skills` results are expected, not an error. If
`get_skill` still reports the skill not found (e.g. an older server),
llms.txt tells the agent to continue with the llms.txt instructions
directly as the fallback instead of stopping. Give your agent the **full**
llms.txt URL for whichever host it
can reach: `http://localhost:8080/llms.txt` only when the agent runs on this
same machine (host dev servers: `http://localhost:3001/llms.txt`); over a LAN use this machine's IP (e.g.
`http://192.168.1.42:8080/llms.txt`, MCP at `…:8080/mcp`); when deployed use
your public host (`https://your-host/llms.txt`). The home page's MCP section
has a **Custom host** field that builds these full URLs (and a ready-to-paste
client config) for you, and llms.txt itself prints both full URLs explicitly.

Personas are also exposed as read-only MCP resources
(`personas://catalog`, `personas://<slug>/manifest|persona|identity|personality|audience|instructions`)
and prompts (`get_started`, `load_persona`) — see
[`docs/persona-spec.md`](docs/persona-spec.md#6-mcp-distribution).
Skills are also exposed via the official MCP Skills extension
(`io.modelcontextprotocol/skills`: `skills/list`, `skills/get`, and
`resources/read` on `skill://<username>/<slug>/SKILL.md` and supporting file
URIs), alongside automatic persona and skill discovery instructions in
`agentpersonahub/using-agent-persona-hub`, MCP `instructions`, and `llms.txt`.

Everything created through MCP is immediately visible in the web UI and REST
API (same registry), and vice versa.

**Workspaces:** personas and skills are either **global** (the shared
library) or scoped to one **workspace** (a business/project context). A
connection's active workspace (`X-Workspace-Id` header over HTTP MCP/REST,
`AGENTPERSONAHUB_WORKSPACE_ID` over stdio) confines discovery and reads to
global assets plus that workspace's — never another workspace's, even by id —
and `get_active_workspace` / `select_workspace` make workspace context
discoverable and switchable. `get_workspace_context` delivers its instructions
only inside it. Cloning a global asset into a workspace (`clone_persona` /
`clone_skill`) makes an independent, editable copy; there is no automatic
sync back. See [`docs/workspaces.md`](docs/workspaces.md).

### Example MCP client configuration

For OpenCode v2, add a **remote** server to `opencode.jsonc` (or run
`opencode mcp add agent-persona-hub --url http://localhost:8080/mcp --header 'X-Username=your-username'`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "agent-persona-hub": {
        "type": "remote",
        "url": "http://localhost:8080/mcp",
        "headers": { "X-Username": "your-username" }
      }
    }
  }
}
```

Other MCP clients use their own config shape — the full URL and
`X-Username` header are the reusable parts. `GET /llms.txt` prints a
client-ready example and the web UI’s Integrate page builds one from any
reachable host.

stdio is available for a local source checkout (Node 26+, `pnpm install`),
not for the published single-container image. Storage follows
`STORAGE`/`DYNAMODB_ENDPOINT`; with neither set each spawned process gets
its own empty in-memory registry. Prefer the HTTP endpoint when the dev
server is running, or set `DYNAMODB_ENDPOINT=http://localhost:8000` to
share the local database. In OpenCode v2:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "agent-persona-hub": {
        "type": "local",
        "command": ["pnpm", "--filter", "@agenthub/api", "mcp:stdio"],
        "cwd": "/absolute/path/to/agenthub",
        "environment": { "AGENTPERSONAHUB_USERNAME": "your-username" }
      }
    }
  }
}
```

### Try it with curl

Against the Docker stack (host dev servers: substitute `:3001` for `:8080`):

```sh
# tools/list
curl -s http://localhost:8080/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'

# list personas
curl -s http://localhost:8080/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_persona_records","arguments":{}}}'
```

An automated end-to-end test (`packages/api/tests/mcp/http.test.ts`) connects
a real MCP client over HTTP, creates a persona through MCP, and asserts it is
visible over REST.

## REST API (local)

Paths below are relative to the API root. In the Docker stack address
them as `http://localhost:8080/api/<path>` (Caddy strips `/api`); in host
dev use `http://localhost:3001/<path>`.

| Endpoint | Description |
|---|---|
| `GET /` | Service info (including MCP path and username/workspace headers) |
| `GET /health` | `{ "status": "ok", "version": "…" }` |
| `GET /version` | Running version + deployment mode (`single`/`compose`/`host`) — shown in the web UI footer |
| `GET /llms.txt` | PersonaRecord-readable MCP setup instructions with full URLs derived from the request host |
| `GET /personas?search=&tag=&category=&scopeKind=global\|workspace\|available&username=&workspaceId=` | Global personas by default, plus the active workspace's when `X-Workspace-Id` is set; `username=` filters by creator |
| `GET /personas?scope=mine` | Personas created by the caller's `X-Username` |
| `GET /personas/:username/:slug` | Persona detail (latest revision) |
| `GET /personas/:username/:slug/:revisionRef` | Persona at a referenced revision: `latest` or a revision number (e.g. `/2`, `/v2`) |
| `GET /personas/:id/revisions` | Persona revision history — one snapshot per content-changing save (any caller) |
| `GET /personas/:id/persona/export?format=bundle\|markdown\|manifest\|manifest-yaml\|zip\|opencode\|openclaw\|kilo&revision=latest\|<n>` | Export the portable persona bundle at a referenced revision |
| `POST /personas` | Create persona (creator = `X-Username`) |
| `POST /personas/import` | Create a persona from a persona bundle (`{files}`, `{markdown}` or `{manifest}`) |
| `PUT /personas/:id` / `DELETE /personas/:id` | Update/delete a persona (any caller; audit-logged) |
| `GET /skills?search=&tag=&category=&scopeKind=global\|workspace\|available&username=&workspaceId=` | Global skills by default, plus the active workspace's when `X-Workspace-Id` is set; `username=` filters by creator |
| `GET /skills?scope=mine` | Skills created by the caller's `X-Username` |
| `GET /skills/:username/:slug` | Skill detail (latest revision) |
| `GET /skills/:username/:slug/:revisionRef` | Skill at a referenced revision (`latest`, `/2`, `/v2`) |
| `GET /skills/:id/revisions` | Skill revision history (any caller) |
| `GET /skills/:id/export?format=json\|zip\|markdown&portable=true` | Export the portable skill bundle (`SKILL.md`, optional manifest, and package files) |
| `GET /skills/:id/files` / `GET\|PUT\|DELETE /skills/:id/files/*` | List, download, upload/update, or delete individual package files |
| `POST /skills` | Create skill (creator = `X-Username`; `files` adds package files) |
| `POST /skills/import` | Create a skill from a portable JSON bundle (`{files}`) or ZIP upload |
| `POST /skills/import/github` | Snapshot-import a skill package from a public GitHub repo/subdirectory |
| `PUT /skills/:id` / `DELETE /skills/:id` | Update/delete a skill (any caller; audit-logged) |
| `POST /personas/:id/clone` / `POST /skills/:id/clone` | Clone a persona/skill into a workspace (`{workspaceId, name?}`) as an independent copy with provenance; workspace assets stay in their own workspace |
| `GET/POST /workspaces`, `GET/PUT/DELETE /workspaces/:id` | Workspace CRUD (delete needs `?confirm=true`, plus `&cascade=true` while non-empty) |
| `GET /workspaces/:id/overview` | A workspace's own personas and skills with counts |
| `GET /workspaces/:id/context` | Instructions — only with `X-Workspace-Id: :id` |
| `GET /audit?username=&entityType=persona\|skill\|workspace&limit=` | Audit log: who (username) created/updated/deleted what, newest first |
| `POST /mcp` | MCP Streamable HTTP endpoint |

An item may carry an optional `licence` (`MIT`, `Apache-2.0`, `GPL-3.0`,
`CC-BY-4.0`, `CC-BY-SA-4.0`, `CC0-1.0`) as metadata — there is no publish
step and no released versions.

**Every content-changing save is versioned**: personas and skills carry a
`revision` number (1 on creation, bumped by any save via UI or MCP that
changes content) with an immutable snapshot per revision, listed at
`GET /personas/:id/revisions` / `GET /skills/:id/revisions` (any caller).
Reference the revision you want with a trailing `/latest` or `/<number>`
segment on the web/REST detail URLs (the detail pages have a revision
picker; bare URLs mean latest), `?revision=` on persona export, or the
optional MCP `revision` argument on the `get_*` tools.
Every create/update/delete is also appended to the audit log under the
caller's username (`GET /audit`).

## Personas

A **persona** is who it serves, and how it thinks, behaves
and communicates — deliberately separate from skills (what it can do),
tools/MCP (what it can access) and any harness (where it runs). Personas have
structured optional sections (identity, role, purpose, personality,
**audience**, communication, expertise, values, decision-making, behaviour,
boundaries, collaboration, examples); personality and expertise are distinct
sections. The legacy flat persona fields are still accepted and migrated
automatically.

Personas are portable: export produces `persona.md` (YAML frontmatter +
Markdown sections, the human/agent-readable entry point) plus a
machine-readable `manifest.json` (universal exports also include
`manifest.yaml`, per-section fragments and adapter files). Import
accepts either file (manifest wins when both are present) and creates
a persona without losing structure.
The Personas page (`/personas`) is the main persona surface: browse all personas,
switch to **Mine** (`/personas?filter=mine`) to manage personas created with your
username (edit/export/delete with confirmation, plus **+ New persona** and
**Import persona**), and use `/personas/new` to create one. The legacy
`/my-personas` and `/my-agents` routes redirect to the Personas page. Persona profiles present
the persona as scannable cards with sticky section navigation, a header with
avatar/username/revision/licence, an **Edit Persona** editor page (per-section
save), and a **Source** tab showing the actual `persona.md`/`manifest.json`.
See [`docs/personas.md`](docs/personas.md) for the format, assessment and
remaining limitations (notably: no LLM-assisted generation wired up yet —
the structured sections are the seam for it).

## Repository layout

```
packages/
  shared/   Types + constants (licences, categories) shared by api/web
  api/      Hono.js API: REST handlers, DynamoDB (`store/dynamo.ts`) and
            in-memory (`store/registry.ts`) registries behind one async
            `Registry` interface (selected by `store/factory.ts`),
            identity (X-Username) + rate-limit middleware, MCP server + stdio entry
  web/      Vue 3 + Vite UI (shadcn-vue styling, Tailwind)
docker/     Dockerfiles for the split API/web/Caddy images (see
            docker-compose.yml; Caddy is the reverse proxy on the single
            published :8080 port there) and `single/` — the one-container
            Quick Start image (Hono-served web UI + internal DynamoDB
            Local on /data, no Caddy)
docs/       Persona format, distribution spec and design system
scripts/    start.sh — `pnpm start`, the whole stack in Docker
.github/    CI (build/test/lint) and Docker image publishing workflows
```

## Tests

```sh
pnpm test    # turbo: shared build + api + web test suites
```

`pnpm lint` must pass too (`eslint src tests` in api/web). See
[CONTRIBUTING.md](CONTRIBUTING.md) for development conventions. Tests
mock DynamoDB, exercise `DynamoRegistry` against a fake document
client, and also connect a real MCP client over HTTP.

Optional live check against DynamoDB Local (creates and deletes its own
table):

```sh
docker compose up -d dynamodb
DYNAMODB_INTEGRATION=1 DYNAMODB_ENDPOINT=http://localhost:8000 \
  pnpm --filter @agenthub/api exec vitest run tests/store/dynamo.test.ts
```

## Roadmap notes

- **Deferred (deployed build):** no cloud deployment is shipped — the
  supported run modes are the single-container image, Docker Compose, and
  host dev servers. A Lambda
  entry point exists (`packages/api/src/lambda.ts`, bundled to
  `lambda.zip` by the API build) and selects `DynamoRegistry`
  automatically in AWS; you'd provision a table with the schema in
  `packages/api/src/db/keys.ts` yourself. GitHub Actions CI and Docker
  image publishing live in `.github/workflows/`. Every push to `main`
  automatically computes the next SemVer `v*` release tag from
  Conventional Commits since the previous `v*` tag (`BREAKING CHANGE` /
  `!:` → major, `feat:` → minor, otherwise patch), publishes the
  single-container image at the bare repo name tagged with that release
  tag (e.g. `:v0.2.0`), `:<version>`, `:<major>.<minor>`, `:sha-<commit>`,
  and `:latest`, and then cuts the corresponding GitHub release with
  auto-generated notes. The split api/web/caddy images are no longer
  published, though their Dockerfiles remain for local from-source
  compose builds. There is deliberately
  no login system — identity is a self-declared username recorded in
  the audit log (see [SECURITY.md](SECURITY.md)).
- **Local mode trade-off:** with Docker, data persists in DynamoDB Local's
  volume across restarts (delete the volume with
  `docker compose down -v` to reset to an empty registry).
  `STORAGE=memory` keeps the zero-infrastructure in-memory registry,
  which resets on restart.
  Registry listings currently Scan by `entityType` in DynamoDB — fine at
  local/registry scale, revisit with dedicated access patterns (e.g. GSI
  on listing patterns) before it grows.

## Licence

MIT — see [LICENSE](LICENSE).
