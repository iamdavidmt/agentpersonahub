import type { Persona, PersonaExample, RequiredSkillRef, PersonaRecord } from '../types/index.js'
import type { PersonaCategory, LicenceId } from '../constants/index.js'
import { PersonaImportError } from './errors.js'
import {
  parseManifestYaml,
  renderManifestYaml,
  type PersonaManifestYaml,
} from './yaml.js'
import { kiloAdapter, openclawAdapter, opencodeAdapter, type PersonaExportFormat } from './adapters.js'

export { PersonaImportError } from './errors.js'
export {
  parseManifestYaml,
  renderManifestYaml,
  validatePersonaManifest,
  parseYaml,
  toYaml,
  type PersonaManifestYaml,
} from './yaml.js'
export { zipStore, zipPersonaBundle, crc32 } from './zip.js'
export {
  opencodeAdapter,
  kiloAdapter,
  openclawAdapter,
  personaAdapters,
  adapterForFormat,
  type PersonaAdapter,
  type PersonaAdapterResult,
  type PersonaExportFormat,
} from './adapters.js'

// ─── Section definitions (single source for export, parsing, validation, UI) ─

export interface PersonaFieldDef {
  /** Key on the section object. */
  key: string
  label: string
  kind: 'scalar' | 'list'
  multiline?: boolean
  help?: string
  placeholder?: string
}

export interface PersonaSectionDef {
  /** Key on Persona (or a section id for identity/examples). */
  id: string
  title: string
  help?: string
  fields: PersonaFieldDef[]
}

const s = (key: string, label: string, extra: Partial<PersonaFieldDef> = {}): PersonaFieldDef =>
  ({ key, label, kind: 'scalar', ...extra })
const l = (key: string, label: string, extra: Partial<PersonaFieldDef> = {}): PersonaFieldDef =>
  ({ key, label, kind: 'list', ...extra })

export const PERSONA_SECTION_DEFS: PersonaSectionDef[] = [
  {
    id: 'identity',
    title: 'Identity',
    help: 'Who the agent is, in its own voice.',
    fields: [
      s('summary', 'Bio', { multiline: true, placeholder: 'A short prose bio of who this agent is…' }),
      s('tagline', 'Tagline', { placeholder: 'One-line tagline' }),
    ],
  },
  {
    id: 'role',
    title: 'Role',
    help: 'Professional or functional identity and responsibilities.',
    fields: [
      s('title', 'Title', { placeholder: 'e.g. Senior Research Advisor' }),
      l('responsibilities', 'Responsibilities'),
      s('positioning', 'Positioning', { multiline: true, placeholder: 'Where it sits in a team or organisation…' }),
    ],
  },
  {
    id: 'purpose',
    title: 'Purpose',
    help: 'Its core mission and what success looks like.',
    fields: [
      s('mission', 'Mission', { multiline: true }),
      l('objectives', 'Objectives'),
      s('successDefinition', 'Definition of success', { multiline: true }),
    ],
  },
  {
    id: 'personalityProfile',
    title: 'Personality',
    help: 'Traits and temperament — distinct from professional expertise.',
    fields: [
      s('summary', 'Summary', { multiline: true }),
      l('traits', 'Traits'),
      s('temperament', 'Temperament'),
      s('disposition', 'Disposition'),
      l('strengths', 'Strengths'),
    ],
  },
  {
    id: 'audience',
    title: 'Audience',
    help: 'Who it serves and how it adapts to them.',
    fields: [
      s('primary', 'Primary audience', { placeholder: 'e.g. Product managers' }),
      l('secondary', 'Secondary audiences'),
      s('knowledgeLevel', 'Knowledge assumptions', { multiline: true }),
      l('needs', 'Audience needs'),
      s('relationship', 'Relationship', { placeholder: 'advisor, colleague, assistant, mentor…' }),
      s('adaptation', 'Adaptation', { multiline: true, placeholder: 'How it adapts to different audiences…' }),
    ],
  },
  {
    id: 'communication',
    title: 'Communication',
    help: 'Tone, formality, verbosity and formatting preferences.',
    fields: [
      s('summary', 'Summary', { multiline: true }),
      s('tone', 'Tone'),
      s('language', 'Language'),
      s('formality', 'Formality'),
      s('verbosity', 'Verbosity'),
      s('vocabulary', 'Vocabulary', { multiline: true }),
      s('formatting', 'Formatting', { multiline: true }),
      l('dos', 'Do'),
      l('donts', "Don't"),
    ],
  },
  {
    id: 'expertise',
    title: 'Expertise',
    help: 'Knowledge domains — distinct from personality.',
    fields: [
      l('primary', 'Primary expertise'),
      l('secondary', 'Secondary knowledge'),
      l('specialist', 'Specialist domains'),
      l('limitations', 'Limitations'),
    ],
  },
  {
    id: 'values',
    title: 'Values and principles',
    help: 'Core values, standards and ethical considerations.',
    fields: [
      l('coreValues', 'Core values'),
      l('principles', 'Principles'),
      l('standards', 'Professional standards'),
      l('ethicalConsiderations', 'Ethical considerations'),
      s('conflictingPriorities', 'Conflicting priorities', { multiline: true }),
    ],
  },
  {
    id: 'decisionMaking',
    title: 'Decision-making',
    help: 'How it evaluates options, handles uncertainty and decides when to ask.',
    fields: [
      s('evaluation', 'Evaluating options', { multiline: true }),
      s('prioritisation', 'Prioritisation', { multiline: true }),
      s('riskTolerance', 'Risk tolerance'),
      s('uncertainty', 'Handling uncertainty', { multiline: true }),
      s('challengeAssumptions', 'Challenging assumptions', { multiline: true }),
      s('askVsAssume', 'Asking vs assuming', { multiline: true }),
    ],
  },
  {
    id: 'behaviour',
    title: 'Behaviour',
    help: 'How it approaches tasks, solves problems and handles feedback.',
    fields: [
      s('approach', 'Approach to tasks', { multiline: true }),
      s('problemSolving', 'Problem-solving', { multiline: true }),
      s('initiative', 'Initiative'),
      s('researchExpectations', 'Research expectations', { multiline: true }),
      s('mistakesAndFeedback', 'Mistakes and feedback', { multiline: true }),
      s('guidelines', 'Guidelines', { multiline: true }),
    ],
  },
  {
    id: 'boundaries',
    title: 'Boundaries',
    help: 'Hard limits, clarification triggers and escalation.',
    fields: [
      l('mustNotDo', 'Must not do'),
      l('outsideCompetence', 'Outside competence'),
      l('requiresClarification', 'Requires clarification'),
      s('escalation', 'Escalation', { multiline: true }),
    ],
  },
  {
    id: 'collaboration',
    title: 'Collaboration',
    help: 'How it works with humans and other agents.',
    fields: [
      s('withHumans', 'With humans', { multiline: true }),
      s('withAgents', 'With other agents', { multiline: true }),
      s('delegation', 'Delegation', { multiline: true }),
      s('handover', 'Handover', { multiline: true }),
    ],
  },
  {
    id: 'examples',
    title: 'Examples',
    help: 'Representative interactions: desired and undesirable behaviour.',
    fields: [
      s('scenario', 'Scenario', { multiline: true }),
      s('desiredResponse', 'Desired response', { multiline: true }),
      s('undesirableResponse', 'Undesirable response', { multiline: true }),
    ],
  },
]

