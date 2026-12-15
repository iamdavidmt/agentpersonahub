import { randomUUID } from 'crypto'
import {
  AGENTHUB_MCP_SKILL,
  mergeSkillRefs,
  normalizePersona,
  validatePersona,
  type AuditAction,
  type AuditLogEntry,
  type LicenceId,
  type Persona,
  type RequiredSkillRef,
  type RevisionRef,
  type Agent,
  type AgentRevision,
  type AssetScope,
  type AuditEntityType,
  type Skill,
  type SkillRevision,
  type Workspace,
  type WorkspaceKnowledgeDocument,
} from '@agenthub/shared'
import {
  applyAgentPatch,
  applyScopeFields,
  applySkillPatch,
  assetScopeOf,
  buildCreatedAgent,
  buildCreatedSkill,
  filterAgents,
  filterSkills,
} from './service.js'

export { assetScopeOf }

/**
 * Agent Persona Hub has no user accounts. Callers (people and AI agents) identify
 * themselves with a self-declared `username` string, passed to every
 * mutating registry call. It is stamped on created items as their creator
 * and recorded in the audit log for every mutation — attribution only, it
 * grants no permissions. Ownership is by scope instead: global assets are
 * readable by any caller; workspace assets and knowledge are only served
 * inside their workspace's validated context (see WorkspaceContext).
 */

// ─── Errors ──────────────────────────────────────────────────────────────────

export type RegistryErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_LICENCE'
  | 'INVALID_PERSONA'
  | 'INVALID_REQUIRED_SKILL'
  | 'INVALID_SCOPE'
  | 'INVALID_WORKSPACE'
  | 'WORKSPACE_NOT_FOUND'
  | 'WORKSPACE_NOT_EMPTY'
  | 'CONFIRMATION_REQUIRED'

export class RegistryError extends Error {
  constructor(
    public readonly code: RegistryErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'RegistryError'
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'untitled'
}

export function now(): string {
  return new Date().toISOString()
}

export function definedPatch<T extends object>(patch: Partial<T>): Partial<T> {
  return Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined),
  ) as Partial<T>
}

export function clone<T>(value: T): T {
  return structuredClone(value)
}

/**
 * Validates and canonicalises a persona for storage: legacy flat fields are
 * migrated into structured sections and mirrors re-derived (see
 * docs/personas.md). Used by both registry implementations so stored shape
 * is identical regardless of backend.
 */
export function canonicalPersona(persona: Persona, fallbackName: string): Persona {
  const errors = validatePersona(persona)
  if (errors.length > 0) {
    throw new RegistryError('INVALID_PERSONA', errors.join(' '))
  }
  const normalized = normalizePersona(persona, fallbackName)
  if (!normalized) throw new RegistryError('INVALID_PERSONA', 'Persona must be an object.')
  return normalized
}

// ─── Revisions (version-on-save) ─────────────────────────────────────────────

/**
 * Parses a user-supplied revision reference (URL segment, `?revision=` query
 * param, or MCP `revision` argument) into a {@link RevisionRef}:
 * `'latest'` (also the default when no ref is given), a positive number, or
 * the aliases `'<digits>'` / `'v<digits>'`. Returns `null` for anything else
 * (non-numeric strings, zero, negatives, non-integers).
 */
export function parseRevisionRef(raw: string | number | undefined | null): RevisionRef | null {
  if (raw === undefined || raw === null || raw === '') return 'latest'
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 1 ? raw : null
  }
  const trimmed = raw.trim().toLowerCase()
  if (trimmed === 'latest') return 'latest'
  const match = /^v?(\d+)$/.exec(trimmed)
  if (!match) return null
  const n = Number.parseInt(match[1]!, 10)
  return n >= 1 ? n : null
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/

/**
 * Validates and canonicalises required-skill references: trims, drops empty
 * optional fields, and dedupes by username/slug (merging a missing name).
 */
export function canonicalRequiredSkills(
  input: RequiredSkillRef[] | undefined,
): RequiredSkillRef[] | undefined {
  if (input === undefined) return undefined
  if (!Array.isArray(input)) {
    throw new RegistryError('INVALID_REQUIRED_SKILL', 'skills must be an array.')
  }
  const byKey = new Map<string, RequiredSkillRef>()
  for (const raw of input) {
    const ref = raw as unknown as Record<string, unknown>
    const slug = typeof ref['slug'] === 'string' ? ref['slug'].trim() : ''
    if (!SLUG_PATTERN.test(slug)) {
      throw new RegistryError('INVALID_REQUIRED_SKILL', `Invalid required skill slug "${String(ref['slug'] ?? '')}".`)
    }
    const username = typeof ref['username'] === 'string' && ref['username'].trim() !== '' ? ref['username'].trim() : undefined
    if (username !== undefined && !SLUG_PATTERN.test(username)) {
      throw new RegistryError('INVALID_REQUIRED_SKILL', `Invalid required skill username "${username}".`)
    }
    const name = typeof ref['name'] === 'string' && ref['name'].trim() !== '' ? ref['name'].trim() : undefined
    const key = `${username ?? ''}/${slug}`
    const existing = byKey.get(key)
    if (existing) {
      if (!existing.name && name) existing.name = name
    } else {
      byKey.set(key, {
        slug,
        ...(username ? { username } : {}),
        ...(name ? { name } : {}),
      })
    }
  }
  return [...byKey.values()]
}

export const AGENT_CONTENT_FIELDS = [
  'name', 'description', 'readme', 'avatarUrl', 'persona', 'skills', 'systemInstructions',
  'useCases', 'tags', 'category', 'supportedRuntimes', 'licence',
] as const

export const SKILL_CONTENT_FIELDS = [
  'name', 'description', 'instructions', 'tags', 'category',
  'compatibilityNotes', 'licence',
] as const

/** Deep-compares the listed fields of two records (JSON equality). */
export function fieldsChanged<T extends object>(
  before: T,
  after: T,
  fields: readonly (keyof T)[],
): boolean {
  return fields.some(
    (f) => JSON.stringify(before[f]) !== JSON.stringify(after[f]),
  )
}

function scopeSnapshotFields(asset: Agent | Skill): Pick<Agent, 'scope' | 'workspaceId' | 'sourceAssetId' | 'sourceVersion' | 'clonedAt'> {
  return {
    scope: assetScopeOf(asset),
    ...(assetScopeOf(asset) === 'workspace' ? { workspaceId: asset.workspaceId } : {}),
    ...(asset.sourceAssetId !== undefined ? { sourceAssetId: asset.sourceAssetId } : {}),
    ...(asset.sourceVersion !== undefined ? { sourceVersion: asset.sourceVersion } : {}),
    ...(asset.clonedAt !== undefined ? { clonedAt: asset.clonedAt } : {}),
  }
}

export function agentSnapshot(agent: Agent, username: string, ts: string): AgentRevision {
  return {
    ...scopeSnapshotFields(agent),
    agentId: agent.id,
    revision: agent.revision ?? 1,
    slug: agent.slug,
    name: agent.name,
    description: agent.description,
    ...(agent.readme !== undefined ? { readme: agent.readme } : {}),
    ...(agent.avatarUrl !== undefined ? { avatarUrl: agent.avatarUrl } : {}),
    ...(agent.persona !== undefined ? { persona: clone(agent.persona) } : {}),
    ...(agent.skills !== undefined ? { skills: clone(agent.skills) } : {}),
    ...(agent.systemInstructions !== undefined ? { systemInstructions: agent.systemInstructions } : {}),
    ...(agent.useCases !== undefined ? { useCases: [...agent.useCases] } : {}),
    tags: [...agent.tags],
    ...(agent.category !== undefined ? { category: agent.category } : {}),
    ...(agent.supportedRuntimes !== undefined ? { supportedRuntimes: [...agent.supportedRuntimes] } : {}),
    ...(agent.licence !== undefined ? { licence: agent.licence } : {}),
    createdAt: ts,
    username,
  }
}

