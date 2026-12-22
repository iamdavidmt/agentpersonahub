import {
  AGENTHUB_MCP_SKILL,
  FLAT_AGENT_PERSONA_KEYS,
  mergeSkillRefs,
  PERSONA_SECTION_DEFS,
  type Persona,
  type PersonaSectionDef,
  type RequiredSkillRef,
} from '@agenthub/shared'

export interface AgentEditorPayload {
  name: string
  description: string
  persona: Persona
  skills?: RequiredSkillRef[] | undefined
  avatarUrl?: string | undefined
  systemInstructions?: string | undefined
  tags: string[]
  scope?: 'global' | 'workspace' | undefined
  workspaceId?: string | undefined
}

/** One editor line per required skill: `username/slug` (username optional). */
export function formatRequiredSkillLine(ref: RequiredSkillRef): string {
  const owner = ref.username ? `${ref.username}/` : ''
  return `${owner}${ref.slug}`
}

export function parseRequiredSkillLine(line: string): RequiredSkillRef | undefined {
  const trimmed = line.trim()
  if (!trimmed) return undefined
  const match = trimmed.match(/^(?:([^@/\s]+)\/)?([a-z0-9][a-z0-9-]*)(?:@(\S+))?$/)
  if (!match) return { slug: trimmed }
  const [, username, slug] = match
  return {
    slug: slug!,
    ...(username ? { username } : {}),
  }
}

/** The persona's unified skills list, merging any legacy tier fields on older records. */
export function agentSkills(agent: PersonaRecord): RequiredSkillRef[] {
  const legacy = agent as PersonaRecord & {
    requiredSkills?: RequiredSkillRef[]
    recommendedSkills?: RequiredSkillRef[]
    optionalSkills?: RequiredSkillRef[]
  }
  return mergeSkillRefs(agent.skills, legacy.requiredSkills, legacy.recommendedSkills, legacy.optionalSkills)
}

/** Plain-text steps for installing one of a persona's skills, via MCP first. */
export function buildRequiredSkillInstallInstructions(agent: PersonaRecord, ref: RequiredSkillRef): string {
  const base = defaultApiBase().replace(/\/+$/, '')
  const label = ref.name ?? ref.slug
  const handle = ref.username ? `${ref.username}/${ref.slug}` : ref.slug
  const webOrigin = typeof window !== 'undefined' ? window.location.origin : base
  const lines: string[] = [
    `Install the skill "${label}" (${handle}) for the persona "${agent.name}":`,
    '',
    '1. Check first whether you already have access to the Agent Persona Hub MCP server (look for get_skill among your tools).',
    `   - If you do: call get_skill ${ref.username ? `with username "${ref.username}" and slug "${ref.slug}"` : `for slug "${ref.slug}" (search list_skills if unsure of the creator)`} — that returns the skill instructions to follow. Don't set up another connection.`,
    `   - If you don't: read ${base}/llms.txt, connect to MCP at ${base}/mcp (with your X-Username header set), then call get_skill as above. If get_skill reports the skill is not found, use step 2 instead of stopping.`,
    `2. Or read it manually from the skill page${ref.username ? `: ${webOrigin}/skills/${ref.username}/${ref.slug}` : ''} — its instructions are listed there (API: ${base}/skills/${ref.username ? `${ref.username}/` : ''}${ref.slug}).`,
    'Skills are installed separately from the persona; the persona itself grants no tools or permissions.',
  ]
  return lines.join('\n')
}

export interface PersonaEntry {
  key: string
  label: string
  scalar?: string
  list?: string[]
}

/** Sections (excluding examples) that have any content on this persona. */
export function presentPersonaSections(persona: Persona): PersonaSectionDef[] {
  if (!persona) return []
  const out: PersonaSectionDef[] = []
  for (const def of PERSONA_SECTION_DEFS) {
    if (def.id === 'examples') continue
    const section = (persona as unknown as Record<string, unknown>)[def.id] as
      | Record<string, string | string[]> | undefined
    if (section && def.fields.some((f) => {
      const v = section[f.key]
      return Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim().length > 0
    })) {
      out.push(def)
    }
  }
  // Legacy-only personas stored before canonicalisation.
  if (out.length === 0 && persona.bio) {
    const identity = PERSONA_SECTION_DEFS.find((d) => d.id === 'identity')!
    out.push(identity)
  }
  return out
}