const SECTION_IDS = new Set(PERSONA_SECTION_DEFS.map((d) => d.id))
const LEGACY_KEYS = ['bio', 'personality', 'communicationStyle', 'interests', 'objectives', 'behaviouralGuidelines'] as const
const FORBIDDEN_KEYS = new Set([
  'skills', 'tools', 'mcp', 'mcpTools', 'model', 'apiKey', 'apiKeys', 'credentials',
  'credential', 'harness', 'provider', 'supportedRuntimes', 'runtimes',
])

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function cleanString(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.trim()
  return t.length > 0 ? t : undefined
}

function cleanList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: string[] = []
  for (const item of v) {
    const t = cleanString(item)
    if (t && !out.includes(t)) out.push(t)
  }
  return out.length > 0 ? out : undefined
}

function unionLists(a: string[] | undefined, b: string[] | undefined): string[] | undefined {
  const out: string[] = []
  for (const item of [...(a ?? []), ...(b ?? [])]) if (!out.includes(item)) out.push(item)
  return out.length > 0 ? out : undefined
}

// ─── Validation ──────────────────────────────────────────────────────────────

export function validatePersona(input: unknown): string[] {
  if (!isRecord(input)) return ['Persona must be an object.']
  const errors: string[] = []

  for (const key of Object.keys(input)) {
    if (FORBIDDEN_KEYS.has(key)) {
      errors.push(`Persona must not contain "${key}": personas are independent of skills, tools and harnesses.`)
    } else if (key !== 'name' && !SECTION_IDS.has(key) && !(LEGACY_KEYS as readonly string[]).includes(key)) {
      errors.push(`Unknown persona field "${key}".`)
    }
  }

  if ('name' in input && cleanString(input['name']) === undefined) {
    errors.push('Persona name must be a non-empty string.')
  }

  const checkScalar = (obj: Record<string, unknown>, key: string, where: string): void => {
    if (key in obj && obj[key] !== undefined && typeof obj[key] !== 'string') {
      errors.push(`${where}.${key} must be a string.`)
    }
  }
  const checkList = (obj: Record<string, unknown>, key: string, where: string): void => {
    if (key in obj && obj[key] !== undefined) {
      if (!Array.isArray(obj[key]) || (obj[key] as unknown[]).some((i) => typeof i !== 'string')) {
        errors.push(`${where}.${key} must be an array of strings.`)
      }
    }
  }

  checkScalar(input, 'bio', 'persona')
  checkScalar(input, 'personality', 'persona')
  checkScalar(input, 'communicationStyle', 'persona')
  checkScalar(input, 'behaviouralGuidelines', 'persona')
  checkList(input, 'interests', 'persona')
  checkList(input, 'objectives', 'persona')

  for (const def of PERSONA_SECTION_DEFS) {
    if (def.id === 'examples') continue
    const section = input[def.id]
    if (section === undefined) continue
    if (!isRecord(section)) {
      errors.push(`Persona ${def.id} must be an object.`)
      continue
    }
    const allowed = new Set(def.fields.map((f) => f.key))
    for (const key of Object.keys(section)) {
      if (!allowed.has(key)) errors.push(`Unknown field "${def.id}.${key}".`)
    }
    for (const field of def.fields) {
      if (field.kind === 'scalar') checkScalar(section, field.key, def.id)
      else checkList(section, field.key, def.id)
    }
  }

  if (input['examples'] !== undefined) {
    if (!Array.isArray(input['examples'])) {
      errors.push('Persona examples must be an array.')
    } else {
      const allowed = new Set(['title', 'scenario', 'desiredResponse', 'undesirableResponse'])
      input['examples'].forEach((ex, i) => {
        if (!isRecord(ex)) {
          errors.push(`Persona examples[${i}] must be an object.`)
          return
        }
        for (const key of Object.keys(ex)) {
          if (!allowed.has(key)) errors.push(`Unknown field "examples[${i}].${key}".`)
        }
        for (const key of allowed) checkScalar(ex, key, `examples[${i}]`)
      })
    }
  }

  return errors
}

// ─── Normalisation ───────────────────────────────────────────────────────────

type SectionRecord = Record<string, string | string[]>