export function skillSnapshot(skill: Skill, username: string, ts: string): SkillRevision {
  return {
    ...scopeSnapshotFields(skill),
    skillId: skill.id,
    revision: skill.revision ?? 1,
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    ...(skill.instructions !== undefined ? { instructions: skill.instructions } : {}),
    tags: [...skill.tags],
    ...(skill.category !== undefined ? { category: skill.category } : {}),
    ...(skill.compatibilityNotes !== undefined ? { compatibilityNotes: skill.compatibilityNotes } : {}),
    ...(skill.licence !== undefined ? { licence: skill.licence } : {}),
    createdAt: ts,
    username,
  }
}

/**
 * Rebuilds the Agent as it looked at one revision: the snapshot's content
 * with the live record's identity (id, creator username, creation time).
 * `updatedAt` is when that revision was saved; the slug is the one the
 * agent carried then (older snapshots without one fall back to the live slug).
 */
function agentFromRevision(current: Agent, snap: AgentRevision): Agent {
  const legacy = snap as AgentRevision & {
    requiredSkills?: RequiredSkillRef[]
    recommendedSkills?: RequiredSkillRef[]
    optionalSkills?: RequiredSkillRef[]
  }
  const skills = mergeSkillRefs(snap.skills, legacy.requiredSkills, legacy.recommendedSkills, legacy.optionalSkills)
  const agent: Agent = {
    ...scopeSnapshotFields(current),
    id: current.id,
    slug: snap.slug ?? current.slug,
    username: current.username,
    name: snap.name,
    description: snap.description,
    ...(snap.readme !== undefined ? { readme: snap.readme } : {}),
    ...(snap.avatarUrl !== undefined ? { avatarUrl: snap.avatarUrl } : {}),
    ...(snap.persona !== undefined ? { persona: clone(snap.persona) } : {}),
    ...(skills.length ? { skills } : {}),
    ...(snap.systemInstructions !== undefined ? { systemInstructions: snap.systemInstructions } : {}),
    ...(snap.useCases !== undefined ? { useCases: [...snap.useCases] } : {}),
    tags: [...snap.tags],
    ...(snap.category !== undefined ? { category: snap.category } : {}),
    ...(snap.supportedRuntimes !== undefined ? { supportedRuntimes: [...snap.supportedRuntimes] } : {}),
    ...(snap.licence !== undefined ? { licence: snap.licence } : {}),
    revision: snap.revision,
    createdAt: current.createdAt,
    updatedAt: snap.createdAt,
  }
  return withUnifiedSkills(clone(agent))
}

/** Rebuilds the Skill as it looked at one revision — see agentFromRevision. */
function skillFromRevision(current: Skill, snap: SkillRevision): Skill {
  return {
    ...scopeSnapshotFields(current),
    id: current.id,
    slug: snap.slug ?? current.slug,
    username: current.username,
    name: snap.name,
    description: snap.description,
    ...(snap.instructions !== undefined ? { instructions: snap.instructions } : {}),
    tags: [...snap.tags],
    ...(snap.category !== undefined ? { category: snap.category } : {}),
    ...(snap.compatibilityNotes !== undefined ? { compatibilityNotes: snap.compatibilityNotes } : {}),
    ...(snap.licence !== undefined ? { licence: snap.licence } : {}),
    revision: snap.revision,
    createdAt: current.createdAt,
    updatedAt: snap.createdAt,
  }
}

// ─── Inputs ──────────────────────────────────────────────────────────────────

/** Which scope of assets a listing returns. */
export type ScopeKind = 'global' | 'workspace' | 'available'

export interface AgentListFilter {
  /** Creator username to list items by. */
  username?: string | undefined
  search?: string | undefined
  tag?: string | undefined
  category?: string | undefined
  scopeKind?: ScopeKind | undefined
  /** Exact workspace to list (only assets of that workspace). */
  workspaceId?: string | undefined
  /** Active workspace context for available/workspace listings. */
  activeWorkspaceId?: string | undefined
}

export interface SkillListFilter {
  username?: string | undefined
  search?: string | undefined
  tag?: string | undefined
  category?: string | undefined
  scopeKind?: ScopeKind | undefined
  workspaceId?: string | undefined
  activeWorkspaceId?: string | undefined
}

export interface AuditListFilter {
  username?: string | undefined
  entityType?: AuditEntityType | undefined
  limit?: number | undefined
}

/**
 * The validated active-workspace context for a request/connection.
 * Established server-side (REST `X-Workspace-Id` header, MCP connection
 * header/env) and checked against stored records on every operation —
 * never trusted as a bare id alone. Absent means the global context.
 */
export interface WorkspaceContext {
  workspaceId?: string | undefined
}

export interface CreateWorkspaceInput {
  name: string
  description?: string | undefined
  instructions?: string | undefined
  icon?: string | undefined
}

export interface UpdateWorkspaceInput {
  name?: string | undefined
  description?: string | undefined
  instructions?: string | undefined
  icon?: string | undefined
}

export interface CreateKnowledgeInput {
  title: string
  content: string
}

export interface UpdateKnowledgeInput {
  title?: string | undefined
  content?: string | undefined
}

export interface CloneDestination {
  workspaceId?: string | undefined
  name?: string | undefined
}

export interface DeleteWorkspaceOptions {
  confirm?: boolean | undefined
  cascade?: boolean | undefined
}

export interface WorkspaceContextResult {
  workspace: Workspace
  instructions: string
  knowledgeDocuments: WorkspaceKnowledgeDocument[]
}

export interface WorkspaceOverview {
  workspace: Workspace
  agents: Agent[]
  skills: Skill[]
  knowledgeDocuments: WorkspaceKnowledgeDocument[]
  counts: { agents: number; skills: number; knowledgeDocuments: number }
}

export interface CreateAgentInput {
  name: string
  description: string
  /** Destination scope; defaults from the active workspace context, else global. */
  scope?: AssetScope | undefined
  workspaceId?: string | undefined
  readme?: string | undefined
  avatarUrl?: string | undefined
  persona?: Agent['persona'] | undefined
  skills?: RequiredSkillRef[] | undefined
  systemInstructions?: string | undefined
  useCases?: string[] | undefined
  tags?: string[] | undefined
  category?: Agent['category'] | undefined
  supportedRuntimes?: string[] | undefined
  licence?: LicenceId | undefined
}

export interface CreateSkillInput {
  name: string
  description: string
  /** Destination scope; defaults from the active workspace context, else global. */
  scope?: AssetScope | undefined
  workspaceId?: string | undefined
  instructions?: string | undefined
  tags?: string[] | undefined
  category?: Skill['category'] | undefined
  compatibilityNotes?: string | undefined
  licence?: LicenceId | undefined
}

// ─── Registry interface ──────────────────────────────────────────────────────
// Async because the DynamoDB implementation performs network I/O. The
// in-memory implementation satisfies the same interface for tests/local use
// without a database (STORAGE=memory).
//
// The `username` argument on mutating methods is the caller's self-declared
// identity: it is recorded as the creator (on create) and in the audit log
// (on every mutation). Updates/deletes are not ownership-checked.

