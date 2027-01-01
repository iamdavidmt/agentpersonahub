import { AGENTHUB_MCP_SKILL } from '@agenthub/shared'

/**
 * Persona-facing instructions for using Agent Persona Hub over MCP, served at
 * GET /llms.txt. The MCP URL is derived from the request Host so the same
 * text is correct locally and when deployed.
 */
export function llmsText(origin: string): string {
  const mcpUrl = `${origin}/mcp`
  const llmsUrl = `${origin}/llms.txt`
  return `# Agent Persona Hub — instructions for AI agents

Agent Persona Hub is a self-hosted registry of portable AI agent personas and reusable skills — the central source of truth your harnesses distribute from.
Connect to this MCP server (Streamable HTTP) and use its tools — that is the
whole integration. There are no accounts, passwords or permissions.

## Connect

MCP endpoint (full URL): ${mcpUrl}
These instructions (llms.txt, full URL): ${llmsUrl}

Use a host that is reachable from the machine running your agent:
"localhost" only works when your agent runs on the same machine as this
server. Over a home/office network use this machine's LAN address, e.g.
http://192.168.1.42:8080/mcp (both Docker stacks; host dev servers
use :3001 instead). When deployed, use your public https host,
e.g. https://your-public-host/mcp. If you fetched this text through a
non-localhost host, that host is the right one to put in your config.

OpenCode v2 MCP configuration (other clients use their own config shape —
the full URL and X-Username header are the reusable parts):

\`\`\`jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "agent-persona-hub": {
        "type": "remote",
        "url": "${mcpUrl}",
        "headers": { "X-Username": "your-username" }
      }
    }
  }
}
\`\`\`

If your client already has the Agent Persona Hub MCP tools available in this session
(get_persona_record, list_persona_records, get_persona_bundle, …), just use them directly —
don't set up a second connection. The config above is only for clients that
haven't connected yet.

## Identity: declare a username

There are no user accounts. You identify yourself with a self-declared
username, sent as the \`X-Username\` header on the MCP connection (or the
AGENTPERSONAHUB_USERNAME environment variable over stdio; default "anonymous").
Items you create are stamped with that username as creator, and every
change you make is recorded in the audit log (GET /audit) under it. Pick a
stable username and use it consistently — it is attribution only, not a
credential, and it grants no permissions: anyone can read and change any
item, with the change audit-logged under the caller's username.

## First step after connecting: check for the getting-started skill

A fresh instance starts empty — no personas or skills yet, apart from the
getting-started skill below (installed at startup). Empty list results
(\`list_persona_records\` / \`list_skills\` returning nothing) are expected on a new
instance, not an error: continue, and create the first persona or skill with
\`create_persona\` / \`create_skill\` when your task needs one.

As soon as this MCP connection is established, check for the official
getting-started skill before doing other work:

- Call \`get_skill\` with username "${AGENTHUB_MCP_SKILL.username}" and slug
  "${AGENTHUB_MCP_SKILL.slug}" ("${AGENTHUB_MCP_SKILL.name}", handle
  ${AGENTHUB_MCP_SKILL.username}/${AGENTHUB_MCP_SKILL.slug}).
- Follow its instructions for the rest of your Agent Persona Hub work.
- If get_skill reports the skill is not found (for example an older server,
  or a fresh instance whose skill was removed), do not stop or retry:
  continue with these llms.txt instructions directly — they summarise the
  same rules. Everything below still applies.

## Automatic discovery on user tasks

Do not wait for the user to mention Agent Persona Hub. Whenever a user
requests a task:

1. Assess whether a specialised persona or skill could improve the task.
   If your connection has an active workspace (\`get_active_workspace\`),
   check \`get_workspace_context\` and any workspace-scoped personas/skills.
2. Discover relevant skills with \`list_skills\` (or the MCP Skills
   extension \`skills/list\`) and relevant personas with
   \`search_personas\` / \`list_personas\`.
3. Select only the most relevant results — do not load all available
   skills or activate irrelevant capabilities.
4. Retrieve full instructions with \`get_skill\` (or \`skills/get\` +
   \`resources/read\`) and \`get_persona\` / \`load_persona\`, then apply them.
5. If no relevant capability exists, proceed normally, and avoid repeatedly
   searching for the same task within the same conversation unless context
   changes.

## Workspaces: global vs workspace-scoped assets

Personas and skills are either **global** (the shared library, available
everywhere) or **workspace**-scoped to exactly one workspace (a business,
client, project or department context). Your connection may carry an active
workspace — the \`X-Workspace-Id\` header over HTTP, or
\`AGENTPERSONAHUB_WORKSPACE_ID\` over stdio. Call
\`get_active_workspace\` to see which context you are in; use
\`select_workspace\` (or set \`X-Workspace-Id\` on a stateless HTTP connection)
to switch to a workspace:

- Operating globally (no active workspace): you see global assets only, and
  receive no workspace instructions. \`get_active_workspace\` reports
  \`activeWorkspaceId: null\`; treat that as the signal to select a
  workspace before workspace-scoped work.
- Operating in a workspace: you see global assets plus that workspace's
  assets, and \`get_workspace_context\` returns its instructions. You can
  never read another workspace's assets or instructions, even by guessing
  ids/slugs — the server confines every tool call to your connection's
  context.
- New personas/skills default to your active workspace (global when there
  is none); pass \`scope\`/\`workspaceId\` to create_persona/create_skill only
  to deliberately choose another valid destination.
- To customise a global asset for a workspace, clone it:
  \`clone_persona\` / \`clone_skill\` (destination defaults to your active
  workspace) create an independent copy with \`sourceAssetId\`,
  \`sourceVersion\` and \`clonedAt\` provenance. Edit the clone freely —
  the global original is untouched, and later global changes do **not**
  flow into existing clones (there is no automatic sync).
- \`select_workspace\` validates the destination and returns its instructions
  (and switches the current stdio MCP session to it). For
  stateless HTTP MCP, set the \`X-Workspace-Id\` header on every request for a
  persistent connection context; a tool-based selection applies only to that
  request.
- Workspace context is separate from persona/skill definitions: it never
  modifies canonical personas or skills.
- Manage workspaces with \`list_workspaces\` / \`get_workspace\` /
  \`create_workspace\` / \`update_workspace\` / \`delete_workspace\`
  (deletion requires \`confirm: true\`, plus \`cascade: true\` while the
  workspace holds assets — they are deleted with it, never promoted to
  global). REST equivalents live under \`/workspaces\` with the same
  semantics.

## Workflow

1. Discover: \`list_persona_records\` / \`list_skills\` (all available items by
   default — global plus your active workspace's;
   \`scope: "mine"\` for items created with your username;
   \`scopeKind: "global"|"workspace"\` to filter), then
   \`get_persona_record\` / \`get_skill\` to read an item.
2. Use: read a persona or skill with get_persona_record / get_skill and follow it.
   For a persona, also read its skills with get_skill (listed on its
   profile) before relying on it; other skills only as the task needs.
3. Save: \`create_persona\` / \`create_skill\` for new items,
   \`update_persona\` / \`update_skill\` to change existing ones,
   \`delete_persona\` / \`delete_skill\` to remove them,
   \`import_persona_bundle\` to create a persona from a persona bundle, and
   \`export_skill_bundle\` / \`import_skill_bundle\` to move a skill's
   portable bundle (including supporting files) between instances. Every
   content-changing save increments the item's revision (see the
   \`revision\` field) and stores an immutable revision snapshot. Every
   mutation is audit-logged under your username (GET /audit).

## Revisions: reference the version you want

Every persona and skill URL can reference a specific revision with a trailing
\`latest\` or revision-number segment (bare URLs without a segment mean
latest):

- Web/REST: \`/personas/<username>/<slug>/latest\` and
  \`/personas/<username>/<slug>/<number>\` (skills alike under
  \`/skills/<username>/<slug>/…\`). \`latest\` always resolves the newest
  revision; a number resolves that immutable snapshot.
- REST history: \`GET /personas/<id>/revisions\` / \`GET /skills/<id>/revisions\`
  lists every snapshot (any caller may read it).
- MCP: \`get_persona_record\`, \`get_skill\`, \`get_persona_bundle\` and the persona
  distribution tools accept an optional \`revision\` argument (\`"latest"\`
  by default, a number, or \`"v<n>"\`).

## Personas (portable definitions)

A persona may carry structured detail: who it is, who it serves
(audience), its role, personality, expertise, values, communication style,
decision-making, behaviour, boundaries, collaboration and examples.
Personas contain no skills, tools, model choices or credentials — those are
separate concepts attached at runtime.

- \`get_persona_bundle\` exports a persona as a portable bundle:
  \`persona.md\` (YAML frontmatter + Markdown sections) and \`manifest.json\`.
  Feed \`persona.md\` to any harness, or hand a bundle to another Agent Persona Hub instance.
- \`import_persona_bundle\` creates a persona under your username from such a
  bundle (pass a \`files\` map, e.g. \`{ "persona.md": "…" }\`).
- A persona may declare \`skills\` (references like \`{username, slug}\`):
  the reusable skills it uses. They are listed on the persona's profile and
  in bundle manifests; read each one separately with \`get_skill\` — they
  grant no permissions by themselves. Read a persona's skills before you
  rely on it.

## Persona distribution (read-only resources, tools and prompt)

Personas are also exposed as MCP resources you can read directly:
personas://catalog, personas://<slug>/manifest, /persona, /identity,
/personality, /audience, /instructions.
Tools: list_personas, search_personas (name/description/role/tags/expertise),
get_persona, get_persona_file (one bundle file, traversal-safe),
get_persona_bundle (format: universal | opencode | openclaw | kilo).
The load_persona prompt explains how to retrieve and safely apply a persona.
Distribution is read-only.

## Skills (portable definitions with supporting documents)

A skill can bundle text (\`utf8\`) and binary (\`base64\`) files alongside
\`instructions\` (exported as \`SKILL.md\`): \`references/*\`, \`scripts/*\`,
\`assets/*\`, or any safe nested relative path. Pass \`files: [{ "path": "references/guide.md", "content": "…" }]\` to \`create_skill\`, or pass
\`files\` to \`update_skill\` to replace the whole set.

For progressive disclosure on large skill packages:
- Pass \`compact: true\` to \`get_skill\` to omit file payloads and get \`fileManifest\` metadata.
- Use \`list_skill_files\` to inspect file metadata, and \`get_skill_file\` (with \`path\`, including \`"SKILL.md"\`, and optional \`revision\`) to fetch one file on demand.
- Resources \`skills://<username>/<slug>/manifest\` and \`skills://<username>/<slug>/files/<path>\` are also available.
- Official MCP Skills extension (\`io.modelcontextprotocol/skills\`): \`skills/list\` discovers available skills with \`frontmatter\` and SHA-256 \`resources\` manifests, \`skills/get\` retrieves a single skill by \`skill://<username>/<slug>/SKILL.md\` URI, and \`resources/read\` reads \`skill://<username>/<slug>/SKILL.md\` and supporting file URIs.

Write references to bundled files in \`instructions\` (e.g. "See
\`references/guide.md\`") so readers know what to open.

Paths must be safe relative paths (arbitrary nested directories allowed, such as \`references/*\`, \`scripts/*\`, \`assets/*\`), with no \`..\`,
absolute paths or backslashes; limits are 64 files, 512 KB per file and
4 MB total. Invalid paths return a validation error. Skills without files
keep working as before.

- \`export_skill_bundle\` returns a files map with \`SKILL.md\` (frontmatter
  + body), \`manifest.json\` (with a bundle-format field) and every
  supporting file; \`import_skill_bundle\` recreates a skill from that map.
  REST equivalents: \`GET /skills/:id/export?format=json|zip|markdown&portable=true\`,
  \`GET /skills/:id/files\`, \`GET|PUT|DELETE /skills/:id/files/*\`,
  \`POST /skills/import\` (JSON or ZIP), and \`POST /skills/import/github\`.
- In the web UI, add or upload package files (or import from ZIP/GitHub)
  on the New/Edit skill form and preview or download them from the skill
  detail page.

## Tools reference

Personas: list_persona_records, get_persona_record, create_persona, update_persona, delete_persona,
get_persona_bundle, import_persona_bundle, clone_persona,
list_personas, search_personas, get_persona, get_persona_file,
get_persona_bundle.
Skills: list_skills, get_skill (supports compact: true), list_skill_files,
get_skill_file, create_skill, update_skill, delete_skill, clone_skill,
export_skill_bundle, import_skill_bundle.
Workspaces: get_active_workspace, select_workspace, list_workspaces,
get_workspace, create_workspace, update_workspace, delete_workspace,
get_workspace_context.

Everything created or changed through MCP is immediately visible over REST
and in the web UI, and vice versa. The audit log at GET /audit shows who
(username) created, updated or deleted what, newest first.
`
}
