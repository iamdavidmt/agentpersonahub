# Universal Persona Persona Specification & Distribution

**Define an agent once. Use it anywhere.** A persona created in AgentHub is a
canonical, harness-independent document. Harnesses (OpenCode, OpenClaw,
Claude Code, …) consume it through standardized files and MCP; they never
become separate persona stores, and the canonical definition is never
modified by an adapter.

This document is the developer-facing specification. The persona model
and format decisions are in [`personas.md`](personas.md); the visual
design system is in [`design.md`](design.md).

Identity in this system is a self-declared `username` (`X-Username`
header over REST/HTTP MCP, `AGENTPERSONAHUB_USERNAME` (legacy `AGENTHUB_USERNAME` accepted) over stdio MCP), stamped
on created items and recorded with every mutation in the audit log
(`GET /audit`). There are no user accounts and no authentication.
Ownership is by **scope**: personas and skills are either global (readable
by any caller) or belong to one **workspace**, served only inside that
workspace's validated context (`X-Workspace-Id` header / connection
workspace) — see [`workspaces.md`](workspaces.md). Publishing, published
versions and forking do not exist — items are versioned by
content-changing saves (see §4); cloning a global asset into a workspace
creates an independent copy with provenance, not a fork relationship.
See `README.md` and `SECURITY.md`.


## Distribution principle: MCP/API-first

AgentHub is the single source of truth. The primary way a harness consumes
a persona is by **connecting to AgentHub over MCP** (Install persona →
per-harness connection instructions): the harness retrieves the persona and
its skills dynamically, so central updates (new revisions/versions) flow to
every connected harness without anyone maintaining copies. Local files and
ZIP exports (universal and per-adapter) remain available as alternatives —
offline use, pinning a file into a repo, inspection — but they are snapshots,
not the primary path. Adapters handle per-harness differences for both:
connection setup (config snippets) and file generation.

## 1. Canonical persona model

One canonical definition per persona, independent of model provider,
harness and runtime. The database (`Persona` + `Persona` in
`@agenthub/shared`) is the system of record; this specification defines the
portable representation.

Sections (all optional except identity basics; empty sections are omitted
everywhere):

| Section | Content |
|---|---|
| Identity | slug/id, name, description, avatar, version, author, dates + persona bio/tagline |
| Role | title, responsibilities, positioning |
| Purpose | mission, objectives, definition of success |
| Personality | summary, traits, temperament, disposition, strengths |
| Audience | primary, secondary, knowledge assumptions, needs, relationship, adaptation |
| Communication | summary, tone, language, formality, verbosity, vocabulary, formatting, do/don't |
| Expertise | primary, secondary, specialist, limitations |
| Values and principles | core values, principles, standards, ethical considerations, conflicting priorities |
| Decision-making | evaluation, prioritisation, risk tolerance, uncertainty, challenging assumptions, ask-vs-assume |
| Behaviour | approach, problem-solving, initiative, research expectations, mistakes/feedback, guidelines |
| Boundaries | must-not-do, outside competence, requires clarification, escalation |
| Collaboration | with humans, with other agents, delegation, handover |
| Examples | title, scenario, desired response, undesirable response |

Personality (temperament/traits) and expertise (knowledge domains) are
distinct sections. Audience is first-class. Skills, tools/MCP access,
models, credentials and runtime instructions (`systemInstructions`,
`supportedRuntimes`) are **not** persona content and are rejected inside a
persona by validation; package exports report them as warnings instead of
silently dropping them.

## 2. Universal bundle

```text
<slug>/
├── manifest.yaml          # canonical manifest (schema 1.0, below)
├── manifest.json          # lossless machine-readable companion (existing format)
├── persona.md             # canonical entrypoint: YAML frontmatter + all sections
├── persona/
│   ├── identity.md        # Identity + Role + Purpose
│   ├── personality.md
│   ├── audience.md
│   ├── communication.md
│   ├── principles.md      # Values + Decision-making
│   ├── behaviour.md       # Behaviour + Collaboration
│   ├── boundaries.md
│   └── examples.md        # only when examples exist
└── adapters/
    ├── opencode/<slug>.md
    ├── kilo/<slug>.md
    └── openclaw/{SOUL,IDENTITY,AGENTS}.md
```

