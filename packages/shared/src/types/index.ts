import type { LicenceId, PersonaCategory, SkillCategory } from '../constants/index.js'

// There are no user accounts in Agent Persona Hub. Callers (people and AI agents)
// identify themselves with a self-declared `username` string, which is
// recorded on the personas/skills they create and in the audit log for every
// mutation they make. It confers no permissions by itself.

// ─── Persona ─────────────────────────────────────────────────────────────────
// A persona is who the agent is, who it serves, and how it thinks, behaves
// and communicates. It deliberately contains no skills, tools/MCP access,
// model choices, credentials or harness-specific instructions — those are
// separate concepts layered on at runtime by the harness. See docs/personas.md.

export interface PersonaIdentity {
  /** Who the agent is, in prose (the legacy `bio`). */
  summary?: string
  tagline?: string
}

export interface PersonaRole {
  /** Professional/functional identity, e.g. "Senior Research Advisor". */
  title?: string
  responsibilities?: string[]
  /** Positioning within an organisation or team. */
  positioning?: string
}

export interface PersonaPurpose {
  mission?: string
  objectives?: string[]
  /** What success looks like for this agent. */
  successDefinition?: string
}

export interface PersonaPersonality {
  summary?: string
  traits?: string[]
  temperament?: string
  disposition?: string
  strengths?: string[]
}

export interface PersonaAudience {
  primary?: string
  secondary?: string[]
  /** Audience knowledge/expertise assumptions. */
  knowledgeLevel?: string
  needs?: string[]
  /** advisor | colleague | assistant | mentor | … (free text, extensible). */
  relationship?: string
  /** How the agent adapts to different audiences. */
  adaptation?: string
}

export interface PersonaCommunication {
  summary?: string
  tone?: string
  language?:string
  formality?: string
  verbosity?: string
  vocabulary?: string
  formatting?: string
  dos?: string[]
  donts?: string[]
}

export interface PersonaExpertise {
  primary?: string[]
  secondary?: string[]
  specialist?: string[]
  /** Areas where expertise is limited. */
  limitations?: string[]
}

export interface PersonaValues {
  coreValues?: string[]
  principles?: string[]
  standards?: string[]
  ethicalConsiderations?: string[]
  /** How conflicting priorities should be approached. */
  conflictingPriorities?: string
}

export interface PersonaDecisionMaking {
  evaluation?: string
  prioritisation?: string
  riskTolerance?: string
  uncertainty?: string
  /** When it should challenge assumptions. */
  challengeAssumptions?: string
  /** When it should ask questions rather than assume. */
  askVsAssume?: string
}

export interface PersonaBehaviour {
  approach?: string
  problemSolving?: string
  initiative?: string
  researchExpectations?: string
  mistakesAndFeedback?: string
  /** The legacy free-text behavioural guidelines. */
  guidelines?: string
}

export interface PersonaBoundaries {
  mustNotDo?: string[]
  outsideCompetence?: string[]
  requiresClarification?: string[]
  escalation?: string
}

export interface PersonaCollaboration {
  withHumans?: string
  withAgents?: string
  delegation?: string
  handover?: string
}

export interface PersonaExample {
  title?: string
  scenario?: string
  desiredResponse?: string
  undesirableResponse?: string
}

export interface Persona {
  name: string
  identity?: PersonaIdentity
  role?: PersonaRole
  purpose?: PersonaPurpose
  personalityProfile?: PersonaPersonality
  audience?: PersonaAudience
  communication?: PersonaCommunication
  expertise?: PersonaExpertise
  values?: PersonaValues
  decisionMaking?: PersonaDecisionMaking
  behaviour?: PersonaBehaviour
  boundaries?: PersonaBoundaries
  collaboration?: PersonaCollaboration
  examples?: PersonaExample[]

  // ── Legacy flat fields (deprecated) ──────────────────────────────────────
  // Still accepted on every write path and kept as mirrors of the structured
  // sections by normalizePersona(), so older payloads/readers keep working.
  /** @deprecated Use identity.summary */
  bio?: string
  /** @deprecated Use personalityProfile */
  personality?: string
  /** @deprecated Use communication */
  communicationStyle?: string
  /** @deprecated Use expertise.secondary */
  interests?: string[]
  /** @deprecated Use purpose.objectives */
  objectives?: string[]
  /** @deprecated Use behaviour.guidelines */
  behaviouralGuidelines?: string
}