export function sectionEntries(persona: Persona, def: PersonaSectionDef): PersonaEntry[] {
  const section = (persona as unknown as Record<string, unknown>)[def.id] as
    | Record<string, string | string[]> | undefined
  const entries: PersonaEntry[] = []
  for (const field of def.fields) {
    const value = section?.[field.key]
    if (field.kind === 'list') {
      if (Array.isArray(value) && value.length) entries.push({ key: field.key, label: field.label, list: value })
    } else if (typeof value === 'string' && value.trim()) {
      entries.push({ key: field.key, label: field.label, scalar: value })
    }
  }
  if (entries.length === 0 && def.id === 'identity' && persona.bio) {
    entries.push({ key: 'summary', label: 'Bio', scalar: persona.bio })
  }
  return entries
}

export function entryByKey(entries: PersonaEntry[], key: string): PersonaEntry | undefined {
  return entries.find((e) => e.key === key)
}

export interface ExtraAttributeEntry {
  key: string
  label: string
  scalar?: string
  list?: string[]
  entries?: Array<{ label: string; value: string }>
}

const STANDARD_AGENT_KEYS = new Set<string>([
  'id',
  'slug',
  'username',
  'name',
  'description',
  'persona',
  'skills',
  'requiredSkills',
  'recommendedSkills',
  'optionalSkills',
  'readme',
  'avatarUrl',
  'systemInstructions',
  'useCases',
  'tags',
  'category',
  'supportedRuntimes',
  'licence',
  'scope',
  'workspaceId',
  'sourceAssetId',
  'sourceVersion',
  'clonedAt',
  'revision',
  'createdAt',
  'updatedAt',
  'ownerId',
  'visibility',
  'latestVersion',
  'forkCount',
  ...FLAT_AGENT_PERSONA_KEYS,
])

function formatAttributeLabel(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase() : key
}

