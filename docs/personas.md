# Personas — model and portable format

A **persona** is who an agent is, who it serves, and how it thinks,
behaves and communicates — deliberately separate from skills (what it
can do), tools/MCP (what it can access) and any harness (where it
runs). The bundle format, adapters and MCP distribution surface are
specified in [`persona-spec.md`](persona-spec.md); this document
covers the persona model itself and the portable format.
`README.md` documents the running app (identity, REST API, MCP tools).

## 1. The persona model

**Persona = who the agent is + who it serves + how it thinks, behaves
and communicates. Skills = what it can do. Tools/MCP = what it can
access. Harness = where it runs.** The persona type contains none of
the latter three — validation rejects harness-flavoured keys (`skills`,
`tools`, `mcp`, `model`, `apiKey`, …) inside a persona. (Skill
*references* live on the agent, outside the persona.)

`Persona` (`packages/shared`) has a required display `name` plus these
all-optional sections. Empty sections are dropped during
normalisation, so "no section is mandatory" holds in the stored data,
the export and the UI.

| Section | Fields |
|---|---|
| Identity | `identity.summary` (bio), `identity.tagline` — plus the persona-level slug/name/description/avatar/author/dates, which stay authoritative on `Persona` and are joined in at export time |
| Role | `title`, `responsibilities[]`, `positioning` |
| Purpose | `mission`, `objectives[]`, `successDefinition` |
| Personality | `summary`, `traits[]`, `temperament`, `disposition`, `strengths[]` |
| Audience | `primary`, `secondary[]`, `knowledgeLevel`, `needs[]`, `relationship`, `adaptation` |
| Communication | `summary`, `tone`, `language`, `formality`, `verbosity`, `vocabulary`, `formatting`, `dos[]`, `donts[]` |
| Expertise | `primary[]`, `secondary[]`, `specialist[]`, `limitations[]` |
| Values and principles | `coreValues[]`, `principles[]`, `standards[]`, `ethicalConsiderations[]`, `conflictingPriorities` |
| Decision-making | `evaluation`, `prioritisation`, `riskTolerance`, `uncertainty`, `challengeAssumptions`, `askVsAssume` |
| Behaviour | `approach`, `problemSolving`, `initiative`, `researchExpectations`, `mistakesAndFeedback`, `guidelines` |
| Boundaries | `mustNotDo[]`, `outsideCompetence[]`, `requiresClarification[]`, `escalation` |
| Collaboration | `withHumans`, `withAgents`, `delegation`, `handover` |
| Examples | `[{ title, scenario, desiredResponse, undesirableResponse }]` |

Personality and expertise are deliberately different section types:
personality is temperament/traits/strengths; expertise is knowledge
domains (primary/secondary/specialist/limited). Audience is a
first-class section.

### Backwards compatibility

The legacy flat fields (`bio`, `personality`, `communicationStyle`,
`interests`, `objectives`, `behaviouralGuidelines`) are still accepted
on every write path. Normalisation (`normalizePersona` in
`@agenthub/shared`, applied by both stores on create/update) mirrors
them into the new sections and derives them back from the new sections,
so old payloads gain structure and old readers still see the flat
fields. New sections win on conflict. Revision snapshots store the
canonicalised persona, so version history is stable.

## 2. Portable format

A persona export (`GET /personas/:id/persona/export`, MCP
`get_persona_bundle`) produces a bundle whose entry point is
`persona.md` (YAML frontmatter + Markdown sections), with
`manifest.json` as the machine-readable companion. The universal
bundle additionally includes `manifest.yaml`, per-section fragments
under `persona/`, and per-harness adapter files — see
[`persona-spec.md`](persona-spec.md) §2–3 for the full layout. ZIP
export (`?format=zip`) packs the same files deterministically.

- `persona.md` frontmatter (flat YAML subset, no dependency added):
  `slug`, `name`, `description`, `revision`, `author`, `licence`,
  `category`, `tags`, `avatarUrl`, `personaName`, `createdAt`,
  `updatedAt`. The body renders every non-empty section in spec order
  as labelled bullets; `## Identity` carries slug/author/dates.