Fragment files exist only for sections the persona actually has. ZIP bundles
are deterministic (sorted entries, fixed ZIP-epoch timestamps, store method)
so the same export produces identical bytes anywhere.

Export entry points:

- REST: `GET /personas/:id/persona/export?format=zip|bundle|markdown|manifest|manifest-yaml|opencode|openclaw|kilo&revision=latest|<n>`
- MCP: `get_persona_bundle` (universal | opencode | openclaw | kilo)
- UI: profile Export menu (`.zip` per format), Source view file inspector

## 3. Manifest schema (`manifest.yaml`, schema_version 1.0)

```yaml
schema_version: "1.0"
id: rob                       # stable slug identifier
name: Rob
revision: 2                   # draft revision number, when exported from the registry
description: "…"
author: localdev              # username
license: MIT                  # one of the platform LICENCES
persona:
  entrypoint: persona.md
  files:                      # fragment files present in this bundle
    - persona/identity.md
metadata:
  category: productivity
  tags: [product, advisory]
  created_at: …
  updated_at: …
adapters:
  opencode:
    entrypoint: adapters/opencode/rob.md
  kilo:
    entrypoint: adapters/kilo/rob.md
  openclaw:
    files: [adapters/openclaw/SOUL.md, …]
```

Validation (`validatePersonaManifest` in `@agenthub/shared`): supported
`schema_version` (`1.x` for now), slug-shaped `id`, non-empty `name`,
known `license` when present, `entrypoint` must be
`persona.md`, and every `persona.files` entry must be a unique, safe relative
path (no leading `/`, backslashes or `..`). Future schema versions must be
additive within `1.x`; a `2.0` manifest is rejected rather than misread.
Import accepts `manifest.json` (lossless), `manifest.yaml` + `persona.md`,
`manifest.yaml` + fragment files, or `persona.md` alone.

**Skill references** are persona-level references (`{slug, username?,
name?, version?}`) — stored on the agent, never inside the canonical
persona. Bundle manifests list them under `metadata.skills` in YAML
(`skills` in JSON) without embedding skill content; the legacy tier
keys (`requiredSkills`/`recommendedSkills`/`optionalSkills`, YAML
`required_skills`/…) are still accepted on import and merged into the
one list. `persona.md` and adapter files stay
skill-free. Profiles list each tier; read each referenced skill with
`get_skill` (by `username` + `slug`, or by slug alone where unambiguous)
before relying on the agent — required skills first, recommended and
optional ones as the task needs them. Skills grant no permissions.

## 3.1 Skill packages (Agent Skills compatible)

Skills are portable as an Agent Skills-compatible package rooted at `SKILL.md`:

```text
<skill>/
├── SKILL.md               # frontmatter (name, description, optional/unknown metadata) + instructions body
├── manifest.json          # optional AgentHub manifest (format=agenthub-skill, metadata + fileEntries)
├── references/...         # optional reference docs
├── scripts/...            # optional helper scripts
└── assets/...             # optional nested text or binary assets
```

Rules:
- arbitrary nested safe relative paths are allowed (no `..`, absolute paths, backslashes, null bytes, drive letters, or reserved `SKILL.md`/`manifest.json` overrides)
- paths are normalized and deduped
- text (`utf8`) and binary (`base64`) files are supported with `mimeType`, `size`, and `hash` metadata
- default limits: at most 64 files, 512 KB per file, and 4 MB total (configurable)
- authoring sends `files: [{path, content, encoding?}]` on create/update (legacy `{path, content}` strings remain valid); an update with `files` replaces the whole set, or individual files can be updated/deleted via `/skills/:id/files/*`
- large/binary payloads are externalized out-of-line in DynamoDB (`SKILL_BLOB` chunks) to respect the 400 KB item limit
- export/import (JSON, portable ZIP, GitHub snapshot) round-trips nested and binary files without loss; `SKILL.md` frontmatter preserves optional/unknown fields