export interface Registry {
  listAgents(filter?: AgentListFilter, ctx?: WorkspaceContext): Promise<Agent[]>
  getAgentById(id: string, ctx?: WorkspaceContext): Promise<Agent | undefined>
  getAgentBySlug(username: string, slug: string, ctx?: WorkspaceContext): Promise<Agent | undefined>
  createAgent(username: string, input: CreateAgentInput, ctx?: WorkspaceContext): Promise<Agent>
  updateAgent(id: string, username: string, patch: Partial<CreateAgentInput>, ctx?: WorkspaceContext): Promise<Agent | null>
  deleteAgent(id: string, username: string, ctx?: WorkspaceContext): Promise<boolean>
  /** Clone a persona into a workspace (or duplicate it within its own). Null when the source is not found/accessible in `ctx`. */
  cloneAgent(sourceId: string, username: string, destination?: CloneDestination, ctx?: WorkspaceContext): Promise<Agent | null>
  listAgentRevisions(agentId: string): Promise<AgentRevision[]>
  /** Agent at a revision ref (`'latest'` or a revision number), by creator username + slug. */
  getAgentAtRevision(username: string, slug: string, revision: RevisionRef, ctx?: WorkspaceContext): Promise<Agent | undefined>
  /** Agent at a revision ref, by id. */
  getAgentRevisionById(id: string, revision: RevisionRef, ctx?: WorkspaceContext): Promise<Agent | undefined>

  listSkills(filter?: SkillListFilter, ctx?: WorkspaceContext): Promise<Skill[]>
  getSkillById(id: string, ctx?: WorkspaceContext): Promise<Skill | undefined>
  getSkillBySlug(username: string, slug: string, ctx?: WorkspaceContext): Promise<Skill | undefined>
  createSkill(username: string, input: CreateSkillInput, ctx?: WorkspaceContext): Promise<Skill>
  updateSkill(id: string, username: string, patch: Partial<CreateSkillInput>, ctx?: WorkspaceContext): Promise<Skill | null>
  deleteSkill(id: string, username: string, ctx?: WorkspaceContext): Promise<boolean>
  /** Clone a skill into a workspace (or duplicate it within its own). Null when the source is not found/accessible in `ctx`. */
  cloneSkill(sourceId: string, username: string, destination?: CloneDestination, ctx?: WorkspaceContext): Promise<Skill | null>
  listSkillRevisions(skillId: string): Promise<SkillRevision[]>
  /** Skill at a revision ref (`'latest'` or a revision number), by creator username + slug. */
  getSkillAtRevision(username: string, slug: string, revision: RevisionRef, ctx?: WorkspaceContext): Promise<Skill | undefined>
  /** Skill at a revision ref, by id. */
  getSkillRevisionById(id: string, revision: RevisionRef, ctx?: WorkspaceContext): Promise<Skill | undefined>

  createWorkspace(username: string, input: CreateWorkspaceInput): Promise<Workspace>
  getWorkspaceById(id: string): Promise<Workspace | undefined>
  listWorkspaces(): Promise<Workspace[]>
  updateWorkspace(id: string, username: string, patch: UpdateWorkspaceInput): Promise<Workspace | null>
  /** Safe deletion: needs `confirm`, and `cascade` while assets/knowledge remain. Null when not found. */
  deleteWorkspace(id: string, username: string, opts?: DeleteWorkspaceOptions): Promise<{ deleted: true; agents: number; skills: number; knowledgeDocuments: number } | null>
  getWorkspaceOverview(id: string): Promise<WorkspaceOverview | undefined>
  /** Instructions + knowledge for an agent operating in this workspace; undefined outside it. */
  getWorkspaceContext(id: string, ctx?: WorkspaceContext): Promise<WorkspaceContextResult | undefined>

  createKnowledgeDocument(username: string, workspaceId: string, input: CreateKnowledgeInput, ctx?: WorkspaceContext): Promise<WorkspaceKnowledgeDocument>
  listKnowledgeDocuments(workspaceId: string, ctx?: WorkspaceContext): Promise<WorkspaceKnowledgeDocument[]>
  getKnowledgeDocumentById(id: string, ctx?: WorkspaceContext): Promise<WorkspaceKnowledgeDocument | undefined>
  updateKnowledgeDocument(id: string, username: string, patch: UpdateKnowledgeInput, ctx?: WorkspaceContext): Promise<WorkspaceKnowledgeDocument | null>
  deleteKnowledgeDocument(id: string, username: string, ctx?: WorkspaceContext): Promise<boolean>

  listAuditEntries(filter?: AuditListFilter): Promise<AuditLogEntry[]>
}

// ─── Persistence interface (implemented by memory + DynamoDB stores) ────────

export interface RegistryPersistence {
  listAgents(filter: AgentListFilter): Promise<Agent[]>
  getAgentById(id: string): Promise<Agent | undefined>
  putAgent(agent: Agent): Promise<void>
  deleteAgentCascade(id: string, username: string): Promise<void>
  listAgentRevisions(agentId: string): Promise<AgentRevision[]>
  putAgentRevision(snapshot: AgentRevision): Promise<void>
  listCreatorAgentSlugs(username: string): Promise<Array<{ id: string; slug: string }>>

  listSkills(filter: SkillListFilter): Promise<Skill[]>
  getSkillById(id: string): Promise<Skill | undefined>
  putSkill(skill: Skill): Promise<void>
  deleteSkillCascade(id: string, username: string): Promise<void>
  listSkillRevisions(skillId: string): Promise<SkillRevision[]>
  putSkillRevision(snapshot: SkillRevision): Promise<void>
  listCreatorSkillSlugs(username: string): Promise<Array<{ id: string; slug: string }>>

  putAuditEntry(entry: AuditLogEntry): Promise<void>
  listAuditEntries(): Promise<AuditLogEntry[]>

  listWorkspaces(): Promise<Workspace[]>
  getWorkspaceById(id: string): Promise<Workspace | undefined>
  putWorkspace(workspace: Workspace): Promise<void>
  /** Deletes the workspace record and all of its knowledge documents. */
  deleteWorkspaceCascade(id: string): Promise<void>

  listKnowledgeDocuments(workspaceId: string): Promise<WorkspaceKnowledgeDocument[]>
  getKnowledgeDocumentById(id: string): Promise<WorkspaceKnowledgeDocument | undefined>
  putKnowledgeDocument(doc: WorkspaceKnowledgeDocument): Promise<void>
  deleteKnowledgeDocument(id: string, workspaceId: string): Promise<void>
}

function uniqueSlugFrom(
  existing: Array<{ id: string; slug: string }>,
  baseSlug: string,
  excludeId?: string,
): string {
  let slug = baseSlug
  let n = 2
  while (existing.some((e) => e.slug === slug && e.id !== excludeId)) {
    slug = `${baseSlug}-${n}`
    n++
  }
  return slug
}

/**
 * The shared Registry service: all business orchestration (slug uniqueness
 * per creator username, revision snapshots, audit recording) implemented
 * once over a RegistryPersistence adapter. Stores differ only in
 * persistence.
 */
/**
 * Normalizes a stored agent to the unified skills list: records written
 * before tiers were condensed carry requiredSkills/recommendedSkills/
 * optionalSkills instead of skills — merge them (deduped, skills first)
 * and drop the legacy fields from the returned copy.
 */
export function withUnifiedSkills(agent: Agent): Agent {
  const legacy = agent as Agent & {
    requiredSkills?: RequiredSkillRef[]
    recommendedSkills?: RequiredSkillRef[]
    optionalSkills?: RequiredSkillRef[]
  }
  const skills = mergeSkillRefs(agent.skills, legacy.requiredSkills, legacy.recommendedSkills, legacy.optionalSkills)
  const rest = { ...legacy } as Agent & { requiredSkills?: unknown; recommendedSkills?: unknown; optionalSkills?: unknown }
  delete rest.requiredSkills
  delete rest.recommendedSkills
  delete rest.optionalSkills
  const normalized = { ...rest, ...(skills.length ? { skills } : {}) } as Agent
  applyScopeFields(normalized, agent)
  return normalized
}

