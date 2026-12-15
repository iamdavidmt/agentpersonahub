# Workspaces and scoped assets

A **workspace** is a context and ownership boundary for AI assets: a business,
client, project or department an agent operates within. Personas define
identity, skills define capabilities, and workspaces define context — context
stays separate from persona/skill definitions and is never copied into them.

## Implementation plan (as built)

Mapping to the existing architecture (`RegistryService` over memory/DynamoDB
persistence, Hono REST, MCP server with a per-connection username):

1. **Shared types** (`@agenthub/shared`): `Workspace`, `WorkspaceKnowledgeDocument`,
   `AssetScope` (`'global' | 'workspace'`), clone provenance
   (`sourceAssetId`, `sourceVersion`, `clonedAt`) on the asset types
   (`Agent` = persona, `Skill`), and the new audit actions.
2. **Registry**: workspace/knowledge CRUD + safe deletion, scope-aware
   list/get/create/update/delete for personas and skills, and cloning
   (deep copy, new id, revision 1, provenance, independent history).
   Every read/write resolves against a *workspace context* — the validated
   active workspace — never a bare client-supplied id alone.
3. **Persistence parity**: the same rules in `store/registry.ts` (in-memory)
   and `store/dynamo.ts` (single-table; legacy items without `scope` read as
   global, so existing installs migrate losslessly).
4. **REST**: `X-Workspace-Id` header establishes the active workspace server-side
   (validated to exist); `/workspaces` CRUD, context and knowledge endpoints,
   `?scopeKind=global|workspace|available` listing filters, and
   `POST /agents/:id/clone` / `POST /skills/:id/clone`.
5. **MCP**: workspace context is part of the connection (`X-Workspace-Id`
   header / `AGENTPERSONAHUB_WORKSPACE_ID` env), plus `get_active_workspace`,
   `select_workspace` (validate and switch context), `list_workspaces`,
   `get_workspace`, workspace CRUD, `get_workspace_context`,
   knowledge tools, and `clone_agent` / `clone_skill` tools. A connection
   in workspace A cannot read workspace B assets or knowledge, even by id.
6. **Web UI**: workspace selector in the nav, a Workspaces section
   (overview, instructions, knowledge, settings), scope labels and filters
   on persona/skill listings, a destination selector on create forms
   (defaults to the active workspace), and Clone-to-workspace actions.

## Scope model

Every persona/skill is either **global** (`scope: 'global'`, no workspace) or
**workspace** (`scope: 'workspace'`, `workspaceId` set, validated). An asset
belongs to exactly one scope; it cannot move between scopes in place — clone
it instead. Listing with no explicit filter returns what's *available* in the
current context: global assets, plus the active workspace's assets when a
workspace is active. There is no auth in Agent Persona Hub (see
`SECURITY.md`): workspace context follows the same self-declared-header
pattern as `X-Username`, validated server-side, so isolation is a logical
context boundary for agents/UI, enforced identically over REST and MCP.

Rules enforced in the registry (hence identically everywhere):

- Create destination: explicit `scope`/`workspaceId` in the payload wins
  (deliberate destination selector), then the active workspace, else global.
  Invalid combinations (`global` + a workspaceId, `workspace` without one,
  unknown workspace) are rejected; a destination naming a different
  workspace than the active context is refused as not-found.
- Reads by id/slug and updates/deletes return not-found/null/false outside
  the owning workspace — assets cannot be guessed across the boundary.
- Content patches cannot move an asset between scopes (clone instead).
- An active workspace id (header/env) is validated to exist before any
  workspace-aware read/write: an unknown or stale id fails explicitly
  (`WORKSPACE_NOT_FOUND`) instead of silently reading as global.
- An exact-workspace listing (`?workspaceId=`, MCP `workspaceId` filter) is
  only served inside that workspace's context; an explicit workspace filter
  or `scopeKind: "workspace"` outside a valid context fails explicitly rather
  than returning an ambiguous empty list.
- Workspace **instructions** are context: workspace reads strip them unless
  the caller is operating in that workspace; `GET /workspaces/:id/context`
  and knowledge reads require the matching context. Knowledge *creation*
  (like cloning) may name an explicit destination from a global context —
  it is a management write, validated to exist.
- Workspace *metadata* (id/name/description/counts) remains listable so
  callers can discover and switch workspaces; `get_active_workspace` reports
  the current context and `select_workspace` validates a switch (a persistent
  stdio session can switch in-process; stateless HTTP should keep sending
  `X-Workspace-Id`). With no accounts there is no per-workspace membership
  to check (see `SECURITY.md`).
- When a workspace is active, list results are workspace-first: workspace
  assets precede global assets, then each group is newest-first.

### Migration

No destructive schema change: existing personas/skills have no `scope`
field and read as **global** everywhere (filtering, snapshots and exports
normalise on read), keeping their ids, slugs, revisions and content.
DynamoDB gains `WORKSPACE` / `WORKSPACE_KNOWLEDGE` items in the same
single table (`db/keys.ts`); the in-memory registry mirrors them.

### Acceptance mapping

Existing installations keep working unchanged (all assets global, plain
listings identical); creating/selecting a workspace scopes new assets;
global assets are discoverable (and cloneable) from inside a workspace;
clones are independent with provenance; context/knowledge delivery and
cross-workspace refusal are covered by registry, REST, MCP (in-memory and
HTTP) and DynamoDB-fake tests under `tests/workspaces/`.

## Cloning

`clone_agent` / `clone_skill` (REST: `POST /agents/:id/clone`,
`POST /skills/:id/clone`) create a genuine independent copy: new id, full
deep-copied content (personas and skills are self-contained records — there
are no shared mutable file references), revision reset to 1 with its own
revision history, and provenance (`sourceAssetId`, `sourceVersion`,
`clonedAt`). Editing a clone never touches the original, and later changes
to the original never silently change a clone. There is no automatic
upstream sync (provenance is kept for a future compare/refresh feature).

## Workspace deletion

Deletion is explicit and never converts assets to global: without
`confirm=true` it is refused; with confirmation but without `cascade=true`
it is refused while the workspace still holds assets or knowledge
(`409 WORKSPACE_NOT_EMPTY` with counts). `confirm=true&cascade=true`
deletes the workspace together with its scoped assets, their revisions and
its knowledge documents.
