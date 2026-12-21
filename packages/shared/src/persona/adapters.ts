import type { Persona } from '../types/index.js'
import {
  normalizePersona,
  personaExportWarnings,
  renderPersonaBody,
  slugifyPersonaId,
  type PersonaExportSource,
} from './index.js'
import { toYaml } from './yaml.js'

// ─── Adapter architecture ────────────────────────────────────────────────────
// An adapter translates the canonical persona into a platform's native files.
// Adapters are translators only: they never modify canonical files, never
// become persona stores, and never emit runtime configuration (model,
// permissions, tools) as part of persona identity.

export type PersonaExportFormat = 'universal' | 'opencode' | 'openclaw' | 'kilo'

export interface PersonaAdapterResult {
  files: Record<string, string>
  warnings: string[]
}

export interface PersonaAdapter {
  id: 'opencode' | 'openclaw' | 'kilo'
  title: string
  /** Human-readable compatibility statement for UI/docs. */
  compatibility: string
  generate(source: PersonaExportSource): PersonaAdapterResult
}

function normalized(source: PersonaExportSource): Persona | undefined {
  return source.persona ? normalizePersona(source.persona, source.name) : undefined
}

function pushScalar(lines: string[], label: string, value: string | undefined): void {
  if (value) lines.push(`- ${label}: ${value}`)
}

function pushList(lines: string[], label: string, values: string[] | undefined): void {
  if (!values?.length) return
  lines.push(`- ${label}:`)
  for (const v of values) lines.push(`  - ${v}`)
}

function heading(lines: string[], title: string): void {
  lines.push(`## ${title}`, '')
}

// ─── OpenCode ────────────────────────────────────────────────────────────────
// Official convention (https://opencode.ai/docs/personas/): a Markdown file at
// ~/.config/opencode/personas/<name>.md (global) or .opencode/personas/<name>.md
// (project). Frontmatter `description` explains the agent to the model that
// chooses subagents. The Markdown body becomes the system prompt.
// We deliberately set ONLY `description`: no model, mode, tools or
// permissions — those are runtime configuration, not persona identity.

function singleMarkdownFileAdapter(opts: {
  id: PersonaAdapter['id']
  title: string
  compatibility: string
  dir: string
}): PersonaAdapter {
  return {
    id: opts.id,
    title: opts.title,
    compatibility: opts.compatibility,
    generate(source: PersonaExportSource): PersonaAdapterResult {
      const slug = source.slug ?? slugifyPersonaId(source.name)
      const persona = normalized(source)
      const description = source.description
        ?? persona?.role?.title
        ?? `${source.name} persona`
      const frontmatter = toYaml({ description: description.split('\n')[0] })
      const body = renderPersonaBody(source)
      const content = `---\n${frontmatter}---\n\n${body}`
      return {
        files: { [`${opts.dir}/${slug}.md`]: content },
        warnings: personaExportWarnings(source),
      }
    },
  }
}

export const opencodeAdapter: PersonaAdapter = singleMarkdownFileAdapter({
  id: 'opencode',
  title: 'OpenCode',
  compatibility: 'OpenCode Markdown agents (.opencode/personas/<name>.md); model, mode and permissions are left to your OpenCode configuration.',
  dir: 'adapters/opencode',
})

// ─── Kilo Code ───────────────────────────────────────────────────────────────
// Official convention (Kilo custom-modes docs): agent Markdown files in
// .kilo/personas/ or .kilo/agent/ (project; legacy .kilocode/personas/ also read)
// or ~/.config/kilo/agent/ (global). The filename (minus .md) is the agent
// name; `description` is shown in the picker and used for delegation; the
// Markdown body is the system prompt. Like OpenCode we set ONLY description:
// no model, mode, permission, color or steps — runtime configuration the
// user owns. (Omitting `mode` means Kilo's default for user-defined agents.)

export const kiloAdapter: PersonaAdapter = singleMarkdownFileAdapter({
  id: 'kilo',
  title: 'Kilo Code',
  compatibility: 'Kilo Code agent Markdown files (.kilo/agent/<name>.md in a project, ~/.config/kilo/agent/<name>.md globally); model, mode and permissions are left to your Kilo configuration.',
  dir: 'adapters/kilo',
})