// ─── Required skills ─────────────────────────────────────────────────────────
// Skills an persona needs in order to work as intended. References only —
// skill content lives in the Skill registry and is installed/forked
// separately (get_skill). Required skills are persona-level, never part of
// the canonical Persona.

export interface RequiredSkillRef {
  slug: string
  username?: string
  name?: string
}

// ─── Workspaces and asset scope ──────────────────────────────────────────────
// A workspace is the context in which agents operate (a business, client,
// project or department). Personas and skills are either **global** (the
// shared library, available everywhere) or **workspace**-scoped to exactly
// one workspace. Records stored before scoping existed have no `scope` and
// read as global. See docs/workspaces.md.

export type AssetScope = 'global' | 'workspace'

export interface Workspace {
  id: string
  name: string
  description?: string
  /** General instructions for all agents operating in this workspace. */
  instructions?: string
  /** Optional icon/visual identifier (initials, emoji, …). */
  icon?: string
  /** Creator username, self-declared by the caller (audit attribution only). */
  username: string
  createdAt: string
  updatedAt: string
}

/** Clone provenance + ownership fields shared by personas and skills. */
export interface AssetScopeFields {
  /**
   * Ownership scope. Absent on records stored before scoping existed —
   * those read as `'global'` (see `assetScopeOf` in the API registry).
   */
  scope?: AssetScope
  /** Owning workspace id; only present when `scope` is `'workspace'`. */
  workspaceId?: string
  /** For clones: the source asset's id. */
  sourceAssetId?: string
  /** For clones: the source asset's revision at clone time. */
  sourceVersion?: number
  /** For clones: when the copy was made (ISO timestamp). */
  clonedAt?: string
}

// ─── Persona ───────────────────────────────────────────────────────────────────

export interface PersonaRecord extends AssetScopeFields {
  id: string
  slug: string
  /** Creator username, self-declared by the caller (audit attribution only). */
  username: string
  name: string
  description: string
  readme?: string
  avatarUrl?: string
  persona?: Persona
  skills?: RequiredSkillRef[]
  systemInstructions?: string
  useCases?: string[]
  tags: string[]
  category?: PersonaCategory
  supportedRuntimes?: string[]
  licence?: LicenceId
  /**
   * Draft revision number: 1 at creation, incremented on every save that
   * changes content. Optional for records stored before revisioning existed.
   */
  revision?: number
  createdAt: string
  updatedAt: string
}

/**
 * How a specific revision is referenced (e.g. in a URL segment or an MCP
 * `revision` argument): the string `'latest'` for the newest revision, or
 * the 1-based revision number. `'latest'` also accepts the aliases
 * `'v<digits>'` when parsing user-supplied refs (see `parseRevisionRef`).
 */
export type RevisionRef = number | 'latest'

/** Immutable snapshot of an agent taken on every content-changing save. */
export interface PersonaRevision extends AssetScopeFields {
  personaId: string
  revision: number
  /** Slug under this revision (renames change the live slug; snapshots keep theirs). */
  slug?: string
  name: string
  description: string
  readme?: string
  avatarUrl?: string
  persona?: Persona
  skills?: RequiredSkillRef[]
  systemInstructions?: string
  useCases?: string[]
  tags: string[]
  category?: PersonaCategory
  supportedRuntimes?: string[]
  licence?: LicenceId
  createdAt: string
  /** Username that saved this revision. */
  username: string
}

// ─── Skill ───────────────────────────────────────────────────────────────────

export type SkillFileEncoding = 'utf8' | 'base64'

/**
 * A file bundled within a skill package (e.g. references/spec.md, scripts/setup.sh, assets/logo.png).
 * Paths are relative to the skill root and constrained by validation.
 */
