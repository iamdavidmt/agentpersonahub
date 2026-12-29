import type {
  PersonaRecord,
  Skill,
} from '@agenthub/shared'
import {
  PERSONA_CONTENT_FIELDS,
  SKILL_CONTENT_FIELDS,
  canonicalPersona,
  canonicalRequiredSkills,
  definedPatch,
  fieldsChanged,
  type PersonaListFilter,
  type CreatePersonaInput,
  type CreateSkillInput,
  type SkillListFilter,
} from './registry.js'
import { canonicalSkillFiles } from '@agenthub/shared'

/**
 * Shared persona/skill service layer.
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

export function buildCreatedPersona(
  username: string,
  input: CreatePersonaInput,
  slug: string,
  id: string,
  ts: string,
  scopeFields: { scope?: 'global' | 'workspace'; workspaceId?: string } = { scope: 'global' },
): PersonaRecord {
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
    scope: scopeFields.scope ?? 'global',
    ...(scopeFields.workspaceId ? { workspaceId: scopeFields.workspaceId } : {}),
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
  scopeFields: { scope?: 'global' | 'workspace'; workspaceId?: string } = { scope: 'global' },
): Skill {
  const files = canonicalSkillFiles(input.files)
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
    ...(files && files.length > 0 ? { files } : {}),
    ...(input.frontmatter && Object.keys(input.frontmatter).length > 0 ? { frontmatter: { ...input.frontmatter } } : {}),
    ...(input.provenance ? { provenance: { ...input.provenance } } : {}),
    scope: scopeFields.scope ?? 'global',
    ...(scopeFields.workspaceId ? { workspaceId: scopeFields.workspaceId } : {}),
    revision: 1,
    createdAt: ts,
    updatedAt: ts,
  }
}

// ─── Patch application (canonicalisation + revision decision) ────────────────

export interface PersonaPatchResult {
  updated: PersonaRecord
  changed: boolean
}

export function applyPersonaPatch(
  current: PersonaRecord,
  patch: Partial<CreatePersonaInput>,
  resolvedSlug: string | undefined,
  ts: string,
): PersonaPatchResult {
  if (patch.persona !== undefined) {
    canonicalPersona(patch.persona, patch.name ?? current.name)
  }
  const canonicalSkills = patch.skills !== undefined
    ? canonicalRequiredSkills(patch.skills)
    : undefined

  const updated: PersonaRecord = {
    ...current,
    ...(definedPatch(patch) as Partial<PersonaRecord>),
    id: current.id,
    username: current.username,
    slug: resolvedSlug ?? current.slug,
    tags: patch.tags ? [...patch.tags] : current.tags,
    updatedAt: ts,
  }
  // Ownership never moves via a content patch: scope/provenance are pinned
  // to the stored record (the service rejects scope changes before this).
  applyScopeFields(updated, current)
  if (patch.persona !== undefined) {
    updated.persona = canonicalPersona(patch.persona, patch.name ?? current.name)
  }
  if (patch.skills !== undefined) {
    if (canonicalSkills) updated.skills = canonicalSkills
    else delete updated.skills
    // Drop any legacy tier fields carried over from the stored record.
    const legacy = updated as PersonaRecord & { requiredSkills?: unknown; recommendedSkills?: unknown; optionalSkills?: unknown }
    delete legacy.requiredSkills
    delete legacy.recommendedSkills
    delete legacy.optionalSkills
  }

  const changed = fieldsChanged(current, updated, PERSONA_CONTENT_FIELDS)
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
  applyScopeFields(updated, current)
  if (patch.files !== undefined) {
    const files = canonicalSkillFiles(patch.files)
    if (files && files.length > 0) updated.files = files
    else delete updated.files
  }
  if (patch.frontmatter !== undefined) {
    if (patch.frontmatter && Object.keys(patch.frontmatter).length > 0) {
      updated.frontmatter = { ...patch.frontmatter }
    } else {
      delete updated.frontmatter
    }
  }
  if (patch.provenance !== undefined) {
    if (patch.provenance) updated.provenance = { ...patch.provenance }
    else delete updated.provenance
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

// ─── Scope helpers ───────────────────────────────────────────────────────────

/** Effective scope: legacy records without `scope` are global. */
export function assetScopeOf(asset: { scope?: string; workspaceId?: string }): 'global' | 'workspace' {
  return asset.scope === 'workspace' && asset.workspaceId ? 'workspace' : 'global'
}

/** Pins ownership/provenance fields on `target` to those stored on `source`. */
export function applyScopeFields(
  target: { scope?: 'global' | 'workspace'; workspaceId?: string; sourceAssetId?: string; sourceVersion?: number; clonedAt?: string },
  source: { scope?: 'global' | 'workspace'; workspaceId?: string; sourceAssetId?: string; sourceVersion?: number; clonedAt?: string },
): void {
  if (assetScopeOf(source) === 'workspace') {
    target.scope = 'workspace'
    target.workspaceId = source.workspaceId!
  } else {
    target.scope = 'global'
    delete target.workspaceId
  }
  if (source.sourceAssetId !== undefined) target.sourceAssetId = source.sourceAssetId
  else delete target.sourceAssetId
  if (source.sourceVersion !== undefined) target.sourceVersion = source.sourceVersion
  else delete target.sourceVersion
  if (source.clonedAt !== undefined) target.clonedAt = source.clonedAt
  else delete target.clonedAt
}

function scopeFilter<T extends { scope?: string; workspaceId?: string }>(
  items: T[],
  filter: { scopeKind?: string | undefined; workspaceId?: string | undefined; activeWorkspaceId?: string | undefined },
): T[] {
  const active = filter.activeWorkspaceId
  if (filter.workspaceId) {
    return items.filter((a) => assetScopeOf(a) === 'workspace' && a.workspaceId === filter.workspaceId)
  }
  if (filter.scopeKind === 'global') return items.filter((a) => assetScopeOf(a) === 'global')
  if (filter.scopeKind === 'workspace') {
    return active ? items.filter((a) => assetScopeOf(a) === 'workspace' && a.workspaceId === active) : []
  }
  if (filter.scopeKind === 'available' || active) {
    // Workspace assets are first within an active workspace so agents select
    // project-specific content before the shared global library.
    return items
      .filter(
        (a) => assetScopeOf(a) === 'global' || (active !== undefined && a.workspaceId === active),
      )
      .sort((a, b) => Number(assetScopeOf(b) === 'workspace') - Number(assetScopeOf(a) === 'workspace'))
  }
  // Default (no workspace context): the global library only. Legacy records
  // are global, so pre-workspace listings are unchanged.
  return items.filter((a) => assetScopeOf(a) === 'global')
}

// ─── List filtering ──────────────────────────────────────────────────────────
// `username` in a filter selects a creator's items.

export function filterPersonas(agents: PersonaRecord[], filter: PersonaListFilter): PersonaRecord[] {
  let out = scopeFilter(agents, filter)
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
  return [...out].sort((a, b) =>
    Number(assetScopeOf(b) === 'workspace') - Number(assetScopeOf(a) === 'workspace')
    || b.createdAt.localeCompare(a.createdAt))
}

export function filterSkills(skills: Skill[], filter: SkillListFilter): Skill[] {
  let out = scopeFilter(skills, filter)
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
  return [...out].sort((a, b) =>
    Number(assetScopeOf(b) === 'workspace') - Number(assetScopeOf(a) === 'workspace')
    || b.createdAt.localeCompare(a.createdAt))
}