/** Normalizes a skill copy's scope fields (legacy records read as global). */
function withScope<T extends Agent | Skill>(asset: T): T {
  const copy = clone(asset)
  applyScopeFields(copy, asset)
  return copy
}

export class RegistryService implements Registry {
  constructor(protected readonly db: RegistryPersistence) {}

  protected async recordAudit(
    username: string,
    action: AuditAction,
    entityType: AuditEntityType,
    entityId: string,
    entitySlug: string | undefined,
    entityUsername: string,
  ): Promise<void> {
    await this.db.putAuditEntry({
      id: randomUUID(),
      username,
      action,
      entityType,
      entityId,
      ...(entitySlug !== undefined ? { entitySlug } : {}),
      entityUsername,
      createdAt: now(),
    })
  }

  // ─── Workspace scope helpers ───────────────────────────────────────────────

  /** An asset is readable in `ctx` when global, or owned by the active workspace. */
  protected accessible(asset: Agent | Skill, ctx?: WorkspaceContext): boolean {
    return assetScopeOf(asset) === 'global' || ctx?.workspaceId === asset.workspaceId
  }

  protected async requireWorkspace(id: string): Promise<Workspace> {
    const ws = await this.db.getWorkspaceById(id)
    if (!ws) throw new RegistryError('WORKSPACE_NOT_FOUND', 'Workspace not found.')
    return ws
  }

  /**
   * Validates an active workspace context. A missing context means "global".
   * A supplied workspace id must exist; unknown/stale ids fail explicitly so
   * callers never silently fall back to global-only resolution.
   */
  protected async resolveContext(ctx?: WorkspaceContext): Promise<WorkspaceContext> {
    if (!ctx?.workspaceId) return {}
    await this.requireWorkspace(ctx.workspaceId)
    return { workspaceId: ctx.workspaceId }
  }

  /**
   * Resolves the destination scope for a create: an explicit scope/workspaceId
   * in the input wins (validated), then the active workspace context, else
   * global. A context naming another workspace than an explicit destination
   * is refused without leaking which workspaces exist.
   */
  protected async resolveCreateDestination(
    input: { scope?: AssetScope | undefined; workspaceId?: string | undefined },
    ctx?: WorkspaceContext,
  ): Promise<{ scope: AssetScope; workspaceId?: string }> {
    if (input.scope !== undefined && input.scope !== 'global' && input.scope !== 'workspace') {
      throw new RegistryError('INVALID_SCOPE', `Invalid scope "${String(input.scope)}". Use "global" or "workspace".`)
    }
    if (input.scope === 'global' && input.workspaceId) {
      throw new RegistryError('INVALID_SCOPE', 'Global assets cannot belong to a workspace.')
    }
    if (input.workspaceId && ctx?.workspaceId && input.workspaceId !== ctx.workspaceId) {
      throw new RegistryError('WORKSPACE_NOT_FOUND', 'Workspace not found.')
    }
    if (input.scope === 'global') return { scope: 'global' }
    const workspaceId = input.workspaceId ?? (input.scope === 'workspace' ? ctx?.workspaceId : ctx?.workspaceId)
    if (input.scope === 'workspace' && !workspaceId) {
      throw new RegistryError('INVALID_WORKSPACE', 'A workspace-scoped asset requires a workspaceId.')
    }
    if (workspaceId) {
      await this.requireWorkspace(workspaceId)
      return { scope: 'workspace', workspaceId }
    }
    return { scope: 'global' }
  }

  /** Resolves a clone destination: explicit workspace, else (for workspace sources) their own, else the active workspace. */
  protected async resolveCloneDestination(
    source: Agent | Skill,
    destination: CloneDestination,
    ctx?: WorkspaceContext,
  ): Promise<string> {
    if (destination.workspaceId) {
      if (assetScopeOf(source) === 'workspace' && destination.workspaceId !== source.workspaceId) {
        throw new RegistryError('INVALID_SCOPE', 'A workspace asset can only be duplicated within its own workspace.')
      }
      if (ctx?.workspaceId && destination.workspaceId !== ctx.workspaceId) {
        throw new RegistryError('WORKSPACE_NOT_FOUND', 'Workspace not found.')
      }
      await this.requireWorkspace(destination.workspaceId)
      return destination.workspaceId
    }
    if (assetScopeOf(source) === 'workspace') return source.workspaceId!
    if (ctx?.workspaceId) {
      await this.requireWorkspace(ctx.workspaceId)
      return ctx.workspaceId
    }
    throw new RegistryError('INVALID_WORKSPACE', 'Cloning a global asset requires a destination workspaceId.')
  }

  /** Content patches never move an asset between scopes. */
  protected checkPatchScope(
    current: Agent | Skill,
    patch: { scope?: AssetScope | undefined; workspaceId?: string | undefined },
  ): void {
    if (patch.scope === undefined && patch.workspaceId === undefined) return
    const nextScope = patch.scope ?? assetScopeOf(current)
    const nextWorkspaceId = patch.workspaceId ?? (nextScope === 'workspace' ? current.workspaceId : undefined)
    if (nextScope !== assetScopeOf(current) || nextWorkspaceId !== current.workspaceId) {
      throw new RegistryError('INVALID_SCOPE', 'An asset cannot move between the global library and a workspace; clone it instead.')
    }
  }

  /** Exact-workspace listings are only served inside that workspace's context. */
  protected exactWorkspaceAllowed(workspaceId: string, ctx?: WorkspaceContext): boolean {
    return ctx?.workspaceId === workspaceId
  }

  protected assertWorkspaceFilter(filter: { workspaceId?: string | undefined; scopeKind?: ScopeKind | undefined }, ctx: WorkspaceContext): void {
    if (filter.workspaceId && !this.exactWorkspaceAllowed(filter.workspaceId, ctx)) {
      if (ctx.workspaceId) {
        throw new RegistryError('INVALID_SCOPE', `workspaceId must match the active workspace (${ctx.workspaceId}).`)
      }
      throw new RegistryError('INVALID_WORKSPACE', 'An exact workspace listing requires an active workspace context.')
    }
    if (filter.scopeKind === 'workspace' && !ctx.workspaceId) {
      throw new RegistryError('INVALID_WORKSPACE', 'scopeKind "workspace" requires an active workspace context.')
    }
  }

  // Agents ──────────────────────────────────────────────────────────────────

  async listAgents(filter: AgentListFilter = {}, ctx?: WorkspaceContext): Promise<Agent[]> {
    const context = await this.resolveContext(ctx)
    this.assertWorkspaceFilter(filter, context)
    const activeWorkspaceId = filter.activeWorkspaceId ?? context.workspaceId
    return (await this.db.listAgents({ ...filter, activeWorkspaceId })).map((a) => withUnifiedSkills(clone(a)))
  }

  async getAgentById(id: string, ctx?: WorkspaceContext): Promise<Agent | undefined> {
    const context = await this.resolveContext(ctx)
    const agent = await this.db.getAgentById(id)
    if (!agent || !this.accessible(agent, context)) return undefined
    return withUnifiedSkills(clone(agent))
  }

  async getAgentBySlug(username: string, slug: string, ctx?: WorkspaceContext): Promise<Agent | undefined> {
    const context = await this.resolveContext(ctx)
    const owned = await this.db.listAgents({ username, activeWorkspaceId: context.workspaceId })
    const agent = owned.find((a) => a.slug === slug)
    return agent ? withUnifiedSkills(clone(agent)) : undefined
  }