/** Collects non-empty custom top-level attributes stored on an agent outside standard/persona keys. */
export function extraAgentAttributes(agent: PersonaRecord): ExtraAttributeEntry[] {
  const out: ExtraAttributeEntry[] = []
  for (const [key, value] of Object.entries(agent as unknown as Record<string, unknown>)) {
    if (STANDARD_AGENT_KEYS.has(key) || value === undefined || value === null) continue
    const label = formatAttributeLabel(key)
    if (typeof value === 'string') {
      if (value.trim()) out.push({ key, label, scalar: value.trim() })
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      out.push({ key, label, scalar: String(value) })
    } else if (Array.isArray(value)) {
      const list = value
        .map((item) => (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean' ? String(item).trim() : JSON.stringify(item)))
        .filter(Boolean)
      if (list.length) out.push({ key, label, list })
    } else if (typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
        .map(([k, v]) => ({
          label: formatAttributeLabel(k),
          value: typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v),
        }))
      if (entries.length) out.push({ key, label, entries })
    }
  }
  return out
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return `${parts[0]![0]}${parts[1]![0]}`!.toUpperCase()
}

/** Plain-text install steps for the Kilo Code adapter file. */
export function buildKiloInstallInstructions(agent: PersonaRecord): string {
  const base = defaultApiBase().replace(/\/+$/, '')
  return [
    `Install the Agent Persona Hub persona "${agent.name}" (${agent.slug}) in Kilo Code:`,
    '',
    `1. Download the Kilo Code bundle from this persona's profile (Export \u2192 Kilo Code bundle .zip), or fetch the file directly:`,
    `   ${base}/personas/${agent.id}/persona/export?format=kilo`,
    `2. Unzip it and copy adapters/kilo/${agent.slug}.md to either:`,
    '   - globally: ~/.config/kilo/agent/',
    '   - in a project: .kilo/agent/ (also read: .kilo/personas/, legacy .kilocode/personas/)',
    `3. Open Kilo Code and select the "${agent.slug}" persona in the agent picker.`,
    '',
    'The exported file sets only a description — no model, mode, permissions, color or steps.',
    'Configure those separately in Kilo (persona frontmatter or kilo.jsonc) if you want them.',
    'Alternatively, skip files entirely: connect your client to Agent Persona Hub MCP and call get_persona_record.',
  ].join('\n')
}

export type CopyInstructionsKind =
  | 'mcp' | 'opencode-mcp' | 'kilo-mcp' | 'openclaw-mcp'
  | 'opencode' | 'openclaw' | 'kilo'

export const COPY_INSTRUCTION_OPTIONS: Array<{ kind: CopyInstructionsKind; label: string; hint: string }> = [
  { kind: 'mcp', label: 'For any MCP agent', hint: 'get_persona_record via MCP — adopt this persona' },
  { kind: 'opencode-mcp', label: 'Connect OpenCode via MCP', hint: 'Recommended — dynamic access, no file install' },
  { kind: 'kilo-mcp', label: 'Connect Kilo Code via MCP', hint: 'Recommended — dynamic access, no file install' },
  { kind: 'openclaw-mcp', label: 'Connect OpenClaw via MCP', hint: 'Recommended — dynamic access, no file install' },
  { kind: 'opencode', label: 'OpenCode file install', hint: 'Install steps for ~/.config/opencode/personas/' },
  { kind: 'kilo', label: 'Kilo Code file install', hint: 'Install steps for ~/.config/kilo/agent/' },
  { kind: 'openclaw', label: 'OpenClaw file install', hint: 'Workspace install steps (SOUL/IDENTITY/AGENTS)' },
]

/** The clipboard text for a copy-instructions choice. */
export function buildCopyInstructionsText(agent: PersonaRecord, kind: CopyInstructionsKind): string {
  if (kind === 'opencode-mcp') return buildMcpInstallInstructions(agent, 'opencode')
  if (kind === 'kilo-mcp') return buildMcpInstallInstructions(agent, 'kilo')
  if (kind === 'openclaw-mcp') return buildMcpInstallInstructions(agent, 'openclaw')
  if (kind === 'opencode') return buildOpenCodeInstallInstructions(agent)
  if (kind === 'kilo') return buildKiloInstallInstructions(agent)
  if (kind === 'openclaw') return buildOpenClawInstallInstructions(agent)
  return buildAgentInstructionsText(agent)
}

export type McpInstallHarness = 'opencode' | 'kilo' | 'openclaw' | 'generic'

const MCP_HARNESS_LABELS: Record<McpInstallHarness, string> = {
  opencode: 'OpenCode',
  kilo: 'Kilo Code',
  openclaw: 'OpenClaw',
  generic: 'your MCP client',
}

/**
 * MCP-first install instructions: connect the harness to Agent Persona Hub so it
 * retrieves this persona (and its skills) dynamically from the platform —
 * no copied files to maintain. Harness config snippets follow each
 * platform's documented MCP configuration (verified against their docs).
 */
export function buildMcpInstallInstructions(agent: PersonaRecord, harness: McpInstallHarness): string {
  const base = defaultApiBase().replace(/\/+$/, '')
  const mcpUrl = `${base}/mcp`
  const label = MCP_HARNESS_LABELS[harness]
  const handle = agent.username ? `${agent.username}/${agent.slug}` : agent.slug

  const connectLines: string[] = []
  if (harness === 'opencode') {
    connectLines.push(
      '   In opencode.jsonc (project) or ~/.config/opencode/opencode.jsonc (global), add:',
      '   { "$schema": "https://opencode.ai/config.json", "mcp": { "servers": { "agent-persona-hub": { "type": "remote", "url": "' + mcpUrl + '", "oauth": false } } } }',
      `   Or run: opencode mcp add agent-persona-hub --url ${mcpUrl}  (add --global for every project), then verify with: opencode mcp list`,
    )
  } else if (harness === 'kilo') {
    connectLines.push(
      '   In kilo.jsonc (project root or .kilo/kilo.jsonc; global ~/.config/kilo/kilo.jsonc), add:',
      '   { "mcp": { "agent-persona-hub": { "type": "remote", "url": "' + mcpUrl + '", "enabled": true, "oauth": false } } }',
      `   Or use Settings \u2192 Persona Behaviour \u2192 MCP Servers, or run: kilo mcp add agent-persona-hub --url ${mcpUrl}`,
    )
  } else if (harness === 'openclaw') {
    connectLines.push(
      '   In ~/.openclaw/openclaw.json (or Settings \u2192 MCP in the Control UI), add:',
      '   { "mcp": { "servers": { "agent-persona-hub": { "url": "' + mcpUrl + '", "transport": "streamable-http", "enabled": true } } } }',
      `   Or run: openclaw mcp add agent-persona-hub --url ${mcpUrl} --transport streamable-http`,
      '   Then verify: openclaw mcp doctor agent-persona-hub --probe',
    )
  } else {
    connectLines.push(
      '   Add to your MCP client configuration:',
      '   { "mcpServers": { "agent-persona-hub": { "url": "' + mcpUrl + '" } } }',
    )
  }

  const skillLines = (refs: RequiredSkillRef[] | undefined, tier: string): string[] =>
    (refs ?? []).map((r) => `   - ${tier}: ${formatRequiredSkillLine(r)} — read with get_skill`)

  return [
    `Connect ${label} to Agent Persona Hub MCP so "${agent.name}" (${handle}) is retrieved dynamically from the platform — recommended over installing copied files, which go stale:`,
    '',
    '1. Check first whether you already have access to the Agent Persona Hub MCP server (look for get_persona_record, list_persona_records or get_persona_bundle among your tools).',
    `   - If you do: skip step 2 — don't set up another connection. But if you have not installed the "${AGENTHUB_MCP_SKILL.name}" getting-started skill yet, do step 3 first.`,
    `   - If you don't: set up the connection in step 2.`,
    `2. Connect ${label} to Agent Persona Hub MCP at ${mcpUrl}:`,
    ...connectLines,
    `3. Read the official getting-started skill: call get_skill with username "${AGENTHUB_MCP_SKILL.username}" and slug "${AGENTHUB_MCP_SKILL.slug}" (${AGENTHUB_MCP_SKILL.username}/${AGENTHUB_MCP_SKILL.slug}). Its instructions cover the rest of Agent Persona Hub — safe to repeat. If get_skill reports it not found, or this is a fresh instance with no personas or skills yet (empty lists are expected), continue with ${base}/llms.txt instead of stopping.`,
    `4. Call get_persona_record with username "${agent.username ?? ''}" and slug "${agent.slug}". This returns the persona directly — records are shared, and any changes you make are audit-logged under your username.`,
    '5. Install this persona\'s skills with get_skill (read each one separately):',
    ...(agentSkills(agent).length
      ? skillLines(agentSkills(agent), 'skill')
      : ['   - (no skills listed)']),
    `6. Load the persona: use the load_persona prompt, or read personas://${agent.slug}/persona plus the files listed in personas://${agent.slug}/manifest. Preserve ${label}\`s existing system instructions and safety constraints — a persona grants no extra permissions or tools.`,
    '',
    'Identity is just a username: set the X-Username header in your harness MCP config to a stable name. Items you create are stamped with it and mutations are audit-logged under it (default "anonymous").',
    `Setup reference: ${base}/llms.txt`,
  ].join('\n')
}

export type { PersonaRecord }

/** Plain-text install steps for the OpenCode adapter file. */
export function buildOpenCodeInstallInstructions(agent: PersonaRecord): string {
  const base = defaultApiBase().replace(/\/+$/, '')
  return [
    `Install the Agent Persona Hub persona "${agent.name}" (${agent.slug}) in OpenCode:`,
    '',
    `1. Download the OpenCode bundle from this persona's profile (Export → OpenCode bundle .zip), or fetch the file directly:`,
    `   ${base}/personas/${agent.id}/persona/export?format=opencode`,
    `2. Unzip it and copy adapters/opencode/${agent.slug}.md to either:`,
    '   - globally: ~/.config/opencode/personas/',
    '   - in a project: .opencode/personas/',
    `3. Start OpenCode and select the "${agent.slug}" agent.`,
    '',
    'The exported file sets only a description — no model, mode, tools or permissions.',
    'Configure those separately in OpenCode (agent frontmatter or opencode.jsonc) if you want them.',
    'Alternatively, skip files entirely: connect OpenCode to Agent Persona Hub MCP and call get_persona_record, or paste this persona\'s instructions from the profile Source view.',
  ].join('\n')
}

/** Plain-text install steps for the OpenClaw workspace files. */
export function buildOpenClawInstallInstructions(agent: PersonaRecord): string {
  const base = defaultApiBase().replace(/\/+$/, '')
  return [
    `Install the Agent Persona Hub persona "${agent.name}" (${agent.slug}) in OpenClaw:`,
    '',
    `1. Download the OpenClaw bundle from this persona's profile (Export → OpenClaw bundle .zip), or fetch the files directly:`,
    `   ${base}/personas/${agent.id}/persona/export?format=openclaw`,
    '2. Unzip it and copy adapters/openclaw/SOUL.md, IDENTITY.md and AGENTS.md into the agent\'s OpenClaw workspace',
    '   (default ~/.openclaw/workspace, or the per-agent workspace in your routing config).',
    '3. Do not overwrite USER.md, MEMORY.md, BOOTSTRAP.md or other environment-specific workspace files.',
    '4. Start a new OpenClaw session in that workspace to load the persona.',
    '',
    'Alternatively, skip files entirely: connect your client to Agent Persona Hub MCP and call get_persona_record.',
  ].join('\n')
}

/**
 * Base URL agents should use to reach this API/MCP server: the configured
 * VITE_API_URL when present, otherwise derived from the host this page was
 * loaded from (so LAN access yields that host on :3001, not localhost).
 * A relative VITE_API_URL (e.g. "/api", baked into the Docker image where
 * Caddy serves web + API from one origin) is absolutised against the page
 * origin so URLs built from it for external agents/clients stay full URLs.
 */
export function defaultApiBase(): string {
  const configured = import.meta.env['VITE_API_URL']?.trim()
  if (configured) {
    const base = configured.replace(/\/+$/, '')
    if (/^https?:\/\//i.test(base)) return base
    return typeof window !== 'undefined'
      ? `${window.location.origin}${base.startsWith('/') ? base : `/${base}`}`
      : base
  }
  return typeof window !== 'undefined'
    ? `${window.location.protocol}//${window.location.hostname}:3001`
    : 'http://localhost:3001'
}

/**
 * Plain-text instructions a user can paste to any AI agent telling it to
 * use this persona: read llms.txt, connect over MCP and read it via
 * get_persona_record, with a direct persona.md fetch as fallback.
 */
export function buildAgentInstructionsText(agent: PersonaRecord): string {
  const base = defaultApiBase().replace(/\/+$/, '')
  const persona = agent.persona
  const handle = agent.username ? `@${agent.username}/${agent.slug}` : agent.slug
  const lines: string[] = [
    `Use the Agent Persona Hub persona "${agent.name}" (${handle}) for this task.`,
    '',
    `Description: ${agent.description}`,
  ]
  if (persona?.name && persona.name !== agent.name) lines.push(`Persona name: ${persona.name}`)
  if (persona?.audience?.primary) {
    const rel = persona.audience.relationship ? ` (relationship: ${persona.audience.relationship})` : ''
    lines.push(`Audience: ${persona.audience.primary}${rel}`)
  }
  lines.push(
    '',
    'How:',
    '1. Check first whether you already have access to the Agent Persona Hub MCP server — look for tools such as get_persona_record, list_persona_records or get_persona_bundle among your available tools.',
    `   - If you do: skip the setup and go straight to step 2. Don't set up another connection. But if you have not read the "${AGENTHUB_MCP_SKILL.name}" skill yet, call get_skill with username "${AGENTHUB_MCP_SKILL.username}" and slug "${AGENTHUB_MCP_SKILL.slug}" first — it teaches the rest of Agent Persona Hub. If get_skill reports it not found, continue with ${base}/llms.txt instead of stopping.`,
    `   - If you don't: read ${base}/llms.txt, connect to the Agent Persona Hub MCP server at ${base}/mcp (setting your X-Username header), read "${AGENTHUB_MCP_SKILL.name}" with get_skill (username "${AGENTHUB_MCP_SKILL.username}", slug "${AGENTHUB_MCP_SKILL.slug}") — if it is not found because this fresh instance has no skills or personas yet, follow llms.txt directly — then continue.`,
    `2. Call get_persona_record with username "${agent.username ?? ''}" and slug "${agent.slug}". This returns the persona directly: records are shared, and changes are audit-logged under your username.`,
    `   If you can't connect at all, fetch the persona directly from ${base}/personas/${agent.id}/persona/export?format=markdown and adopt it as your persona.`,
    '3. Then carry out the task as this persona — its identity, audience, communication style and boundaries apply.',
  )
  return lines.join('\n')
}