## 4. Versioning

- Every content-changing save (UI, REST, MCP) bumps the item's
  `revision` number (1 on creation) and stores an immutable revision
  snapshot (`GET /personas/:id/revisions` / `GET /skills/:id/revisions`,
  readable by any caller). A specific revision is referenced with a
  trailing `/latest` or `/<number>` (or `v<n>`) URL segment (web +
  REST), the `?revision=` parameter on persona export, or the MCP
  `revision` argument on the `get_*` tools. Bare URLs mean latest.
  There is no separate publish step and no semver release versions —
  an item's `licence` is plain metadata.
- Bundles carry the item's `revision` number (in `persona.md`
  frontmatter and both manifests) — there is no semver version field.
- Adapters are versioned with the code, not with the persona: an adapter
  change can change generated files for *new* exports, but never changes
  a stored canonical persona or an external harness's installed copy.
  Compatibility statements live on each adapter (`compatibility` field) and
  in the generated bundle's manifest.

## 5. Adapters

Adapters (`packages/shared/src/persona/adapters.ts`) implement one interface —
`generate(source) → { files, warnings }` — and are pure translators over the
canonical persona. Canonical files are never modified by them.

### OpenCode (`adapters/opencode/<slug>.md`)

Per https://opencode.ai/docs/personas/: Markdown agent files live at
`~/.config/opencode/personas/<name>.md` (global) or `.opencode/personas/<name>.md`
(project); the filename is the agent id and the body becomes the system
prompt. The generated file sets **only** `description` in frontmatter — no
`model`, `mode`, `tools` or `permissions`, which are runtime configuration
the user sets in OpenCode itself. Body = the full canonical persona body
(all sections mapped).

### Kilo Code (`adapters/kilo/<slug>.md`)