- `manifest.json`: `{ format: "agenthub-persona", formatVersion: 1,
  slug, name, description, avatarUrl, tags, category, licence,
  revision, author: {id, username, displayName}, createdAt, updatedAt,
  persona, skills, readme, systemInstructions, useCases,
  supportedRuntimes, exportedAt, files }`. Persona-level extras
  (`readme`, `systemInstructions`, `useCases`, `supportedRuntimes`)
  live **only** here, explicitly outside the persona — importing
  `persona.md` alone therefore yields a pure persona.
- Section/field metadata (`PERSONA_SECTION_DEFS`) is a single table
  shared by the Markdown renderer, the Markdown parser, validation and
  the web form, so the formats cannot drift apart.

Import resolution (`importPersonaBundle`): `manifest.json` if present
(lossless round-trip), else `manifest.yaml` with `persona.md` and/or
fragment files, else `persona.md` alone (frontmatter + section
parsing; best-effort for hand-written files, faithful for our own
exports), else an error listing what was expected. The REST import
endpoint (`POST /personas/import`) also accepts a bare `{manifest}`
object or `{markdown}` string.

Validation (`validatePersona`) checks section/field types, rejects
harness keys inside the persona, and requires a persona `name` and,
for imports, a top-level agent `name`/`description`. Failures surface
as `INVALID_PERSONA` (registry) / `VALIDATION_ERROR` with messages
(REST) / tool errors (MCP).

Versioning is by registry revision, not semver: every content-changing
save bumps `revision` and stores an immutable snapshot (see
`README.md`); bundles carry that `revision` number. There is no
publish step.

## 3. API / MCP surface

REST (see `README.md` for the full table): CRUD for personas and
skills, revision history (`GET /personas/:id/revisions`), persona export
(all formats, at a referenced revision) and import. Assets carry a
`scope` (`global`, or `workspace` with a `workspaceId`); the active
workspace (`X-Workspace-Id`) confines reads/writes to global plus that
workspace's assets, and `POST /personas/:id/clone` /
`POST /skills/:id/clone` copy a global asset into a workspace as an
independent clone with provenance. Workspaces themselves (CRUD,
instructions, safe deletion) live under `/workspaces` — see
[`workspaces.md`](workspaces.md). Mutations are audit-logged under the
caller's self-declared username.

MCP: management tools (`list_persona_records`, `get_persona_record`, `create_persona`,
`update_persona`, `delete_persona`, `get_persona_bundle`,
`import_persona_bundle`, and the `*_skill` equivalents) plus the
read-only distribution surface (`list_personas`, `search_personas`,
`get_persona`, `get_persona_file`, `get_persona_bundle`,
`personas://…` resources, `get_started`/`load_persona` prompts)
specified in [`persona-spec.md`](persona-spec.md) §6.
`GET /llms.txt` serves agent-readable connection instructions.

## 4. Web UI

- **Personas / create & manage**: the Personas page (`/personas`)
  lists personas and exposes **+ New persona** (`/personas/new`) and
  **Import persona**. The **Mine** filter (`/personas?filter=mine`)
  shows personas created with the current username and provides
  management actions (edit, export persona.md/bundle JSON, delete with
  confirmation). The legacy My Personas route (`/my-personas`) now redirects
  to `/personas?filter=mine`, as do `/my-agents` and their `/new` variants.
- **Create & edit**: a guided editor — essentials (name, description,
  persona display name, tags) always visible, persona sections as
  collapsed blocks generated from `PERSONA_SECTION_DEFS`; empty
  sections are omitted on save. A live `persona.md` preview renders
  exactly what export would produce.
- **Import**: paste a `persona.md`, a `manifest.json`, or a bundle
  JSON and create the persona from it. **Export**: per-persona
  download (including `.zip` per format) from the profile.
- **Profile** (`/:username/:slug`): scannable persona sections with
  sticky navigation, a revision picker, an **Edit Persona** editor
  page (per-section save), and a **Source** tab showing the actual
  `persona.md`/`manifest.json`. Bare URLs mean the latest revision.

AI-assisted generation/refinement is **not implemented in-app** — no
model provider is wired in. The structured sections + preview are the
seam a future assistant would fill; the edit page suggests copying
`persona.md` from the Source view into an external assistant and
pasting the result back.