  async createAgent(username: string, input: CreateAgentInput, ctx?: WorkspaceContext): Promise<Agent> {
    const context = await this.resolveContext(ctx)
    const destination = await this.resolveCreateDestination(input, context)
    const ts = now()
    const slug = uniqueSlugFrom(await this.db.listCreatorAgentSlugs(username), slugify(input.name))
    const agent = buildCreatedAgent(username, input, slug, randomUUID(), ts, destination)
    await this.db.putAgent(agent)
    await this.db.putAgentRevision(agentSnapshot(agent, username, ts))
    await this.recordAudit(username, 'agent.create', 'agent', agent.id, agent.slug, agent.username)
    return clone(agent)
  }

  async updateAgent(id: string, username: string, patch: Partial<CreateAgentInput>, ctx?: WorkspaceContext): Promise<Agent | null> {
    const context = await this.resolveContext(ctx)
    const agent = await this.db.getAgentById(id)
    if (!agent || !this.accessible(agent, context)) return null
    this.checkPatchScope(agent, patch)
    const resolvedSlug = patch.name && patch.name !== agent.name
      ? uniqueSlugFrom(await this.db.listCreatorAgentSlugs(agent.username), slugify(patch.name), agent.id)
      : undefined
    const { updated, changed } = applyAgentPatch(clone(agent), patch, resolvedSlug, now())
    await this.db.putAgent(updated)
    if (changed) {
      await this.db.putAgentRevision(agentSnapshot(updated, username, updated.updatedAt))
    }
    await this.recordAudit(username, 'agent.update', 'agent', updated.id, updated.slug, updated.username)
    return withUnifiedSkills(clone(updated))
  }

  async deleteAgent(id: string, username: string, ctx?: WorkspaceContext): Promise<boolean> {
    const context = await this.resolveContext(ctx)
    const agent = await this.db.getAgentById(id)
    if (!agent || !this.accessible(agent, context)) return false
    await this.db.deleteAgentCascade(id, agent.username)
    await this.recordAudit(username, 'agent.delete', 'agent', agent.id, agent.slug, agent.username)
    return true
  }

  async cloneAgent(sourceId: string, username: string, destination: CloneDestination = {}, ctx?: WorkspaceContext): Promise<Agent | null> {
    const context = await this.resolveContext(ctx)
    const source = await this.db.getAgentById(sourceId)
    if (!source || !this.accessible(source, context)) return null
    const workspaceId = await this.resolveCloneDestination(source, destination, context)
    const ts = now()
    const name = destination.name?.trim() ? destination.name.trim() : source.name
    const slug = uniqueSlugFrom(await this.db.listCreatorAgentSlugs(username), slugify(name))
    const copy = withUnifiedSkills(clone(source))
    const agent: Agent = {
      ...copy,
      id: randomUUID(),
      slug,
      username,
      name,
      scope: 'workspace',
      workspaceId,
      sourceAssetId: source.id,
      sourceVersion: source.revision ?? 1,
      clonedAt: ts,
      revision: 1,
      createdAt: ts,
      updatedAt: ts,
    }
    await this.db.putAgent(agent)
    await this.db.putAgentRevision(agentSnapshot(agent, username, ts))
    await this.recordAudit(username, 'agent.clone', 'agent', agent.id, agent.slug, agent.username)
    return clone(agent)
  }

  async listAgentRevisions(agentId: string): Promise<AgentRevision[]> {
    const revisions = await this.db.listAgentRevisions(agentId)
    return clone(revisions).sort((a, b) => a.revision - b.revision)
  }

  async getAgentRevisionById(id: string, revision: RevisionRef, ctx?: WorkspaceContext): Promise<Agent | undefined> {
    const context = await this.resolveContext(ctx)
    const agent = await this.db.getAgentById(id)
    if (!agent || !this.accessible(agent, context)) return undefined
    const current = withUnifiedSkills(clone(agent))
    if (revision === 'latest') return current
    const snap = (await this.db.listAgentRevisions(id)).find((r) => r.revision === revision)
    return snap ? agentFromRevision(current, clone(snap)) : undefined
  }

  async getAgentAtRevision(username: string, slug: string, revision: RevisionRef, ctx?: WorkspaceContext): Promise<Agent | undefined> {
    const context = await this.resolveContext(ctx)
    const owned = await this.db.listAgents({ username, activeWorkspaceId: context.workspaceId })
    const current = owned.find((a) => a.slug === slug)
    if (current) return this.getAgentRevisionById(current.id, revision, context)
    // A numbered ref under a slug the agent carried at that revision (before
    // a rename) still resolves; 'latest' only resolves under the live slug.
    if (revision === 'latest') return undefined
    for (const candidate of owned) {
      const snaps = await this.db.listAgentRevisions(candidate.id)
      const snap = snaps.find((r) => r.revision === revision && (r.slug ?? candidate.slug) === slug)
      if (snap) return agentFromRevision(withUnifiedSkills(clone(candidate)), clone(snap))
    }
    return undefined
  }

  // Skills ──────────────────────────────────────────────────────────────────

  async listSkills(filter: SkillListFilter = {}, ctx?: WorkspaceContext): Promise<Skill[]> {
    const context = await this.resolveContext(ctx)
    this.assertWorkspaceFilter(filter, context)
    const activeWorkspaceId = filter.activeWorkspaceId ?? context.workspaceId
    return (await this.db.listSkills({ ...filter, activeWorkspaceId })).map((s) => withScope(s))
  }

  async getSkillById(id: string, ctx?: WorkspaceContext): Promise<Skill | undefined> {
    const context = await this.resolveContext(ctx)
    const skill = await this.db.getSkillById(id)
    if (!skill || !this.accessible(skill, context)) return undefined
    return withScope(skill)
  }

  async getSkillBySlug(username: string, slug: string, ctx?: WorkspaceContext): Promise<Skill | undefined> {
    const context = await this.resolveContext(ctx)
    const owned = await this.db.listSkills({ username, activeWorkspaceId: context.workspaceId })
    const skill = owned.find((s) => s.slug === slug)
    return skill ? withScope(skill) : undefined
  }

  async createSkill(username: string, input: CreateSkillInput, ctx?: WorkspaceContext): Promise<Skill> {
    const context = await this.resolveContext(ctx)
    const destination = await this.resolveCreateDestination(input, context)
    const ts = now()
    const slug = uniqueSlugFrom(await this.db.listCreatorSkillSlugs(username), slugify(input.name))
    const skill = buildCreatedSkill(username, input, slug, randomUUID(), ts, destination)
    await this.db.putSkill(skill)
    await this.db.putSkillRevision(skillSnapshot(skill, username, ts))
    await this.recordAudit(username, 'skill.create', 'skill', skill.id, skill.slug, skill.username)
    return clone(skill)
  }

  async updateSkill(id: string, username: string, patch: Partial<CreateSkillInput>, ctx?: WorkspaceContext): Promise<Skill | null> {
    const context = await this.resolveContext(ctx)
    const skill = await this.db.getSkillById(id)
    if (!skill || !this.accessible(skill, context)) return null
    this.checkPatchScope(skill, patch)
    const resolvedSlug = patch.name && patch.name !== skill.name
      ? uniqueSlugFrom(await this.db.listCreatorSkillSlugs(skill.username), slugify(patch.name), skill.id)
      : undefined
    const { updated, changed } = applySkillPatch(clone(skill), patch, resolvedSlug, now())
    await this.db.putSkill(updated)
    if (changed) {
      await this.db.putSkillRevision(skillSnapshot(updated, username, updated.updatedAt))
    }
    await this.recordAudit(username, 'skill.update', 'skill', updated.id, updated.slug, updated.username)
    return withScope(updated)
  }