// ─── OpenClaw ────────────────────────────────────────────────────────────────
// Official convention (https://docs.openclaw.ai/concepts/agent-workspace):
// workspace files SOUL.md (persona/tone/boundaries), IDENTITY.md
// ("- Label: value" lines: Name, Theme/Creature/Vibe, Emoji, Avatar) and
// AGENTS.md (operating instructions), loaded every session from the
// workspace (default ~/.openclaw/workspace). USER.md/MEMORY.md/BOOTSTRAP.md
// are environment-specific and are NEVER generated here.

export const openclawAdapter: PersonaAdapter = {
  id: 'openclaw',
  title: 'OpenClaw',
  compatibility: 'OpenClaw workspace files (SOUL.md, IDENTITY.md, AGENTS.md) for ~/.openclaw/workspace or a per-agent workspace.',
  generate(source: PersonaExportSource): PersonaAdapterResult {
    const persona = normalized(source)
    const warnings = personaExportWarnings(source)

    // IDENTITY.md — "- Label: value" lines parsed case-insensitively by OpenClaw.
    const identityLines: string[] = ['# IDENTITY.md', '']
    identityLines.push(`- Name: ${persona?.name ?? source.name}`)
    pushScalar(identityLines, 'Role', persona?.role?.title)
    pushScalar(identityLines, 'Description', source.description?.split('\n')[0])
    const vibe = persona?.personalityProfile?.summary
      ?? (persona?.personalityProfile?.traits?.length
        ? persona.personalityProfile.traits.join(', ')
        : undefined)
    pushScalar(identityLines, 'Vibe', vibe)
    pushScalar(identityLines, 'Avatar', source.avatarUrl)
    const identityMd = `${identityLines.join('\n')}\n`

    // SOUL.md — personality, tone, values, boundaries, behaviour.
    const soul: string[] = ['# SOUL.md', '']
    if (persona) {
      const p = persona.personalityProfile
      if (p && (p.summary || p.traits?.length || p.temperament || p.disposition || p.strengths?.length)) {
        heading(soul, 'Personality')
        pushScalar(soul, 'Summary', p.summary)
        pushList(soul, 'Traits', p.traits)
        pushScalar(soul, 'Temperament', p.temperament)
        pushScalar(soul, 'Disposition', p.disposition)
        pushList(soul, 'Strengths', p.strengths)
        soul.push('')
      }
      const c = persona.communication
      if (c && (c.summary || c.tone || c.formality || c.verbosity || c.dos?.length || c.donts?.length)) {
        heading(soul, 'Tone & communication')
        pushScalar(soul, 'Summary', c.summary)
        pushScalar(soul, 'Tone', c.tone)
        pushScalar(soul, 'Formality', c.formality)
        pushScalar(soul, 'Verbosity', c.verbosity)
        pushList(soul, 'Do', c.dos)
        pushList(soul, "Don't", c.donts)
        soul.push('')
      }
      const v = persona.values
      if (v && (v.coreValues?.length || v.principles?.length || v.standards?.length || v.ethicalConsiderations?.length || v.conflictingPriorities)) {
        heading(soul, 'Values')
        pushList(soul, 'Core values', v.coreValues)
        pushList(soul, 'Principles', v.principles)
        pushList(soul, 'Professional standards', v.standards)
        pushList(soul, 'Ethical considerations', v.ethicalConsiderations)
        pushScalar(soul, 'When priorities conflict', v.conflictingPriorities)
        soul.push('')
      }
      const b = persona.behaviour
      if (b && (b.approach || b.problemSolving || b.initiative || b.mistakesAndFeedback || b.guidelines)) {
        heading(soul, 'Behaviour')
        pushScalar(soul, 'Approach', b.approach)
        pushScalar(soul, 'Problem-solving', b.problemSolving)
        pushScalar(soul, 'Initiative', b.initiative)
        pushScalar(soul, 'Mistakes and feedback', b.mistakesAndFeedback)
        pushScalar(soul, 'Guidelines', b.guidelines)
        soul.push('')
      }
      const bd = persona.boundaries
      if (bd && (bd.mustNotDo?.length || bd.outsideCompetence?.length || bd.requiresClarification?.length || bd.escalation)) {
        heading(soul, 'Boundaries')
        pushList(soul, 'Must not do', bd.mustNotDo)
        pushList(soul, 'Outside competence', bd.outsideCompetence)
        pushList(soul, 'Requires clarification', bd.requiresClarification)
        pushScalar(soul, 'Escalation', bd.escalation)
        soul.push('')
      }
    }
    if (soul.length <= 2) soul.push(`You are ${persona?.name ?? source.name}.`)
    const soulMd = `${soul.join('\n').trimEnd()}\n`

    // AGENTS.md — operating instructions.
    const agents: string[] = ['# AGENTS.md', '']
    if (persona) {
      const purpose = persona.purpose
      if (purpose && (purpose.mission || purpose.objectives?.length || purpose.successDefinition)) {
        heading(agents, 'Mission')
        pushScalar(agents, 'Mission', purpose.mission)
        pushList(agents, 'Objectives', purpose.objectives)
        pushScalar(agents, 'Definition of success', purpose.successDefinition)
        agents.push('')
      }
      const a = persona.audience
      if (a && (a.primary || a.secondary?.length || a.knowledgeLevel || a.needs?.length || a.relationship || a.adaptation)) {
        heading(agents, 'Audience')
        pushScalar(agents, 'Primary audience', a.primary)
        pushList(agents, 'Secondary audiences', a.secondary)
        pushScalar(agents, 'Knowledge assumptions', a.knowledgeLevel)
        pushList(agents, 'Needs & expectations', a.needs)
        pushScalar(agents, 'Relationship', a.relationship)
        pushScalar(agents, 'Adaptation', a.adaptation)
        agents.push('')
      }
      const d = persona.decisionMaking
      if (d && (d.evaluation || d.prioritisation || d.riskTolerance || d.uncertainty || d.challengeAssumptions || d.askVsAssume)) {
        heading(agents, 'Decision-making')
        pushScalar(agents, 'Evaluating options', d.evaluation)
        pushScalar(agents, 'Prioritisation', d.prioritisation)
        pushScalar(agents, 'Risk tolerance', d.riskTolerance)
        pushScalar(agents, 'Handling uncertainty', d.uncertainty)
        pushScalar(agents, 'Challenging assumptions', d.challengeAssumptions)
        pushScalar(agents, 'Asking vs assuming', d.askVsAssume)
        agents.push('')
      }
      const e = persona.expertise
      if (e && (e.primary?.length || e.secondary?.length || e.specialist?.length || e.limitations?.length)) {
        heading(agents, 'Expertise')
        pushList(agents, 'Primary expertise', e.primary)
        pushList(agents, 'Secondary knowledge', e.secondary)
        pushList(agents, 'Specialist domains', e.specialist)
        pushList(agents, 'Limitations', e.limitations)
        agents.push('')
      }
      const col = persona.collaboration
      if (col && (col.withHumans || col.withAgents || col.delegation || col.handover)) {
        heading(agents, 'Collaboration')
        pushScalar(agents, 'With humans', col.withHumans)
        pushScalar(agents, 'With other agents', col.withAgents)
        pushScalar(agents, 'Delegation', col.delegation)
        pushScalar(agents, 'Handover', col.handover)
        agents.push('')
      }
      if (persona.examples?.length) {
        heading(agents, 'Examples')
        persona.examples.forEach((ex, i) => {
          agents.push(`### ${ex.title ?? `Example ${i + 1}`}`, '')
          pushScalar(agents, 'Scenario', ex.scenario)
          pushScalar(agents, 'Desired response', ex.desiredResponse)
          pushScalar(agents, 'Undesirable response', ex.undesirableResponse)
          agents.push('')
        })
      }
    }
    if (agents.length <= 2) agents.push(`You are ${persona?.name ?? source.name}: ${source.description ?? 'a helpful agent.'}`)
    const agentsMd = `${agents.join('\n').trimEnd()}\n`

    return {
      files: {
        'adapters/openclaw/SOUL.md': soulMd,
        'adapters/openclaw/IDENTITY.md': identityMd,
        'adapters/openclaw/AGENTS.md': agentsMd,
      },
      warnings,
    }
  },
}

export const personaAdapters: PersonaAdapter[] = [opencodeAdapter, kiloAdapter, openclawAdapter]

export function adapterForFormat(format: PersonaExportFormat): PersonaAdapter | undefined {
  return personaAdapters.find((a) => a.id === format)
}
