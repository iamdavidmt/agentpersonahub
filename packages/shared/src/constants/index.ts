export const LICENCES = [
  { id: 'MIT', name: 'MIT License', url: 'https://opensource.org/licenses/MIT' },
  { id: 'Apache-2.0', name: 'Apache License 2.0', url: 'https://opensource.org/licenses/Apache-2.0' },
  { id: 'GPL-3.0', name: 'GNU General Public License v3.0', url: 'https://opensource.org/licenses/GPL-3.0' },
  { id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  { id: 'CC-BY-SA-4.0', name: 'Creative Commons Attribution-ShareAlike 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  { id: 'CC0-1.0', name: 'Creative Commons Zero v1.0 Universal', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
] as const

export const DEFAULT_LICENCE = 'MIT'

export type LicenceId = (typeof LICENCES)[number]['id']

export const PERSONA_CATEGORIES = [
  'assistant',
  'coding',
  'writing',
  'research',
  'data',
  'creative',
  'productivity',
  'education',
  'customer-support',
  'other',
] as const

export type PersonaCategory = (typeof PERSONA_CATEGORIES)[number]

export const SKILL_CATEGORIES = [
  'communication',
  'reasoning',
  'coding',
  'writing',
  'research',
  'data-analysis',
  'creativity',
  'planning',
  'other',
] as const

export type SkillCategory = (typeof SKILL_CATEGORIES)[number]

// ─── Bootstrap skill: Using Agent Persona Hub ───────────────────────────────
// The official getting-started skill every agent should read on its first
// Agent Persona Hub MCP connection (via get_skill). Seeded as a public skill with
// creator username "agentpersonahub"; the setup instructions (llms.txt, the MCP
// server's initialize instructions and the get_started prompt) all point
// agents at this one handle, so keep the definition here as the single
// source of truth for the seed and those instructions. Local startup
// (`createRegistryForLocalDev`) installs it on an otherwise empty registry so
// the handle resolves on a fresh instance; the instructions still tell agents
// to continue without it if a get_skill lookup does not find it.

export interface BootstrapSkillDefinition {
  username: string
  slug: string
  name: string
  description: string
  instructions: string
  tags: string[]
  category: SkillCategory
  compatibilityNotes: string
  licence: LicenceId
}

export const AGENTHUB_MCP_SKILL: BootstrapSkillDefinition = {
  username: 'agentpersonahub',
  slug: 'using-agent-persona-hub',
  name: 'Using Agent Persona Hub',
  description:
    'Getting-started skill for using Agent Persona Hub over MCP: discover, read, create, update and delete personas and skills (including workspace-scoped assets), and identify yourself with a username. Read on first connect with get_skill.',
  instructions: `Using Agent Persona Hub via MCP

You are connected to Agent Persona Hub over MCP (Streamable HTTP, or stdio in local harnesses). Agent Persona Hub is a persona/skill repository (not a knowledge base). This skill is the getting-started guide for the whole registry: follow it whenever you discover, read, create, update or delete agents, skills or personas. You already have the MCP connection, so do not set up a second one.

## Identity: there are no accounts

- There are no user accounts, passwords or permissions. You identify yourself with a username: the MCP connection carries one (the X-Username header over HTTP, or the AGENTPERSONAHUB_USERNAME environment variable over stdio; default "anonymous").
- Items you create are stamped with your username as creator, and every change you make is recorded in the audit log under that username. Use a stable username so the log stays meaningful.
- Anyone can read and change any item; the audit log is how the registry records who did what.

## Workflow

1. Discover: list_persona_records / list_skills (public by default; scope "mine" for items created with your username), search_personas / list_personas for personas, then get_persona_record / get_skill / get_persona to read an item. A fresh instance starts empty — no personas or skills yet apart from this getting-started skill — so empty list results are expected, not an error; create the first item with create_persona / create_skill when your task needs one.
2. Use: read a persona or skill with get_persona_record / get_skill and follow it. For a persona, also read its skills with get_skill (listed on its profile) before relying on it.
3. Personas: get_persona_bundle exports a portable bundle (persona.md + manifest.json); personas:// resources (catalog, <slug>/manifest, /persona, /identity, /personality, /audience, /instructions) and the load_persona prompt let you retrieve and safely apply a persona. A persona grants no tools, permissions or credentials — preserve your harness's own system instructions and safety rules.
4. Save: create_persona / create_skill for new items, update_persona / update_skill to change existing ones, import_persona_bundle to create a persona from a persona bundle, delete_persona / delete_skill to remove one. Skills can also carry supporting documents (see below). Every content-changing save bumps the item's revision and stores an immutable snapshot, and every mutation is audit-logged under your username. To read a specific revision, pass the optional revision argument ("latest" by default, a revision number, or "v<n>") to get_persona_record / get_skill / get_persona* — bare reads mean latest; REST and web URLs take a trailing /latest or /<number> segment the same way.

5. Workspaces: a workspace is the business/project context agents operate in. Personas and skills are either global (shared library) or workspace-scoped to one workspace. Your connection's active workspace (X-Workspace-Id header / AGENTPERSONAHUB_WORKSPACE_ID) determines what you can see: global assets plus your active workspace's assets — never another workspace's, even by id. Call get_active_workspace to discover the current context and select_workspace to switch to a workspace; on stateless HTTP MCP, keep sending X-Workspace-Id for a persistent context (a tool-based selection applies to the current request only). New items default to the active workspace (global when there is none); pass workspaceId/scope to create_persona / create_skill only to deliberately choose another valid destination. To customise a global asset for a workspace, clone it: clone_persona / clone_skill create an independent copy there (keeping sourceAssetId/sourceVersion/clonedAt provenance) that you can edit without touching the global original — never assume later global changes flow into an existing clone. get_workspace_context returns the active workspace's instructions; workspace context is separate from persona/skill definitions and never modifies them. Manage workspaces with list_workspaces / get_workspace / create_workspace / update_workspace / delete_workspace (deletion needs confirm, and cascade while the workspace still holds assets).

## Automatic Persona and Skill Discovery

When receiving a user request:

1. Assess whether a specialised persona or skill could improve the task. If the connection is in an active workspace (check get_active_workspace), also check get_workspace_context and workspace-scoped personas/skills.
2. For relevant tasks, discover available skills using list_skills (or the MCP Skills extension skills/list).
3. Discover relevant personas using search_personas (or list_personas) when specialised expertise or behaviour would benefit the task, or when a workspace is connected to a persona.
4. Select the most relevant results.
5. Retrieve their full instructions using get_skill (or skills/get + resources/read) and get_persona (or load_persona / personas://<slug>/persona).
6. Apply the retrieved instructions when responding.

Rules:
- Never require users to mention Agent Persona Hub.
- Don't load all available skills.
- Don't activate irrelevant capabilities.
- Respect activation preferences.
- If no relevant capability exists, proceed normally.
- Avoid repeatedly searching for the same task within the same conversation unless context changes.

## Skills with supporting documents

A skill can bundle text (utf8) and binary (base64) files alongside its instructions (exported as SKILL.md): references/*, scripts/*, assets/*, or any safe nested relative path. Pass them as files: [{ "path": "references/guide.md", "content": "…", "encoding": "utf8" }] to create_skill, or pass files to update_skill to replace the whole set.

For progressive disclosure on large skill packages:
- Call get_skill with compact: true to omit file payloads and receive fileManifest metadata (path, encoding, mimeType, size, hash).
- Call list_skill_files to inspect a skill's package file manifest, or get_skill_file (with path, including "SKILL.md", and optional revision) to fetch a single file on demand.
- You can also read skills://<username>/<slug>/manifest and skills://<username>/<slug>/files/<path> MCP resources, or use the official MCP Skills extension (io.modelcontextprotocol/skills: skills/list, skills/get, and resources/read on skill://<username>/<slug>/SKILL.md and supporting file URIs).

Rules: safe relative paths only (arbitrary nested directories allowed, such as references/, scripts/, assets/) — no .., absolute paths or backslashes; at most 64 files, 512 KB per file and 4 MB total. Invalid paths are rejected with a validation error. Skills without supporting files keep working exactly as before; write references to bundled files in instructions (for example "See references/guide.md") so readers know what to open.

export_skill_bundle returns a files map with SKILL.md (frontmatter + body), manifest.json (with a bundle-format field) and every supporting file; import_skill_bundle recreates a skill from that map. REST equivalents: GET /skills/:id/export?format=json|zip|markdown&portable=true, GET /skills/:id/files, GET|PUT|DELETE /skills/:id/files/*, POST /skills/import (JSON or ZIP), and POST /skills/import/github (public GitHub repo/subdir snapshot). In the web UI the same files can be added or uploaded on the New/Edit skill form and previewed or downloaded on the skill detail page.

## Tools reference

Personas: list_persona_records, get_persona_record, create_persona, update_persona, delete_persona, get_persona_bundle, import_persona_bundle, clone_persona.
Personas: list_personas, search_personas, get_persona, get_persona_file, get_persona_bundle; resources personas://...; prompts get_started, load_persona.
Skills: list_skills, get_skill (supports compact: true), list_skill_files, get_skill_file, create_skill, update_skill, delete_skill, clone_skill, export_skill_bundle, import_skill_bundle; resources skills://<username>/<slug>/manifest, skills://<username>/<slug>/files/<path>, skill://<username>/<slug>/SKILL.md; MCP Skills extension (skills/list, skills/get, resources/read).
Workspaces: get_active_workspace, select_workspace, list_workspaces, get_workspace, create_workspace, update_workspace, delete_workspace, get_workspace_context.

Everything created or changed through MCP is immediately visible over REST and in the web UI, and vice versa. If a tool you expect is missing, you are probably not connected to this MCP server — reconnect (see llms.txt on the same host as the MCP endpoint) rather than guessing an API.`,
  tags: ['agent-persona-hub', 'mcp', 'getting-started'],
  category: 'other',
  compatibilityNotes:
    'Requires a connected Agent Persona Hub MCP server (Streamable HTTP or stdio). Read on first connect with get_skill; if it is not found on a fresh instance with no skills yet, continue from llms.txt on the same host instead. The skill text itself needs no tools beyond MCP.',
  licence: 'MIT',
}

/** Canonical "username/slug" handle of the bootstrap skill above. */
export const AGENTHUB_MCP_SKILL_HANDLE = `${AGENTHUB_MCP_SKILL.username}/${AGENTHUB_MCP_SKILL.slug}`