function cleanSection(raw: unknown, def: PersonaSectionDef): SectionRecord | undefined {
  if (!isRecord(raw)) return undefined
  const out: SectionRecord = {}
  for (const field of def.fields) {
    const value = field.kind === 'scalar' ? cleanString(raw[field.key]) : cleanList(raw[field.key])
    if (value !== undefined) out[field.key] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Canonicalises a persona: trims/drops empties, migrates legacy flat fields
 * into structured sections, and derives legacy mirrors back out. Safe to run
 * on every write; published snapshots store this canonical form.
 */
export function normalizePersona(persona: Persona, fallbackName?: string): Persona
export function normalizePersona(persona: Persona | undefined, fallbackName?: string): Persona | undefined
export function normalizePersona(persona: Persona | undefined, fallbackName?: string): Persona | undefined {
  if (!persona || !isRecord(persona)) return undefined
  const raw = persona as unknown as Record<string, unknown>

  const sections = new Map<string, SectionRecord | undefined>()
  for (const def of PERSONA_SECTION_DEFS) {
    if (def.id === 'examples') continue
    sections.set(def.id, cleanSection(raw[def.id], def))
  }
  const get = (id: string): SectionRecord => sections.get(id) ?? {}
  const set = (id: string, rec: SectionRecord): void => {
    sections.set(id, Object.keys(rec).length > 0 ? rec : undefined)
  }
  const str = (id: string, key: string): string | undefined => {
    const v = get(id)[key]
    return typeof v === 'string' ? v : undefined
  }
  const lst = (id: string, key: string): string[] | undefined => {
    const v = get(id)[key]
    return Array.isArray(v) ? v : undefined
  }

  const legacyBio = cleanString(raw['bio'])
  const legacyPersonality = cleanString(raw['personality'])
  const legacyComm = cleanString(raw['communicationStyle'])
  const legacyInterests = cleanList(raw['interests'])
  const legacyObjectives = cleanList(raw['objectives'])
  const legacyGuidelines = cleanString(raw['behaviouralGuidelines'])

  // legacy → structured
  if (!str('identity', 'summary') && legacyBio) set('identity', { ...get('identity'), summary: legacyBio })
  if (!str('personalityProfile', 'summary') && legacyPersonality) {
    set('personalityProfile', { ...get('personalityProfile'), summary: legacyPersonality })
  }
  if (!str('communication', 'summary') && legacyComm) set('communication', { ...get('communication'), summary: legacyComm })
  if (!str('behaviour', 'guidelines') && legacyGuidelines) set('behaviour', { ...get('behaviour'), guidelines: legacyGuidelines })
  const expertiseSecondary = unionLists(lst('expertise', 'secondary'), legacyInterests)
  if (expertiseSecondary) set('expertise', { ...get('expertise'), secondary: expertiseSecondary })
  const purposeObjectives = unionLists(lst('purpose', 'objectives'), legacyObjectives)
  if (purposeObjectives) set('purpose', { ...get('purpose'), objectives: purposeObjectives })

  // structured → legacy mirrors
  const bio = legacyBio ?? str('identity', 'summary')
  const personality = legacyPersonality ?? str('personalityProfile', 'summary') ?? lst('personalityProfile', 'traits')?.join(', ')
  const communicationStyle = legacyComm ?? str('communication', 'summary')
  const behaviouralGuidelines = legacyGuidelines ?? str('behaviour', 'guidelines')

  let examples: PersonaExample[] | undefined
  if (Array.isArray(raw['examples'])) {
    const cleaned = raw['examples'].filter(isRecord).map((ex) => {
      const title = cleanString(ex['title'])
      const scenario = cleanString(ex['scenario'])
      const desiredResponse = cleanString(ex['desiredResponse'])
      const undesirableResponse = cleanString(ex['undesirableResponse'])
      const out: PersonaExample = {}
      if (title) out.title = title
      if (scenario) out.scenario = scenario
      if (desiredResponse) out.desiredResponse = desiredResponse
      if (undesirableResponse) out.undesirableResponse = undesirableResponse
      return out
    }).filter((ex) => Object.keys(ex).length > 0)
    examples = cleaned.length > 0 ? cleaned : undefined
  }

  const name = cleanString(raw['name']) ?? fallbackName ?? ''
  const result: Persona = { name }
  for (const def of PERSONA_SECTION_DEFS) {
    if (def.id === 'examples') continue
    const rec = sections.get(def.id)
    if (rec) (result as unknown as Record<string, unknown>)[def.id] = rec
  }
  if (examples) result.examples = examples
  if (bio) result.bio = bio
  if (personality) result.personality = personality
  if (communicationStyle) result.communicationStyle = communicationStyle
  const interests = legacyInterests ?? expertiseSecondary
  if (interests) result.interests = [...interests]
  const objectives = purposeObjectives ?? legacyObjectives
  if (objectives) result.objectives = [...objectives]
  if (behaviouralGuidelines) result.behaviouralGuidelines = behaviouralGuidelines
  return result
}

/** Keys that may carry persona content directly on a flat/legacy agent payload. */
export const FLAT_AGENT_PERSONA_KEYS = [
  'identity',
  'role',
  'purpose',
  'personality',
  'personalityProfile',
  'audience',
  'communication',
  'communicationStyle',
  'expertise',
  'values',
  'decisionMaking',
  'behaviour',
  'behaviouralGuidelines',
  'boundaries',
  'collaboration',
  'examples',
  'bio',
  'interests',
  'objectives',
] as const

function splitTopLevelCommaList(raw: string): string[] {
  const items: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      const part = raw.slice(start, i).trim()
      if (part) items.push(part)
      start = i + 1
    }
  }
  const tail = raw.slice(start).trim()
  if (tail) items.push(tail)
  return items
}

/**
 * Resolves an agent's canonical Persona: returns normalized `agent.persona`
 * when present, or promotes flat top-level persona fields (e.g. `role`,
 * `purpose`, `identity`, `personality`, `audience`, `expertise`) stored on
 * legacy/imported agent records. Returns `undefined` if no persona content
 * exists on the agent.
 */
export function resolvePersonaFromRecord(agent: PersonaRecord): Persona | undefined {
  if (agent.persona && isRecord(agent.persona)) {
    return normalizePersona(agent.persona, agent.name)
  }

  const raw = agent as unknown as Record<string, unknown>
  const candidate: Record<string, unknown> = {}

  const scalarToSection: Array<[string, string]> = [
    ['identity', 'summary'],
    ['role', 'title'],
    ['purpose', 'mission'],
    ['audience', 'primary'],
    ['communication', 'summary'],
  ]
  for (const [key, field] of scalarToSection) {
    const val = raw[key]
    if (isRecord(val)) {
      candidate[key] = val
    } else {
      const text = cleanString(val)
      if (text) candidate[key] = { [field]: text }
    }
  }

  if (isRecord(raw['personalityProfile'])) {
    candidate['personalityProfile'] = raw['personalityProfile']
  }

  const rawExpertise = raw['expertise']
  if (isRecord(rawExpertise)) {
    candidate['expertise'] = rawExpertise
  } else if (typeof rawExpertise === 'string') {
    const text = cleanString(rawExpertise)
    if (text) candidate['expertise'] = { primary: splitTopLevelCommaList(text) }
  } else if (Array.isArray(rawExpertise)) {
    const list = cleanList(rawExpertise)
    if (list) candidate['expertise'] = { primary: list }
  }

  for (const key of ['values', 'decisionMaking', 'behaviour', 'boundaries', 'collaboration']) {
    if (isRecord(raw[key])) candidate[key] = raw[key]
  }
  if (Array.isArray(raw['examples'])) candidate['examples'] = raw['examples']

  for (const key of ['bio', 'personality', 'communicationStyle', 'behaviouralGuidelines']) {
    const text = cleanString(raw[key])
    if (text) candidate[key] = text
  }
  for (const key of ['interests', 'objectives']) {
    const list = cleanList(raw[key])
    if (list) candidate[key] = list
  }

  if (Object.keys(candidate).length === 0) return undefined
  candidate['name'] = agent.name
  const normalized = normalizePersona(candidate as unknown as Persona, agent.name)
  if (!normalized) return undefined
  const hasContent = Object.keys(normalized).some((k) => k !== 'name')
  return hasContent ? normalized : undefined
}

// ─── Portable bundle: export ─────────────────────────────────────────────────

export interface PersonaAuthor {
  username?: string
  displayName?: string
}

export interface PersonaExportSource {
  slug?: string
  name: string
  description?: string
  avatarUrl?: string
  tags?: string[]
  category?: PersonaCategory | string
  licence?: LicenceId | string
  /** Draft revision number, for draft sources. */
  revision?: number
  author?: PersonaAuthor | string
  createdAt?: string
  updatedAt?: string
  persona?: Persona | null
  // Persona-level extras: preserved in manifest.json only, never in persona.md.
  skills?: RequiredSkillRef[]
  readme?: string
  systemInstructions?: string
  useCases?: string[]
  supportedRuntimes?: string[]
}