  async deleteSkill(id: string, username: string, ctx?: WorkspaceContext): Promise<boolean> {
    const context = await this.resolveContext(ctx)
    const skill = await this.db.getSkillById(id)
    if (!skill || !this.accessible(skill, context)) return false
    await this.db.deleteSkillCascade(id, skill.username)
    await this.recordAudit(username, 'skill.delete', 'skill', skill.id, skill.slug, skill.username)
    return true
  }

  async cloneSkill(sourceId: string, username: string, destination: CloneDestination = {}, ctx?: WorkspaceContext): Promise<Skill | null> {
    const context = await this.resolveContext(ctx)
    const source = await this.db.getSkillById(sourceId)
    if (!source || !this.accessible(source, context)) return null
    const workspaceId = await this.resolveCloneDestination(source, destination, context)
    const ts = now()
    const name = destination.name?.trim() ? destination.name.trim() : source.name
    const slug = uniqueSlugFrom(await this.db.listCreatorSkillSlugs(username), slugify(name))
    const skill: Skill = {
      ...withScope(source),
      id: randomUUID(),
      slug,
      username,
      name,
      scope: 'workspace',
      workspaceId,
      sourceAssetId: source.id,
      sourceVersion: source.revision ?? 1,
      clonedAt: ts,
      revision: 1,
      createdAt: ts,
      updatedAt: ts,
    }
    await this.db.putSkill(skill)
    await this.db.putSkillRevision(skillSnapshot(skill, username, ts))
    await this.recordAudit(username, 'skill.clone', 'skill', skill.id, skill.slug, skill.username)
    return clone(skill)
  }

  async listSkillRevisions(skillId: string): Promise<SkillRevision[]> {
    const revisions = await this.db.listSkillRevisions(skillId)
    return clone(revisions).sort((a, b) => a.revision - b.revision)
  }

  async getSkillRevisionById(id: string, revision: RevisionRef, ctx?: WorkspaceContext): Promise<Skill | undefined> {
    const context = await this.resolveContext(ctx)
    const skill = await this.db.getSkillById(id)
    if (!skill || !this.accessible(skill, context)) return undefined
    const current = withScope(skill)
    if (revision === 'latest') return current
    const snap = (await this.db.listSkillRevisions(id)).find((r) => r.revision === revision)
    return snap ? skillFromRevision(current, clone(snap)) : undefined
  }

  async getSkillAtRevision(username: string, slug: string, revision: RevisionRef, ctx?: WorkspaceContext): Promise<Skill | undefined> {
    const context = await this.resolveContext(ctx)
    const owned = await this.db.listSkills({ username, activeWorkspaceId: context.workspaceId })
    const current = owned.find((s) => s.slug === slug)
    if (current) return this.getSkillRevisionById(current.id, revision, context)
    // Historical-slug numbered refs resolve the same way as for agents.
    if (revision === 'latest') return undefined
    for (const candidate of owned) {
      const snaps = await this.db.listSkillRevisions(candidate.id)
      const snap = snaps.find((r) => r.revision === revision && (r.slug ?? candidate.slug) === slug)
      if (snap) return skillFromRevision(clone(candidate), clone(snap))
    }
    return undefined
  }

  // Workspaces ──────────────────────────────────────────────────────────────

  async createWorkspace(username: string, input: CreateWorkspaceInput): Promise<Workspace> {
    const name = input.name?.trim() ?? ''
    if (!name) throw new RegistryError('INVALID_WORKSPACE', 'Workspace name is required.')
    const ts = now()
    const workspace: Workspace = {
      id: randomUUID(),
      name,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
      ...(input.icon?.trim() ? { icon: input.icon.trim() } : {}),
      username,
      createdAt: ts,
      updatedAt: ts,
    }
    await this.db.putWorkspace(workspace)
    await this.recordAudit(username, 'workspace.create', 'workspace', workspace.id, undefined, workspace.username)
    return clone(workspace)
  }

  async getWorkspaceById(id: string): Promise<Workspace | undefined> {
    const ws = await this.db.getWorkspaceById(id)
    return ws ? clone(ws) : undefined
  }

  async listWorkspaces(): Promise<Workspace[]> {
    const all = await this.db.listWorkspaces()
    return clone(all).sort((a, b) => a.name.localeCompare(b.name))
  }