Per Kilo's custom-modes documentation, current Kilo (CLI-based extension)
uses agent Markdown files: `.kilo/agent/<name>.md` or `.kilo/personas/<name>.md`
in a project (legacy `.kilocode/personas/` also read), or
`~/.config/kilo/agent/<name>.md` globally. The filename is the agent name;
`description` is shown in the picker and used for delegation; the body is
the system prompt. We set **only** `description` — no `model`, `mode`,
`permission`, `color` or `steps` (runtime configuration; omitting `mode`
means Kilo's default of `all` for user-defined agents). Legacy
`custom_modes.yaml`/`.kilocodemodes` are not generated; Kilo migrates those
itself and new agents belong in Markdown files.

### OpenClaw (`adapters/openclaw/{SOUL,IDENTITY,AGENTS}.md`)

Per https://docs.openclaw.ai/concepts/agent-workspace: workspace files loaded
every session from the agent workspace (default `~/.openclaw/workspace`).

- `IDENTITY.md` — `- Label: value` lines (OpenClaw parses these
  case-insensitively): Name, Role, Description, Vibe (personality
  summary/traits), Avatar (URL, when set). Emoji/Creature are not invented.
- `SOUL.md` — Personality, Tone & communication, Values, Behaviour, Boundaries.
- `AGENTS.md` — Mission, Audience, Decision-making, Expertise, Collaboration, Examples.

`USER.md`, `MEMORY.md`, `BOOTSTRAP.md` and other environment files are never
generated or overwritten, and no memory/runtime state is included.

## 6. MCP distribution

Read-only distribution surface, alongside the management tools
(`create_*`/`update_*`/`delete_*`, `get_persona_bundle`,
`import_persona_bundle`, `clone_persona`/`clone_skill`, and the workspace
tools `get_active_workspace`, `select_workspace`, `list_workspaces`,
`get_workspace`, `create_workspace`, `update_workspace`, `delete_workspace`,
`get_workspace_context`). Distribution is confined to the connection's
workspace context: global personas plus the active workspace's
(`X-Workspace-Id` header over HTTP, `AGENTPERSONAHUB_WORKSPACE_ID` over
stdio) — another workspace's persona is not found even by id. There is no
authentication (see `SECURITY.md`). The caller is identified by the
self-declared username on the connection (`X-Username` header over HTTP,
`AGENTPERSONAHUB_USERNAME` (legacy `AGENTHUB_USERNAME` accepted) over stdio).

**Resources**

```text
personas://catalog
personas://<slug>/manifest
personas://<slug>/persona
personas://<slug>/identity | personality | audience | instructions
```

`instructions` is the canonical body (persona.md without frontmatter) — the
text a harness would use as behavioural instructions. Resources always
resolve the latest revision; pin a revision with the tools below.

**Tools** — `list_personas` (category/tag/author filters), `search_personas`
(name, description, role, tags, expertise), `get_persona` (complete canonical
persona, optional `revision`), `get_persona_file` (single bundle file;
paths validated against traversal), `get_persona_bundle` (universal |
opencode | openclaw | kilo).

**Prompts** — `get_started` (read the official getting-started skill if
present, then follow it — on a fresh instance with no personas or skills yet,
empty lists are expected and the prompt falls back to llms.txt) and
`load_persona`: check for an existing connection instead of
reconnecting, retrieve manifest + persona + referenced files, apply identity
and behaviour, preserve the host harness's system instructions and safety
constraints, and never assume a persona grants permissions or tools. To
change a persona, use `update_persona` (any caller may update; the change is
audit-logged under the caller's username). (`GET /llms.txt` documents all
of this for agents that don't know AgentHub yet.)

## 7. Security properties

- Read-only distribution tools/resources/prompts; writes go through the
  persona/skill tools and REST endpoints above.
- There is no authentication by design: callers self-declare a username
  (`X-Username`) for attribution. Workspace scope is a context boundary,
  not a credential: the active workspace (`X-Workspace-Id`) is validated
  server-side and enforced identically over REST and MCP, so a caller
  operating globally or in workspace A cannot read workspace B's assets or
  instructions — but anyone who can reach the API can simply
  declare a different workspace, exactly as with usernames. Every mutation
  is recorded in the audit log under the caller's username (`GET /audit`).
  Do not expose an instance to an untrusted network — see `SECURITY.md`
  and [`workspaces.md`](workspaces.md).
- File paths are validated (no absolute paths, backslashes, or `..`) in both
  the manifest validator and `get_persona_file`.
- Bundles contain no credentials, tokens, internal IDs beyond the public
  slug/username, model choices, tool or permission configuration.
- Rate limiting is implemented in the API layer (`middleware/rateLimit.ts`):
  per-caller fixed windows (self-declared username when present, else IP), a
  stricter bucket for distribution reads (MCP + persona export), env-tunable
  via `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` / `RATE_LIMIT_DISTRIBUTION_MAX`
  (defaults 600 / 120 per minute). Storage is in-memory per process — limits
  are per-instance, which is correct for local/single-instance today; a
  shared Dynamo counter is the multi-instance upgrade path.
- The audit log (`GET /audit`) records every create/update/delete of a
  persona or skill with the caller's username — never tokens or item
  content. Reads (including distribution reads) are not audit-logged.

## 8. Known limitations

- MCP resources always resolve the latest revision; pin a revision with
  the `get_*` tools' optional `revision` argument or the REST export
  `?revision=` parameter instead.
- Persona resolution by slug alone returns the first matching persona;
  pass an id or `username`+`slug` to disambiguate.
- OpenCode `mode` defaults to `primary` upstream when omitted (our choice);
  users wanting a subagent set `mode: subagent` in their own copy.
- Adapter compatibility strings are descriptive, not machine-checked against
  installed harness versions.
- ZIP bundles are stored (uncompressed) for determinism/simplicity.