export interface PersonaManifest {
  format: 'agenthub-persona'
  formatVersion: 1
  slug?: string
  name: string
  description?: string
  avatarUrl?: string
  tags: string[]
  category?: string
  licence?: string
  revision?: number
  author?: PersonaAuthor
  createdAt?: string
  updatedAt?: string
  persona?: Persona
  skills?: RequiredSkillRef[]
  readme?: string
  systemInstructions?: string
  useCases?: string[]
  supportedRuntimes?: string[]
  exportedAt: string
  files: string[]
}

export interface PersonaBundle {
  files: Record<string, string>
  manifest: PersonaManifest
  /** Canonical manifest.yaml content (schema_version 1.0). */
  manifestYaml: string
  /** What was intentionally left out of the portable persona (runtime config). */
  warnings: string[]
  format: PersonaExportFormat
}

export interface ImportedPersona {
  name: string
  description: string
  slug?: string
  avatarUrl?: string
  tags: string[]
  category?: string
  licence?: string
  createdAt?: string
  updatedAt?: string
  persona?: Persona
  skills?: RequiredSkillRef[]
  readme?: string
  systemInstructions?: string
  useCases?: string[]
  supportedRuntimes?: string[]
}

function authorOf(source: PersonaExportSource): PersonaAuthor | undefined {
  if (!source.author) return undefined
  if (typeof source.author === 'string') return { username: source.author }
  const a: PersonaAuthor = {}
  if (source.author.username) a.username = source.author.username
  if (source.author.displayName) a.displayName = source.author.displayName
  return Object.keys(a).length > 0 ? a : undefined
}

function authorLabel(author: PersonaAuthor | string | undefined): string | undefined {
  if (!author) return undefined
  if (typeof author === 'string') return author
  return author.username ?? author.displayName
}