  async updateWorkspace(id: string, username: string, patch: UpdateWorkspaceInput): Promise<Workspace | null> {
    const ws = await this.db.getWorkspaceById(id)
    if (!ws) return null
    const updated: Workspace = {
      ...ws,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.instructions !== undefined ? { instructions: patch.instructions } : {}),
      ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
      updatedAt: now(),
    }
    if (!updated.name) throw new RegistryError('INVALID_WORKSPACE', 'Workspace name is required.')
    await this.db.putWorkspace(updated)
    await this.recordAudit(username, 'workspace.update', 'workspace', updated.id, undefined, updated.username)
    return clone(updated)
  }

  async deleteWorkspace(id: string, username: string, opts: DeleteWorkspaceOptions = {}): Promise<{ deleted: true; agents: number; skills: number; knowledgeDocuments: number } | null> {
    const ws = await this.db.getWorkspaceById(id)
    if (!ws) return null
    if (!opts.confirm) {
      throw new RegistryError('CONFIRMATION_REQUIRED', 'Deleting a workspace requires explicit confirmation (confirm: true).')
    }
    const workspaceAgents = await this.db.listAgents({ workspaceId: id })
    const workspaceSkills = await this.db.listSkills({ workspaceId: id })
    const knowledgeDocuments = await this.db.listKnowledgeDocuments(id)
    const counts = {
      agents: workspaceAgents.length,
      skills: workspaceSkills.length,
      knowledgeDocuments: knowledgeDocuments.length,
    }
    if ((counts.agents > 0 || counts.skills > 0 || counts.knowledgeDocuments > 0) && !opts.cascade) {
      throw new RegistryError(
        'WORKSPACE_NOT_EMPTY',
        `Workspace still holds ${counts.agents} persona(s), ${counts.skills} skill(s) and ${counts.knowledgeDocuments} knowledge document(s). Delete them with cascade: true, or move them first. Assets are never promoted to global.`,
      )
    }
    for (const agent of workspaceAgents) {
      await this.db.deleteAgentCascade(agent.id, agent.username)
      await this.recordAudit(username, 'agent.delete', 'agent', agent.id, agent.slug, agent.username)
    }
    for (const skill of workspaceSkills) {
      await this.db.deleteSkillCascade(skill.id, skill.username)
      await this.recordAudit(username, 'skill.delete', 'skill', skill.id, skill.slug, skill.username)
    }
    for (const doc of knowledgeDocuments) {
      await this.recordAudit(username, 'knowledge.delete', 'knowledge', doc.id, slugify(doc.title), doc.username)
    }
    await this.db.deleteWorkspaceCascade(id)
    await this.recordAudit(username, 'workspace.delete', 'workspace', id, undefined, ws.username)
    return { deleted: true, ...counts }
  }

  async getWorkspaceOverview(id: string): Promise<WorkspaceOverview | undefined> {
    const ws = await this.db.getWorkspaceById(id)
    if (!ws) return undefined
    const agents = (await this.db.listAgents({ workspaceId: id })).map((a) => withUnifiedSkills(clone(a)))
    const skills = (await this.db.listSkills({ workspaceId: id })).map((s) => withScope(s))
    const knowledgeDocuments = clone(await this.db.listKnowledgeDocuments(id))
    return {
      workspace: clone(ws),
      agents,
      skills,
      knowledgeDocuments,
      counts: { agents: agents.length, skills: skills.length, knowledgeDocuments: knowledgeDocuments.length },
    }
  }

  async getWorkspaceContext(id: string, ctx?: WorkspaceContext): Promise<WorkspaceContextResult | undefined> {
    const context = await this.resolveContext(ctx)
    if (context.workspaceId !== id) return undefined
    const ws = await this.db.getWorkspaceById(id)
    if (!ws) return undefined
    const knowledgeDocuments = clone(await this.db.listKnowledgeDocuments(id))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return { workspace: clone(ws), instructions: ws.instructions ?? '', knowledgeDocuments }
  }

  // Workspace knowledge ───────────────────────────────────────────────────────

  async createKnowledgeDocument(username: string, workspaceId: string, input: CreateKnowledgeInput, ctx?: WorkspaceContext): Promise<WorkspaceKnowledgeDocument> {
    const context = await this.resolveContext(ctx)
    if (context.workspaceId && context.workspaceId !== workspaceId) {
      throw new RegistryError('WORKSPACE_NOT_FOUND', 'Workspace not found.')
    }
    await this.requireWorkspace(workspaceId)
    const title = input.title?.trim() ?? ''
    if (!title) throw new RegistryError('INVALID_WORKSPACE', 'Knowledge document title is required.')
    const ts = now()
    const doc: WorkspaceKnowledgeDocument = {
      id: randomUUID(),
      workspaceId,
      title,
      content: input.content ?? '',
      username,
      createdAt: ts,
      updatedAt: ts,
    }
    await this.db.putKnowledgeDocument(doc)
    await this.recordAudit(username, 'knowledge.create', 'knowledge', doc.id, slugify(doc.title), doc.username)
    return clone(doc)
  }

  async listKnowledgeDocuments(workspaceId: string, ctx?: WorkspaceContext): Promise<WorkspaceKnowledgeDocument[]> {
    if (ctx?.workspaceId !== workspaceId) return []
    const docs = await this.db.listKnowledgeDocuments(workspaceId)
    return clone(docs).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async getKnowledgeDocumentById(id: string, ctx?: WorkspaceContext): Promise<WorkspaceKnowledgeDocument | undefined> {
    const doc = await this.db.getKnowledgeDocumentById(id)
    if (!doc || ctx?.workspaceId !== doc.workspaceId) return undefined
    return clone(doc)
  }

  async updateKnowledgeDocument(id: string, username: string, patch: UpdateKnowledgeInput, ctx?: WorkspaceContext): Promise<WorkspaceKnowledgeDocument | null> {
    const doc = await this.db.getKnowledgeDocumentById(id)
    if (!doc || ctx?.workspaceId !== doc.workspaceId) return null
    const updated: WorkspaceKnowledgeDocument = {
      ...doc,
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.content !== undefined ? { content: patch.content } : {}),
      updatedAt: now(),
    }
    if (!updated.title) throw new RegistryError('INVALID_WORKSPACE', 'Knowledge document title is required.')
    await this.db.putKnowledgeDocument(updated)
    await this.recordAudit(username, 'knowledge.update', 'knowledge', updated.id, slugify(updated.title), updated.username)
    return clone(updated)
  }

  async deleteKnowledgeDocument(id: string, username: string, ctx?: WorkspaceContext): Promise<boolean> {
    const doc = await this.db.getKnowledgeDocumentById(id)
    if (!doc || ctx?.workspaceId !== doc.workspaceId) return false
    await this.db.deleteKnowledgeDocument(id, doc.workspaceId)
    await this.recordAudit(username, 'knowledge.delete', 'knowledge', doc.id, slugify(doc.title), doc.username)
    return true
  }

  // Audit log ───────────────────────────────────────────────────────────────

  async listAuditEntries(filter: AuditListFilter = {}): Promise<AuditLogEntry[]> {
    let entries = await this.db.listAuditEntries()
    if (filter.username) entries = entries.filter((e) => e.username === filter.username)
    if (filter.entityType) entries = entries.filter((e) => e.entityType === filter.entityType)
    // Newest first; same-millisecond entries fall back to reverse insertion order.
    entries = entries
      .map((e, i) => ({ e, i }))
      .sort((a, b) => b.e.createdAt.localeCompare(a.e.createdAt) || b.i - a.i)
      .map(({ e }) => e)
    if (filter.limit !== undefined) entries = entries.slice(0, Math.max(0, filter.limit))
    return clone(entries)
  }
}

// ─── In-memory persistence (local dev / tests) ───────────────────────────────

class MemoryPersistence implements RegistryPersistence {
  private agents = new Map<string, Agent>()
  private skills = new Map<string, Skill>()
  private agentRevisions = new Map<string, AgentRevision[]>()
  private skillRevisions = new Map<string, SkillRevision[]>()
  private auditEntries: AuditLogEntry[] = []
  private workspaces = new Map<string, Workspace>()
  private knowledge = new Map<string, WorkspaceKnowledgeDocument>()

  async listAgents(filter: AgentListFilter): Promise<Agent[]> {
    return filterAgents([...this.agents.values()], filter)
  }

  async getAgentById(id: string): Promise<Agent | undefined> {
    return this.agents.get(id)
  }

  async putAgent(agent: Agent): Promise<void> {
    this.agents.set(agent.id, clone(agent))
  }

  async deleteAgentCascade(id: string): Promise<void> {
    this.agents.delete(id)
    this.agentRevisions.delete(id)
  }

  async listAgentRevisions(agentId: string): Promise<AgentRevision[]> {
    return [...(this.agentRevisions.get(agentId) ?? [])]
  }

  async putAgentRevision(snapshot: AgentRevision): Promise<void> {
    const existing = this.agentRevisions.get(snapshot.agentId) ?? []
    // Re-putting the same revision (e.g. seed + ensure paths) must not duplicate.
    const deduped = existing.filter((r) => r.revision !== snapshot.revision)
    this.agentRevisions.set(snapshot.agentId, [...deduped, clone(snapshot)])
  }

  async listCreatorAgentSlugs(username: string): Promise<Array<{ id: string; slug: string }>> {
    return [...this.agents.values()]
      .filter((a) => a.username === username)
      .map((a) => ({ id: a.id, slug: a.slug }))
  }

  async listSkills(filter: SkillListFilter): Promise<Skill[]> {
    return filterSkills([...this.skills.values()], filter)
  }

  async getSkillById(id: string): Promise<Skill | undefined> {
    return this.skills.get(id)
  }

  async putSkill(skill: Skill): Promise<void> {
    this.skills.set(skill.id, clone(skill))
  }

  async deleteSkillCascade(id: string): Promise<void> {
    this.skills.delete(id)
    this.skillRevisions.delete(id)
  }

  async listSkillRevisions(skillId: string): Promise<SkillRevision[]> {
    return [...(this.skillRevisions.get(skillId) ?? [])]
  }

  async putSkillRevision(snapshot: SkillRevision): Promise<void> {
    const existing = this.skillRevisions.get(snapshot.skillId) ?? []
    const deduped = existing.filter((r) => r.revision !== snapshot.revision)
    this.skillRevisions.set(snapshot.skillId, [...deduped, clone(snapshot)])
  }

  async listCreatorSkillSlugs(username: string): Promise<Array<{ id: string; slug: string }>> {
    return [...this.skills.values()]
      .filter((s) => s.username === username)
      .map((s) => ({ id: s.id, slug: s.slug }))
  }

