import type {
  Agent,
  Skill,
} from '@agenthub/shared'
import {
  AGENT_CONTENT_FIELDS,
  SKILL_CONTENT_FIELDS,
  canonicalPersona,
  canonicalRequiredSkills,
  definedPatch,
  fieldsChanged,
  type AgentListFilter,
  type CreateAgentInput,
  type CreateSkillInput,
  type SkillListFilter,
} from './registry.js'

/**
 * Shared agent/skill service layer.
 *
 * The pure business rules — record construction, patch application with
 * canonicalisation, revision-bump decisions, and list filtering — live here
 * exactly once. The in-memory and DynamoDB registries keep only persistence
 * differences behind the same Registry interface.
 *
 * There are no user accounts: the `username` on a record is simply the
 * self-declared creator identity recorded for attribution in the audit log.
 */

// ─── Construction ────────────────────────────────────────────────────────────

export function buildCreatedAgent(
  username: string,
  input: CreateAgentInput,
  slug: string,
  id: string,
  ts: string,
): Agent {
  const canonicalSkills = input.skills !== undefined
    ? canonicalRequiredSkills(input.skills)
    : undefined
  return {
    id,
    slug,
    username,
    name: input.name,
    description: input.description,
    ...(input.readme !== undefined ? { readme: input.readme } : {}),
    ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
    ...(input.persona !== undefined ? { persona: canonicalPersona(input.persona, input.name) } : {}),
    ...(canonicalSkills ? { skills: canonicalSkills } : {}),
    ...(input.systemInstructions !== undefined ? { systemInstructions: input.systemInstructions } : {}),
    ...(input.useCases !== undefined ? { useCases: [...input.useCases] } : {}),
    tags: input.tags ? [...input.tags] : [],
    ...(input.category !== undefined ? { category: input.category } : {}),
    ...(input.supportedRuntimes !== undefined ? { supportedRuntimes: [...input.supportedRuntimes] } : {}),
    ...(input.licence !== undefined ? { licence: input.licence } : {}),
    revision: 1,
    createdAt: ts,
    updatedAt: ts,
  }
}

export function buildCreatedSkill(
  username: string,
  input: CreateSkillInput,
  slug: string,
  id: string,
  ts: string,
): Skill {
  return {
    id,
    slug,
    username,
    name: input.name,
    description: input.description,
    ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
    tags: input.tags ? [...input.tags] : [],
    ...(input.category !== undefined ? { category: input.category } : {}),
    ...(input.compatibilityNotes !== undefined ? { compatibilityNotes: input.compatibilityNotes } : {}),
    ...(input.licence !== undefined ? { licence: input.licence } : {}),
    revision: 1,
    createdAt: ts,
    updatedAt: ts,
  }
}

// ─── Patch application (canonicalisation + revision decision) ────────────────

export interface AgentPatchResult {
  updated: Agent
  changed: boolean
}

export function applyAgentPatch(
  current: Agent,
  patch: Partial<CreateAgentInput>,
  resolvedSlug: string | undefined,
  ts: string,
): AgentPatchResult {
  if (patch.persona !== undefined) {
    canonicalPersona(patch.persona, patch.name ?? current.name)
  }
  const canonicalSkills = patch.skills !== undefined
    ? canonicalRequiredSkills(patch.skills)
    : undefined

  const updated: Agent = {
    ...current,
    ...(definedPatch(patch) as Partial<Agent>),
    id: current.id,
    username: current.username,
    slug: resolvedSlug ?? current.slug,
    tags: patch.tags ? [...patch.tags] : current.tags,
    updatedAt: ts,
  }
  if (patch.persona !== undefined) {
    updated.persona = canonicalPersona(patch.persona, patch.name ?? current.name)
  }
  if (patch.skills !== undefined) {
    if (canonicalSkills) updated.skills = canonicalSkills
    else delete updated.skills
    // Drop any legacy tier fields carried over from the stored record.
    const legacy = updated as Agent & { requiredSkills?: unknown; recommendedSkills?: unknown; optionalSkills?: unknown }
    delete legacy.requiredSkills
    delete legacy.recommendedSkills
    delete legacy.optionalSkills
  }

  const changed = fieldsChanged(current, updated, AGENT_CONTENT_FIELDS)
  if (changed) {
    updated.revision = (current.revision ?? 0) + 1
  } else if (current.revision !== undefined) {
    updated.revision = current.revision
  } else {
    delete updated.revision
  }
  return { updated, changed }
}

export interface SkillPatchResult {
  updated: Skill
  changed: boolean
}

export function applySkillPatch(
  current: Skill,
  patch: Partial<CreateSkillInput>,
  resolvedSlug: string | undefined,
  ts: string,
): SkillPatchResult {
  const updated: Skill = {
    ...current,
    ...(definedPatch(patch) as Partial<Skill>),
    id: current.id,
    username: current.username,
    slug: resolvedSlug ?? current.slug,
    tags: patch.tags ? [...patch.tags] : current.tags,
    updatedAt: ts,
  }
  const changed = fieldsChanged(current, updated, SKILL_CONTENT_FIELDS)
  if (changed) {
    updated.revision = (current.revision ?? 0) + 1
  } else if (current.revision !== undefined) {
    updated.revision = current.revision
  } else {
    delete updated.revision
  }
  return { updated, changed }
}

// ─── List filtering ──────────────────────────────────────────────────────────
// `username` in a filter selects a creator's items.

export function filterAgents(agents: Agent[], filter: AgentListFilter): Agent[] {
  let out = agents
  if (filter.username) out = out.filter((a) => a.username === filter.username)
  if (filter.tag) out = out.filter((a) => a.tags.includes(filter.tag!))
  if (filter.category) out = out.filter((a) => a.category === filter.category)
  if (filter.search) {
    const q = filter.search.toLowerCase()
    out = out.filter(
      (a) =>
        a.name.toLowerCase().includes(q)
        || a.description.toLowerCase().includes(q)
        || a.slug.includes(q)
        || a.username.toLowerCase().includes(q),
    )
  }
  return [...out].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function filterSkills(skills: Skill[], filter: SkillListFilter): Skill[] {
  let out = skills
  if (filter.username) out = out.filter((s) => s.username === filter.username)
  if (filter.tag) out = out.filter((s) => s.tags.includes(filter.tag!))
  if (filter.category) out = out.filter((s) => s.category === filter.category)
  if (filter.search) {
    const q = filter.search.toLowerCase()
    out = out.filter(
      (s) =>
        s.name.toLowerCase().includes(q)
        || s.description.toLowerCase().includes(q)
        || s.slug.includes(q)
        || s.username.toLowerCase().includes(q),
    )
  }
  return [...out].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