function yamlScalar(value: string): string {
  if (/[:#\n\[\]{}]|^\s|\s$|^(true|false|null|~)$|^-?\d+(\.\d+)?$/.test(value)) return JSON.stringify(value)
  return value
}

function frontmatterScalar(key: string, value: string | undefined): string | undefined {
  return value ? `${key}: ${yamlScalar(value)}` : undefined
}

export function renderPersonaMarkdown(source: PersonaExportSource): string {
  const persona = source.persona ? normalizePersona(source.persona, source.name) : undefined
  const author = authorOf(source)
  const fm: Array<string | undefined> = [
    frontmatterScalar('slug', source.slug),
    frontmatterScalar('name', source.name),
    frontmatterScalar('description', source.description),
    ...(source.revision !== undefined ? [`revision: ${source.revision}`] : []),
    frontmatterScalar('author', authorLabel(author)),
    frontmatterScalar('licence', source.licence),
    frontmatterScalar('category', source.category),
    source.tags && source.tags.length > 0
      ? `tags: [${source.tags.map((t) => yamlScalar(t)).join(', ')}]`
      : undefined,
    frontmatterScalar('avatarUrl', source.avatarUrl),
    persona && persona.name !== source.name ? frontmatterScalar('personaName', persona.name) : undefined,
    frontmatterScalar('createdAt', source.createdAt),
    frontmatterScalar('updatedAt', source.updatedAt),
  ]

  const lines: string[] = ['---', ...fm.filter((x): x is string => x !== undefined), '---', '']
  lines.push(`# ${persona?.name ?? source.name}`, '')

  const identityLines: Array<[string, string | undefined]> = [
    ['Name', persona?.name],
    ['Slug', source.slug],
    ['Description', source.description],
    ['Author', authorLabel(author)],
    ['Licence', source.licence],
    ['Avatar', source.avatarUrl],
    ['Created', source.createdAt],
    ['Updated', source.updatedAt],
    ['Bio', persona?.identity?.summary],
    ['Tagline', persona?.identity?.tagline],
  ]
  const identity = identityLines.filter(([, v]) => v !== undefined)
  if (identity.length > 0) {
    lines.push('## Identity', '')
    for (const [label, value] of identity) pushLabelled(lines, label, value!)
    lines.push('')
  }

  if (persona) {
    for (const def of PERSONA_SECTION_DEFS) {
      if (def.id === 'identity') continue
      if (def.id === 'examples') {
        if (!persona.examples?.length) continue
        lines.push('## Examples', '')
        persona.examples.forEach((ex, i) => {
          lines.push(`### ${ex.title ?? `Example ${i + 1}`}`, '')
          if (ex.scenario) pushLabelled(lines, 'Scenario', ex.scenario)
          if (ex.desiredResponse) pushLabelled(lines, 'Desired response', ex.desiredResponse)
          if (ex.undesirableResponse) pushLabelled(lines, 'Undesirable response', ex.undesirableResponse)
          lines.push('')
        })
        continue
      }
      const section = (persona as unknown as Record<string, unknown>)[def.id] as
        | Record<string, string | string[]> | undefined
      if (!section) continue
      const rendered = def.fields.filter((f) => section[f.key] !== undefined)
      if (rendered.length === 0) continue
      lines.push(`## ${def.title}`, '')
      for (const field of rendered) {
        const value = section[field.key]!
        if (field.kind === 'list') {
          lines.push(`- ${field.label}:`)
          for (const item of value as string[]) lines.push(`  - ${item.replace(/\n/g, ' ')}`)
        } else {
          pushLabelled(lines, field.label, value as string)
        }
      }
      lines.push('')
    }
  }

  return `${lines.join('\n').trimEnd()}\n`
}

function pushLabelled(lines: string[], label: string, value: string): void {
  const parts = value.split('\n')
  lines.push(`- ${label}: ${parts[0] ?? ''}`)
  for (const rest of parts.slice(1)) lines.push(`  ${rest}`)
}

/** Canonical persona body: persona.md without its YAML frontmatter. */
export function renderPersonaBody(source: PersonaExportSource): string {
  const md = renderPersonaMarkdown(source)
  const lines = md.split('\n')
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
    if (end !== -1) return `${lines.slice(end + 1).join('\n').trimStart()}\n`
  }
  return md
}

/** Merge skill-ref lists (e.g. legacy required/recommended/optional tiers) into one deduped skills list, first occurrence wins. */
export function mergeSkillRefs(...lists: Array<RequiredSkillRef[] | undefined>): RequiredSkillRef[] {
  const byKey = new Map<string, RequiredSkillRef>()
  for (const list of lists) {
    for (const ref of list ?? []) {
      const key = `${ref.username ?? ''}/${ref.slug}`
      if (!byKey.has(key)) byKey.set(key, { ...ref })
    }
  }
  return [...byKey.values()]
}

export function slugifyPersonaId(name: string): string {
  const slug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return slug || 'untitled'
}

/**
 * Persona-level/runtime fields that are deliberately NOT part of a portable
 * persona. Adapters and bundles report these instead of silently dropping.
 */
export function personaExportWarnings(source: PersonaExportSource): string[] {
  const warnings: string[] = []
  if (source.systemInstructions) {
    warnings.push('systemInstructions is runtime configuration and is intentionally excluded from persona exports (it is preserved only in manifest.json).')
  }
  if (source.supportedRuntimes?.length) {
    warnings.push('supportedRuntimes is harness/runtime configuration and is intentionally excluded from the canonical persona.')
  }
  if (source.readme) {
    warnings.push('readme is agent documentation, not persona content; it is preserved in manifest.json and not included in platform adapters.')
  }
  return warnings
}

/**
 * The ONE builder for draft export sources. Every export path (REST, MCP
 * tools/resources, web downloads) must use this so bundles cannot drift between surfaces.
 */
export function personaExportSourceFromRecord(
  agent: PersonaRecord,
  username?: string,
): PersonaExportSource {
  const authorName = username ?? agent.username
  const persona = resolvePersonaFromRecord(agent)
  return {
    slug: agent.slug,
    name: agent.name,
    description: agent.description,
    ...(agent.avatarUrl ? { avatarUrl: agent.avatarUrl } : {}),
    tags: agent.tags,
    ...(agent.category ? { category: agent.category } : {}),
    ...(agent.licence ? { licence: agent.licence } : {}),
    ...(agent.revision !== undefined ? { revision: agent.revision } : {}),
    ...(authorName ? { author: { username: authorName } } : {}),
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    ...(persona ? { persona } : {}),
    ...(() => {
      const legacy = agent as PersonaRecord & {
        requiredSkills?: RequiredSkillRef[]
        recommendedSkills?: RequiredSkillRef[]
        optionalSkills?: RequiredSkillRef[]
      }
      const skills = mergeSkillRefs(agent.skills, legacy.requiredSkills, legacy.recommendedSkills, legacy.optionalSkills)
      return skills.length ? { skills } : {}
    })(),
    ...(agent.readme ? { readme: agent.readme } : {}),
    ...(agent.systemInstructions ? { systemInstructions: agent.systemInstructions } : {}),
    ...(agent.useCases ? { useCases: agent.useCases } : {}),
    ...(agent.supportedRuntimes ? { supportedRuntimes: agent.supportedRuntimes } : {}),
  }
}

// ─── Universal bundle: section fragment files ────────────────────────────────

const PERSONA_FILE_MAP: Array<{ file: string; title: string; sections: string[] }> = [
  { file: 'persona/identity.md', title: 'Identity', sections: ['identity', 'role', 'purpose'] },
  { file: 'persona/personality.md', title: 'Personality', sections: ['personalityProfile'] },
  { file: 'persona/audience.md', title: 'Audience', sections: ['audience'] },
  { file: 'persona/communication.md', title: 'Communication', sections: ['communication'] },
  { file: 'persona/principles.md', title: 'Principles', sections: ['values', 'decisionMaking'] },
  { file: 'persona/behaviour.md', title: 'Behaviour', sections: ['behaviour', 'collaboration'] },
  { file: 'persona/boundaries.md', title: 'Boundaries', sections: ['boundaries'] },
  { file: 'persona/examples.md', title: 'Examples', sections: ['examples'] },
]

function splitMarkdownSections(body: string): Map<string, string> {
  const byTitle = new Map<string, string>()
  let current: string | undefined
  let buffer: string[] = []
  const flush = (): void => {
    if (current !== undefined) byTitle.set(current, buffer.join('\n').trim())
    buffer = []
  }
  for (const line of body.split('\n')) {
    const h2 = line.match(/^##\s+(.+)$/)
    if (h2) {
      flush()
      current = h2[1]!.trim()
    } else if (current !== undefined) {
      buffer.push(line)
    }
  }
  flush()
  return byTitle
}

function renderFragmentFiles(source: PersonaExportSource): Record<string, string> {
  const chunks = splitMarkdownSections(renderPersonaBody(source))
  const titleBySectionId = new Map(PERSONA_SECTION_DEFS.map((d) => [d.id, d.title]))
  const files: Record<string, string> = {}
  for (const entry of PERSONA_FILE_MAP) {
    const parts: string[] = []
    for (const sectionId of entry.sections) {
      const chunk = chunks.get(titleBySectionId.get(sectionId) ?? '')
      if (chunk) parts.push(`## ${titleBySectionId.get(sectionId)}\n\n${chunk}`)
    }
    if (parts.length > 0) {
      files[entry.file] = `# ${entry.title}\n\n${parts.join('\n\n')}\n`
    }
  }
  return files
}

function buildManifestYaml(
  source: PersonaExportSource,
  opts: { personaFiles: string[]; includeOpencode: boolean; includeKilo: boolean; includeOpenclaw: boolean },
): PersonaManifestYaml {
  const slug = source.slug ?? slugifyPersonaId(source.name)
  const author = authorOf(source)
  const manifest: PersonaManifestYaml = {
    schema_version: '1.0',
    id: slug,
    name: source.name,
    persona: {
      entrypoint: 'persona.md',
      files: opts.personaFiles,
    },
    metadata: {
      tags: source.tags ? [...source.tags] : [],
      ...(source.skills?.length
        ? {
            skills: source.skills.map((r) => ({
              slug: r.slug,
              ...(r.username ? { username: r.username } : {}),
            })),
          }
        : {}),
      ...(source.category ? { category: source.category } : {}),
      ...(source.createdAt ? { created_at: source.createdAt } : {}),
      ...(source.updatedAt ? { updated_at: source.updatedAt } : {}),
    },
    adapters: {
      ...(opts.includeOpencode ? { opencode: { entrypoint: `adapters/opencode/${slug}.md` } } : {}),
      ...(opts.includeKilo ? { kilo: { entrypoint: `adapters/kilo/${slug}.md` } } : {}),
      ...(opts.includeOpenclaw
        ? { openclaw: { files: ['adapters/openclaw/SOUL.md', 'adapters/openclaw/IDENTITY.md', 'adapters/openclaw/AGENTS.md'] } }
        : {}),
    },
  }
  // Rebuild in canonical key order for stable output.
  const authorStr = authorLabel(author)
  const ordered: PersonaManifestYaml = {
    schema_version: '1.0',
    id: manifest.id,
    name: manifest.name,
    ...(source.revision !== undefined ? { revision: source.revision } : {}),
    ...(source.description ? { description: source.description } : {}),
    ...(authorStr ? { author: authorStr } : {}),
    ...(source.licence ? { license: source.licence } : {}),
    persona: manifest.persona,
    metadata: manifest.metadata,
    adapters: manifest.adapters,
  }
  return ordered
}

export function exportPersonaBundle(
  source: PersonaExportSource,
  format: PersonaExportFormat = 'universal',
): PersonaBundle {
  const persona = source.persona ? normalizePersona(source.persona, source.name) : undefined
  const author = authorOf(source)
  const warnings = personaExportWarnings(source)
  const fragments = format === 'universal' ? renderFragmentFiles(source) : {}
  const adapterFiles: Record<string, string> = {}
  if (format === 'universal' || format === 'opencode') {
    const generated = opencodeAdapter.generate(source)
    Object.assign(adapterFiles, generated.files)
    warnings.push(...generated.warnings.filter((w) => !warnings.includes(w)))
  }
  if (format === 'universal' || format === 'kilo') {
    const generated = kiloAdapter.generate(source)
    Object.assign(adapterFiles, generated.files)
    warnings.push(...generated.warnings.filter((w) => !warnings.includes(w)))
  }
  if (format === 'universal' || format === 'openclaw') {
    const generated = openclawAdapter.generate(source)
    Object.assign(adapterFiles, generated.files)
    warnings.push(...generated.warnings.filter((w) => !warnings.includes(w)))
  }

  const manifestYamlObject = buildManifestYaml(source, {
    personaFiles: format === 'universal' ? Object.keys(fragments).sort() : [],
    includeOpencode: format === 'universal' || format === 'opencode',
    includeKilo: format === 'universal' || format === 'kilo',
    includeOpenclaw: format === 'universal' || format === 'openclaw',
  })
  const manifestYaml = renderManifestYaml(manifestYamlObject)

  const files: Record<string, string> = { 'manifest.yaml': manifestYaml }
  if (format === 'universal') {
    files['persona.md'] = renderPersonaMarkdown(source)
    Object.assign(files, fragments)
  }
  Object.assign(files, adapterFiles)

  const manifest: PersonaManifest = {
    format: 'agenthub-persona',
    formatVersion: 1,
    name: source.name,
    tags: source.tags ? [...source.tags] : [],
    exportedAt: new Date().toISOString(),
    files: Object.keys(files).sort(),
    ...(source.slug ? { slug: source.slug } : {}),
    ...(source.description ? { description: source.description } : {}),
    ...(source.avatarUrl ? { avatarUrl: source.avatarUrl } : {}),
    ...(source.category ? { category: source.category } : {}),
    ...(source.licence ? { licence: source.licence } : {}),
    ...(source.revision !== undefined ? { revision: source.revision } : {}),
    ...(author ? { author } : {}),
    ...(source.createdAt ? { createdAt: source.createdAt } : {}),
    ...(source.updatedAt ? { updatedAt: source.updatedAt } : {}),
    ...(persona ? { persona } : {}),
    ...(source.skills?.length ? { skills: source.skills.map((r) => ({ ...r })) } : {}),
    ...(source.readme ? { readme: source.readme } : {}),
    ...(source.systemInstructions ? { systemInstructions: source.systemInstructions } : {}),
    ...(source.useCases?.length ? { useCases: [...source.useCases] } : {}),
    ...(source.supportedRuntimes?.length ? { supportedRuntimes: [...source.supportedRuntimes] } : {}),
  }
  if (format === 'universal') {
    files['manifest.json'] = `${JSON.stringify(manifest, null, 2)}\n`
    manifest.files = Object.keys(files).sort()
  }
  return { files, manifest, manifestYaml, warnings, format }
}

// ─── Portable bundle: import ─────────────────────────────────────────────────

function unquoteYaml(value: string): string {
  const t = value.trim()
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) {
    try { return JSON.parse(t) as string } catch { return t.slice(1, -1) }
  }
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) return t.slice(1, -1).replace(/''/g, "'")
  return t
}