export interface SkillFile {
  /** Relative path such as "references/guide.md", "scripts/check.sh", or "assets/logo.png". */
  path: string
  /** File content: UTF-8 string when encoding is 'utf8' (or omitted), base64 string when encoding is 'base64'. */
  content: string
  /** Content encoding. Defaults to 'utf8' for backward compatibility. */
  encoding?: SkillFileEncoding
  /** MIME type / content type (e.g. 'text/markdown', 'image/png', 'application/octet-stream'). */
  mimeType?: string
  /** Byte size of the decoded file payload. */
  size?: number
  /** Content digest (hex) of the decoded file payload. */
  hash?: string
  /** Optional external/blob storage reference when payload is stored out-of-line. */
  storageRef?: string
}

/** Lightweight file metadata without payload (used for manifests / progressive discovery). */
export interface SkillFileMetadata {
  path: string
  encoding: SkillFileEncoding
  mimeType: string
  size: number
  hash: string
  storageRef?: string
}

export interface SkillProvenance {
  source: 'github' | 'zip' | 'bundle' | 'manual'
  repo?: string
  ref?: string
  path?: string
  importedAt: string
}

export interface Skill extends AssetScopeFields {
  id: string
  slug: string
  /** Creator username, self-declared by the caller (audit attribution only). */
  username: string
  name: string
  description: string
  instructions?: string
  tags: string[]
  category?: SkillCategory
  compatibilityNotes?: string
  licence?: LicenceId
  /** Package files (arbitrary safe relative paths, text or binary). */
  files?: SkillFile[]
  /** Preserved SKILL.md frontmatter fields (including optional/unknown Agent Skills metadata). */
  frontmatter?: Record<string, unknown>
  /** Import provenance metadata (e.g. GitHub snapshot). */
  provenance?: SkillProvenance
  /** Draft revision number — see Persona.revision. */
  revision?: number
  createdAt: string
  updatedAt: string
}

/** Immutable snapshot of a skill taken on every content-changing save. */
export interface SkillRevision extends AssetScopeFields {
  skillId: string
  revision: number
  /** Slug under this revision (renames change the live slug; snapshots keep theirs). */
  slug?: string
  name: string
  description: string
  instructions?: string
  tags: string[]
  category?: SkillCategory
  compatibilityNotes?: string
  licence?: LicenceId
  /** Package files (arbitrary safe relative paths, text or binary). */
  files?: SkillFile[]
  /** Preserved SKILL.md frontmatter fields. */
  frontmatter?: Record<string, unknown>
  /** Import provenance metadata. */
  provenance?: SkillProvenance
  createdAt: string
  /** Username that saved this revision. */
  username: string
}

// ─── Audit log ───────────────────────────────────────────────────────────────
// One entry per successful mutation, recording which self-declared username
// did it. This is attribution only — there are no accounts or permissions.

export type AuditAction =
  | 'persona.create'
  | 'persona.update'
  | 'persona.delete'
  | 'persona.clone'
  | 'skill.create'
  | 'skill.update'
  | 'skill.delete'
  | 'skill.clone'
  | 'workspace.create'
  | 'workspace.update'
  | 'workspace.delete'

export type AuditEntityType = 'persona' | 'skill' | 'workspace'

export interface AuditLogEntry {
  id: string
  /** Username the acting caller identified as. */
  username: string
  action: AuditAction
  entityType: AuditEntityType
  entityId: string
  entitySlug?: string
  /** Creator username of the affected item (for linking), when known. */
  entityUsername?: string
  createdAt: string
}

// ─── API ─────────────────────────────────────────────────────────────────────

export interface ApiError {
  code: string
  message: string
}

export interface PaginatedResponse<T> {
  items: T[]
  nextCursor?: string
}

// ─── App version (issue #37) ─────────────────────────────────────────────────

/** How this instance is deployed/updated: one Docker container, the compose
 * stack, or host dev servers. Set per image via AGENTPERSONAHUB_DEPLOYMENT. */
export type DeploymentMode = 'single' | 'compose' | 'host'

/** `GET /version` response: the running build version and deployment mode. */
export interface VersionInfo {
  /** Release version (`1.2.3`, leading `v` stripped), or `sha-<short>` for
   * non-release builds, or the package version for source builds. */
  version: string
  deployment: DeploymentMode
}