## 5. Decisions, limitations, future seams

Decisions:

- No YAML dependency: frontmatter and the `manifest.yaml` schema are
  generated/parsed by a small subset implementation in
  `packages/shared/src/persona/yaml.ts`; structured data travels in
  JSON. Adding a YAML library later only touches those functions.
- Persona canonicalisation in `@agenthub/shared`, applied in both
  registry implementations — one behaviour, two stores. The persona is
  stored as a nested JSON blob, so richer shapes need no DynamoDB
  schema migration.
- Skills are referenced from the agent (`skills`), never embedded in
  the persona or bundle files (manifests list the references only —
  see `persona-spec.md` §3). One persona → many skills and one skill →
  many personas both work.
- `systemInstructions` stays an persona-level field (runtime
  instruction), not part of the persona; it is preserved in
  `manifest.json` only.

Limitations / outstanding:

- Markdown-only import is best-effort for free-form hand-written files
  (unknown headings/fields are ignored; if `manifest.json` exists it
  wins; unknown *persona* keys are rejected by validation on the
  structured path).
- No avatar upload (URL only); no AI generation (above); import in
  the UI is paste-based (the API accepts a files map).

Future seams kept separate: skills/capabilities (persona-level
references), harness adapters (consume `persona.md`), MCP
distribution (tools/resources above), composition/delegation (the
`collaboration` section is descriptive only today).


## Skill supporting documents

Skills support full Agent Skills-compatible packages alongside `instructions`/`SKILL.md` content:

- `references/*`, `scripts/*`, `assets/*`, or any safe nested relative path (text `utf8` or binary `base64`)

Constraints:
- paths must be safe relative paths (no `..`, absolute paths, backslashes, null bytes, drive letters, duplicate normalized paths, or reserved `SKILL.md`/`manifest.json` overrides)
- default limits: at most 64 files, 512 KB per file, and 4 MB total
- files carry `path`, `encoding`, `mimeType`, `size`, and `hash` metadata; large/binary files are chunked outside the main DynamoDB metadata item to stay under the 400 KB item limit and are included in immutable revision snapshots
- export/import bundles (JSON, ZIP, portable ZIP without `manifest.json`, and GitHub snapshot import) round-trip nested and binary files without loss; legacy Markdown-only skills and `{path, content}` files remain backward compatible without manual migration

Authoring: pass `files: [{path, content, encoding?}]` on create/update (MCP `create_skill`/`update_skill` or REST `POST`/`PUT /skills`), or manage individual files via `GET/PUT/DELETE /skills/:id/files/*`. Passing `files` on `PUT /skills/:id` **replaces the whole set** — resend files you want to keep. `get_skill` returns the array by default (or pass `compact: true` + `list_skill_files` / `get_skill_file` for progressive disclosure). The web UI's New/Edit skill form includes a hierarchical package explorer/editor with multi-file upload and binary preview; the skill detail page previews/downloads files and portable ZIPs.

API/MCP surfaces:
- REST: `POST/PUT /skills` accept `files`; `GET /skills/:id/files` and `GET/PUT/DELETE /skills/:id/files/*` manage individual files; `GET /skills/:id/export?format=json|zip|markdown&portable=true`; `POST /skills/import` (JSON or ZIP); `POST /skills/import/github` (public GitHub repo/subdirectory snapshot)
- MCP: `create_skill`/`update_skill` accept `files`; `get_skill` (with optional `compact: true`), `list_skill_files`, `get_skill_file`, `export_skill_bundle`, `import_skill_bundle`, and `skills://{username}/{slug}/manifest` + `skills://{username}/{slug}/files/{+path}` resources
- Official MCP Skills extension (`io.modelcontextprotocol/skills`): `skills/list` (with `frontmatter` and SHA-256 `resources` manifests), `skills/get`, and `resources/read` on `skill://{username}/{slug}/SKILL.md` and supporting file URIs (all confined to the caller's active workspace context)
- Persona-facing help: `GET /llms.txt` and the installed `agentpersonahub/using-agent-persona-hub` bootstrap skill document the same rules, automatic persona/skill discovery on user tasks, and tool names.