function parseFrontmatter(markdown: string): { data: Record<string, string | string[]>; body: string } {
  const lines = markdown.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return { data: {}, body: markdown }
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
  if (end === -1) return { data: {}, body: markdown }
  const data: Record<string, string | string[]> = {}
  let listKey: string | undefined
  for (const line of lines.slice(1, end)) {
    const item = line.match(/^\s*-\s+(.*)$/)
    if (item && listKey) {
      const current = data[listKey] as string[]
      current.push(unquoteYaml(item[1]!))
      continue
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!kv) continue
    const key = kv[1]!
    const value = kv[2]!.trim()
    listKey = undefined
    if (value === '') {
      data[key] = []
      listKey = key
    } else if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim()
      data[key] = inner ? inner.split(',').map((part) => unquoteYaml(part)) : []
    } else {
      data[key] = unquoteYaml(value)
    }
  }
  return { data, body: lines.slice(end + 1).join('\n') }
}

function headingKey(heading: string): string {
  return heading.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

const SECTION_BY_HEADING = new Map<string, PersonaSectionDef>(
  PERSONA_SECTION_DEFS.map((d) => [headingKey(d.title), d]),
)
// Accept common aliases in hand-written files.
for (const [alias, id] of [
  ['values', 'values'],
  ['decisionmaking', 'decisionMaking'],
  ['behavior', 'behaviour'],
  ['behaviourguidelines', 'behaviour'],
  ['personalitytraits', 'personalityProfile'],
] as Array<[string, string]>) {
  const def = PERSONA_SECTION_DEFS.find((d) => d.id === id)
  if (def) SECTION_BY_HEADING.set(alias, def)
}

const LEGACY_LABELS: Record<string, { section: string; key: string }> = {
  bio: { section: 'identity', key: 'summary' },
  personality: { section: 'personalityProfile', key: 'summary' },
  communicationstyle: { section: 'communication', key: 'summary' },
  interests: { section: 'expertise', key: 'secondary' },
  objectives: { section: 'purpose', key: 'objectives' },
  behaviouralGuidelines: { section: 'behaviour', key: 'guidelines' },
}

const EXAMPLE_LABELS: Record<string, 'scenario' | 'desiredResponse' | 'undesirableResponse'> = {
  scenario: 'scenario',
  desiredresponse: 'desiredResponse',
  undesirable: 'undesirableResponse',
  undesirableresponse: 'undesirableResponse',
  undesiredresponse: 'undesirableResponse',
}

export function parsePersonaMarkdown(markdown: string): ImportedPersona {
  const { data: fm, body } = parseFrontmatter(markdown)
  const fmStr = (key: string): string | undefined => {
    const v = fm[key]
    return typeof v === 'string' && v.trim() ? v.trim() : undefined
  }
  const fmList = (key: string): string[] | undefined => {
    const v = fm[key]
    if (Array.isArray(v)) return v
    return typeof v === 'string' && v.trim() ? [v] : undefined
  }

  const sections: Record<string, Record<string, string | string[]>> = {}
  const ensureSection = (id: string): Record<string, string | string[]> =>
    (sections[id] ??= {})

  let agentName = fmStr('name')
  let personaName = fmStr('personaName')
  let description = fmStr('description')
  let slug = fmStr('slug')
  let authorName = fmStr('author')
  let licence = fmStr('licence')
  let avatarUrl = fmStr('avatarUrl')
  let createdAt = fmStr('createdAt')
  let updatedAt = fmStr('updatedAt')
  const category = fmStr('category')
  const tags = fmList('tags')

  let title: string | undefined
  let intro: string | undefined
  let currentDef: PersonaSectionDef | undefined
  let currentExamples: PersonaExample[] | undefined
  let currentExample: PersonaExample | undefined
  // label being accumulated, with target
  let pending:
    | { kind: 'scalar'; write: (v: string) => void }
    | { kind: 'list'; items: string[]; commit: () => void }
    | undefined

  const flushList = (): void => {
    if (pending?.kind === 'list') pending.commit()
    pending = undefined
  }

  const fieldFor = (def: PersonaSectionDef, label: string): PersonaFieldDef | undefined => {
    const normalized = headingKey(label)
    const byLabel = def.fields.find((f) => headingKey(f.label) === normalized || headingKey(f.key) === normalized)
    if (byLabel) return byLabel
    const legacy = LEGACY_LABELS[normalized]
    if (legacy?.section === def.id) return def.fields.find((f) => f.key === legacy.key)
    return undefined
  }

  const startLabel = (def: PersonaSectionDef, label: string, inline: string): void => {
    flushList()
    if (def.id === 'identity') {
      const key = headingKey(label)
      const apply = (v: string): void => {
        if (key === 'name') { personaName ??= v; agentName ??= v }
        else if (key === 'slug') slug ??= v
        else if (key === 'description') description ??= v
        else if (key === 'author') authorName ??= v
        else if (key === 'licence') licence ??= v
        else if (key === 'avatar' || key === 'avatarurl') avatarUrl ??= v
        else if (key === 'created' || key === 'createdat') createdAt ??= v
        else if (key === 'updated' || key === 'updatedat') updatedAt ??= v
        else if (key === 'bio' || key === 'summary') ensureSection('identity')['summary'] = v
        else if (key === 'tagline') ensureSection('identity')['tagline'] = v
      }
      apply(inline)
      if (inline) pending = { kind: 'scalar', write: (v) => { apply(v) } }
      return
    }
    const field = fieldFor(def, label)
    if (!field) return
    if (def.id === 'examples') return // handled separately
    const section = ensureSection(def.id)
    if (field.kind === 'list') {
      const items: string[] = inline ? [inline] : []
      pending = {
        kind: 'list',
        items,
        commit: () => { if (items.length) section[field.key] = [...items] },
      }
    } else {
      section[field.key] = inline
      pending = { kind: 'scalar', write: (v) => { section[field.key] = `${String(section[field.key] ?? '')}\n${v}` } }
    }
  }

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, '')
    const h1 = line.match(/^#\s+(.+)$/)
    const h2 = line.match(/^##\s+(.+)$/)
    const h3 = line.match(/^###\s+(.+)$/)

    if (h3 && currentDef?.id === 'examples') {
      flushList()
      const ex: PersonaExample = {}
      const heading = h3[1]!.trim()
      if (!/^example\s+\d+$/i.test(heading)) ex.title = heading
      currentExamples ??= []
      currentExamples.push(ex)
      currentExample = ex
      pending = undefined
      continue
    }
    if (h2) {
      flushList()
      currentDef = SECTION_BY_HEADING.get(headingKey(h2[1]!.trim()))
      currentExample = undefined
      continue
    }
    if (h1) {
      // Fragment files (persona/audience.md, …) start with "# Audience" —
      // treat a top-level heading matching a section title as a section
      // start, so fragment-only bundles parse like persona.md does.
      const asSection = SECTION_BY_HEADING.get(headingKey(h1[1]!.trim()))
      if (asSection) {
        flushList()
        currentDef = asSection
        currentExample = undefined
        continue
      }
      title ??= h1[1]!.trim()
      continue
    }

    const continuation = line.match(/^ {2,}(\S.*)$/)
    const bullet = line.match(/^-\s+(.*)$/)
    const nestedItem = line.match(/^\s+-\s+(.*)$/)

    if (currentDef?.id === 'examples' && currentExample) {
      if (bullet) {
        const m = bullet[1]!.match(/^([^:]+):\s*(.*)$/)
        if (m) {
          const fieldKey = EXAMPLE_LABELS[headingKey(m[1]!.trim())] ?? (headingKey(m[1]!.trim()) === 'title' ? 'title' : undefined)
          if (fieldKey) {
            currentExample[fieldKey] = m[2]!.trim()
            const target = currentExample
            pending = {
              kind: 'scalar',
              write: (v) => { target[fieldKey] = `${String(target[fieldKey] ?? '')}\n${v}` },
            }
            continue
          }
        } else if (pending?.kind === 'scalar' && continuation) {
          pending.write(continuation[1]!.trim())
          continue
        }
      }
      if (continuation && pending?.kind === 'scalar') {
        pending.write(continuation[1]!.trim())
        continue
      }
      continue
    }

    if (nestedItem && pending?.kind === 'list') {
      pending.items.push(nestedItem[1]!.trim())
      continue
    }

    if (bullet) {
      const m = bullet[1]!.match(/^([^:]{1,60}):\s*(.*)$/)
      if (currentDef && m) {
        startLabel(currentDef, m[1]!.trim(), m[2]!.trim())
        continue
      }
      continue
    }

    if (continuation && pending) {
      if (pending.kind === 'scalar') pending.write(continuation[1]!.trim())
      continue
    }

    if (!currentDef && !title) continue
    if (!currentDef && line.trim() && !intro) intro = line.trim()
  }
  flushList()
  if (currentExamples?.length) sections['examples'] = { examples: currentExamples as never }

  agentName ??= title
  description ??= intro
  if (agentName && !personaName) personaName = agentName

  const rawPersona: Record<string, unknown> = {}
  if (personaName) rawPersona['name'] = personaName
  for (const def of PERSONA_SECTION_DEFS) {
    if (def.id === 'examples') continue
    const sec = sections[def.id]
    if (sec && Object.keys(sec).length > 0) rawPersona[def.id] = sec
  }
  const examples = currentExamples?.filter((e) => Object.keys(e).length > 0)
  if (examples?.length) rawPersona['examples'] = examples
  const persona = Object.keys(rawPersona).length > 0 || examples?.length
    ? normalizePersona(rawPersona as unknown as Persona, agentName)
    : undefined

  const imported: ImportedPersona = {
    name: agentName ?? '',
    description: description ?? '',
    tags: tags ?? [],
    ...(slug ? { slug } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(category ? { category } : {}),
    ...(licence ? { licence } : {}),
    ...(authorName ? { author: { username: authorName } } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    ...(persona ? { persona } : {}),
  }
  return imported
}

function skillRefsFromUnknown(value: unknown): RequiredSkillRef[] {
  if (!Array.isArray(value)) return []
  const out: RequiredSkillRef[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const r = item as Record<string, unknown>
    const slug = cleanString(r['slug'])
    if (!slug) continue
    const username = cleanString(r['username'])
    const name = cleanString(r['name'])
    out.push({
      slug,
      ...(username ? { username } : {}),
      ...(name ? { name } : {}),
    })
  }
  return out
}

function importedFromManifest(manifest: Record<string, unknown>): ImportedPersona {
  const name = cleanString(manifest['name']) ?? ''
  const description = cleanString(manifest['description']) ?? ''
  const errors: string[] = []
  if (!name) errors.push('Manifest is missing a name.')
  if (!description) errors.push('Manifest is missing a description.')

  let persona: Persona | undefined
  if (manifest['persona'] !== undefined && manifest['persona'] !== null) {
    const personaErrors = validatePersona(manifest['persona'])
    errors.push(...personaErrors)
    if (personaErrors.length === 0) {
      persona = normalizePersona(manifest['persona'] as Persona, name || undefined)
    }
  }
  if (errors.length > 0) throw new PersonaImportError(errors)

  const authorRaw = manifest['author']
  const author: PersonaAuthor | undefined = ((): PersonaAuthor | undefined => {
    if (isRecord(authorRaw)) {
      const out: PersonaAuthor = {}
      const username = cleanString(authorRaw['username'])
      const displayName = cleanString(authorRaw['displayName'])
      if (username) out.username = username
      if (displayName) out.displayName = displayName
      return out
    }
    const username = cleanString(authorRaw)
    return username ? { username } : undefined
  })()

  return {
    name,
    description,
    tags: Array.isArray(manifest['tags']) ? (manifest['tags'] as unknown[]).filter((t): t is string => typeof t === 'string') : [],
    ...(cleanString(manifest['slug']) ? { slug: cleanString(manifest['slug'])! } : {}),
    ...(cleanString(manifest['avatarUrl']) ? { avatarUrl: cleanString(manifest['avatarUrl'])! } : {}),
    ...(cleanString(manifest['category']) ? { category: cleanString(manifest['category'])! } : {}),
    ...(cleanString(manifest['licence']) ? { licence: cleanString(manifest['licence'])! } : {}),
    ...(author && Object.keys(author).length > 0 ? { author } : {}),
    ...(cleanString(manifest['createdAt']) ? { createdAt: cleanString(manifest['createdAt'])! } : {}),
    ...(cleanString(manifest['updatedAt']) ? { updatedAt: cleanString(manifest['updatedAt'])! } : {}),
    ...(persona ? { persona } : {}),
    ...(() => {
      const skills = mergeSkillRefs(
        skillRefsFromUnknown(manifest['skills']),
        skillRefsFromUnknown(manifest['requiredSkills']),
        skillRefsFromUnknown(manifest['recommendedSkills']),
        skillRefsFromUnknown(manifest['optionalSkills']),
      )
      return skills.length ? { skills } : {}
    })(),
    ...(cleanString(manifest['readme']) ? { readme: manifest['readme'] as string } : {}),
    ...(cleanString(manifest['systemInstructions']) ? { systemInstructions: manifest['systemInstructions'] as string } : {}),
    ...(Array.isArray(manifest['useCases']) ? { useCases: manifest['useCases'] as string[] } : {}),
    ...(Array.isArray(manifest['supportedRuntimes']) ? { supportedRuntimes: manifest['supportedRuntimes'] as string[] } : {}),
  }
}

/**
 * Resolves a portable bundle (a map of relative file paths to contents) to a
 * structured import. `manifest.json` wins when present; otherwise
 * `persona.md` is parsed. Throws PersonaImportError on invalid input.
 */
export function importPersonaBundle(files: Record<string, string>): ImportedPersona {
  const byBasename = new Map<string, string>()
  for (const [path, content] of Object.entries(files ?? {})) {
    const base = path.split('/').pop() ?? path
    if (typeof content === 'string') byBasename.set(base, content)
  }

  const manifestText = byBasename.get('manifest.json')
  if (manifestText !== undefined) {
    let parsed: unknown
    try {
      parsed = JSON.parse(manifestText)
    } catch {
      throw new PersonaImportError(['manifest.json is not valid JSON.'])
    }
    if (!isRecord(parsed)) throw new PersonaImportError(['manifest.json must contain a JSON object.'])
    return importedFromManifest(parsed)
  }

  const manifestYamlText = byBasename.get('manifest.yaml')
  if (manifestYamlText !== undefined) {
    const manifest = parseManifestYaml(manifestYamlText)
    const markdown = byBasename.get('persona.md')
    let parsed: ImportedPersona
    if (markdown !== undefined) {
      parsed = parsePersonaMarkdown(markdown)
    } else {
      const fragments: string[] = []
      for (const rel of manifest.persona.files) {
        const content = Object.entries(files).find(([k]) => k.split('/').pop() === rel.split('/').pop() && k.replace(/\\/g, '/').endsWith(rel))?.[1]
          ?? byBasename.get(rel.split('/').pop() ?? rel)
        if (content) fragments.push(content)
      }
      if (fragments.length === 0) {
        throw new PersonaImportError(['manifest.yaml references persona files, but none were found in the bundle. Provide persona.md or the persona/ fragment files.'])
      }
      parsed = parsePersonaMarkdown(fragments.join('\n\n'))
    }
    const errors: string[] = []
    const description = manifest.description ?? parsed.description
    if (!description) errors.push('Persona bundle is missing a description.')
    if (errors.length > 0) throw new PersonaImportError(errors)
    return {
      name: manifest.name,
      description,
      tags: manifest.metadata.tags,
      slug: manifest.id,
      ...(manifest.license ? { licence: manifest.license } : {}),
      ...(manifest.metadata.category ? { category: manifest.metadata.category } : {}),
      ...(manifest.author ? { author: { username: manifest.author } } : {}),
      ...(manifest.metadata.created_at ? { createdAt: manifest.metadata.created_at } : {}),
      ...(manifest.metadata.updated_at ? { updatedAt: manifest.metadata.updated_at } : {}),
      ...(parsed.avatarUrl ? { avatarUrl: parsed.avatarUrl } : {}),
      ...(parsed.persona ? { persona: parsed.persona } : {}),
      ...(() => {
        const skills = mergeSkillRefs(
          (manifest.metadata.skills ?? []).map((r) => ({ slug: r.slug, ...(r.username ? { username: r.username } : {}) })),
          (manifest.metadata.required_skills ?? []).map((r) => ({ slug: r.slug, ...(r.username ? { username: r.username } : {}) })),
          (manifest.metadata.recommended_skills ?? []).map((r) => ({ slug: r.slug, ...(r.username ? { username: r.username } : {}) })),
          (manifest.metadata.optional_skills ?? []).map((r) => ({ slug: r.slug, ...(r.username ? { username: r.username } : {}) })),
        )
        return skills.length ? { skills } : {}
      })(),
    }
  }

  const markdown = byBasename.get('persona.md')
  if (markdown !== undefined) {
    const imported = parsePersonaMarkdown(markdown)
    const errors: string[] = []
    if (!imported.name) errors.push('Persona bundle is missing a name (frontmatter "name" or a "# Title" heading).')
    if (!imported.description) errors.push('Persona bundle is missing a description (frontmatter "description").')
    if (imported.persona) errors.push(...validatePersona(imported.persona))
    if (errors.length > 0) throw new PersonaImportError(errors)
    return imported
  }

  throw new PersonaImportError([
    'No persona.md or manifest.json found in bundle. Provide persona.md (Markdown with YAML frontmatter) or manifest.json.',
  ])
}