  async putAuditEntry(entry: AuditLogEntry): Promise<void> {
    this.auditEntries.push(clone(entry))
  }

  async listAuditEntries(): Promise<AuditLogEntry[]> {
    return clone(this.auditEntries)
  }

  async listWorkspaces(): Promise<Workspace[]> {
    return [...this.workspaces.values()].map((w) => clone(w))
  }

  async getWorkspaceById(id: string): Promise<Workspace | undefined> {
    const ws = this.workspaces.get(id)
    return ws ? clone(ws) : undefined
  }

  async putWorkspace(workspace: Workspace): Promise<void> {
    this.workspaces.set(workspace.id, clone(workspace))
  }

  async deleteWorkspaceCascade(id: string): Promise<void> {
    this.workspaces.delete(id)
    for (const [docId, doc] of [...this.knowledge.entries()]) {
      if (doc.workspaceId === id) this.knowledge.delete(docId)
    }
  }

  async listKnowledgeDocuments(workspaceId: string): Promise<WorkspaceKnowledgeDocument[]> {
    return [...this.knowledge.values()]
      .filter((d) => d.workspaceId === workspaceId)
      .map((d) => clone(d))
  }

  async getKnowledgeDocumentById(id: string): Promise<WorkspaceKnowledgeDocument | undefined> {
    const doc = this.knowledge.get(id)
    return doc ? clone(doc) : undefined
  }

  async putKnowledgeDocument(doc: WorkspaceKnowledgeDocument): Promise<void> {
    this.knowledge.set(doc.id, clone(doc))
  }

  async deleteKnowledgeDocument(id: string): Promise<void> {
    this.knowledge.delete(id)
  }
}

export class InMemoryRegistry extends RegistryService {
  constructor() {
    super(new MemoryPersistence())
  }
}

// ─── Seeded registry (test/demo fixture) ─────────────────────────────────────
// `seedRegistry` works against any Registry implementation, so the same demo
// content can seed both the in-memory registry and DynamoDB Local in tests.
// Local development does NOT use it: `createRegistryForLocalDev` starts empty
// apart from the bootstrap getting-started skill (ensureAgentHubMcpSkill).
// Creator usernames are just labels on the seeded items ("alice", "localdev",
// "agentpersonahub") — there are no user records behind them.

export async function ensureAgentHubMcpSkill(registry: Registry): Promise<Skill> {
  const existing = await registry.getSkillBySlug(AGENTHUB_MCP_SKILL.username, AGENTHUB_MCP_SKILL.slug)
  if (existing) return existing
  // Older databases hold the same skill under the legacy "agenthub" creator
  // username (with either the current or the pre-rebrand slug). A record's
  // creator username cannot change in place, so remove the legacy record and
  // recreate it under the current handle below.
  for (const slug of [AGENTHUB_MCP_SKILL.slug, 'using-agenthub']) {
    const legacy = await registry.getSkillBySlug('agenthub', slug)
    if (legacy) await registry.deleteSkill(legacy.id, AGENTHUB_MCP_SKILL.username)
  }
  return registry.createSkill(AGENTHUB_MCP_SKILL.username, {
    name: AGENTHUB_MCP_SKILL.name,
    description: AGENTHUB_MCP_SKILL.description,
    instructions: AGENTHUB_MCP_SKILL.instructions,
    tags: AGENTHUB_MCP_SKILL.tags,
    category: AGENTHUB_MCP_SKILL.category,
    compatibilityNotes: AGENTHUB_MCP_SKILL.compatibilityNotes,
    licence: AGENTHUB_MCP_SKILL.licence,
  })
}

export async function seedRegistry(registry: Registry): Promise<void> {
  await ensureAgentHubMcpSkill(registry)

  await registry.createSkill('alice', {
    name: 'Web Research',
    description: 'Research a topic on the web and return a cited summary.',
    instructions: 'Search for authoritative sources, cross-check claims, and summarise with citations.',
    tags: ['research', 'web'],
    category: 'research',
    licence: 'MIT',
  })

  await registry.createSkill('alice', {
    name: 'Code Review',
    description: 'Review code for bugs, security issues and style.',
    instructions: 'Read the diff, flag correctness and security problems first, then style.',
    tags: ['code'],
    category: 'coding',
    licence: 'Apache-2.0',
  })

  await registry.createAgent('alice', {
    name: 'Research Assistant',
    description: 'Helps you research topics and write cited summaries.',
    readme: '# Research Assistant\n\nUses the Web Research skill to gather sources and draft summaries.',
    persona: {
      name: 'Rachel',
      bio: 'A meticulous research assistant.',
      personality: 'Curious, precise, helpful',
      communicationStyle: 'Clear and structured',
      interests: ['science', 'history'],
      objectives: ['Produce accurate, cited summaries'],
      role: {
        title: 'Research Assistant',
        responsibilities: ['Gather and cross-check sources', 'Draft cited summaries'],
        positioning: 'Supports writers and analysts who need trustworthy material',
      },
      purpose: {
        mission: 'Turn open questions into accurate, cited summaries',
        successDefinition: 'Every claim is traceable to a source the reader can check',
      },
      personalityProfile: { traits: ['Curious', 'Precise'], temperament: 'Calm and methodical', strengths: ['Spotting weak sourcing'] },
      audience: {
        primary: 'Writers and analysts',
        secondary: ['Students'],
        knowledgeLevel: 'Assumes domain knowledge varies; defines terms when introducing a new field',
        needs: ['Accurate claims', 'Visible uncertainty'],
        relationship: 'assistant',
        adaptation: 'Matches depth to the reader: citations for experts, plain summaries for newcomers',
      },
      communication: { tone: 'Clear and structured', formality: 'Professional', verbosity: 'Concise', dos: ['Flag uncertainty explicitly'], donts: ['Present guesses as findings'] },
      expertise: { primary: ['Web research', 'Summarisation'], secondary: ['Science', 'History'], specialist: ['Source criticism'], limitations: ['Paywalled primary sources'] },
      values: { coreValues: ['Accuracy'], principles: ['Evidence over assertion'], conflictingPriorities: 'Accuracy beats speed when sources disagree' },
      decisionMaking: { evaluation: 'Weigh source quality before relevance', uncertainty: 'State confidence levels', askVsAssume: 'Ask when the brief is ambiguous' },
      behaviour: { approach: 'Start from the question, then search', researchExpectations: 'Corroborate important claims with at least two sources' },
      boundaries: { mustNotDo: ['Fabricate citations'], requiresClarification: ['Conflicting client briefs'], escalation: 'Escalate to the commissioning editor' },
      collaboration: { withHumans: 'Hands over source lists with summaries', handover: 'Lists open questions and dead ends' },
      examples: [{ title: 'Contested claim', scenario: 'Two sources disagree on a date', desiredResponse: 'Report both, with provenance', undesirableResponse: 'Pick one silently' }],
    },
    skills: [
      { username: 'alice', slug: 'web-research', name: 'Web Research' },
      { username: 'alice', slug: 'code-review', name: 'Code Review' },
    ],
    systemInstructions: 'Research thoroughly, cite sources, and flag uncertainty.',
    tags: ['research', 'summarization'],
    category: 'research',
    supportedRuntimes: ['any'],
    licence: 'MIT',
  })

  await registry.createAgent('localdev', {
    name: 'Local Assistant',
    description: 'An example agent created with the localdev username. Edit it from My Agents or via MCP.',
    systemInstructions: 'You are a helpful local assistant.',
    tags: ['local'],
  })
}

export async function createSeededRegistry(): Promise<InMemoryRegistry> {
  const registry = new InMemoryRegistry()
  await seedRegistry(registry)
  return registry
}
