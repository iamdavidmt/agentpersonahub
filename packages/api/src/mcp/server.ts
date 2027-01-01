import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { parseRevisionRef, RegistryError, definedPatch, type Registry, type WorkspaceContext } from '../store/registry.js'
import {
  AGENTHUB_MCP_SKILL,
  PersonaImportError,
  exportPersonaBundle,
  importPersonaBundle,
  parseManifestYaml,
  personaExportSourceFromRecord,
  renderPersonaBody,
  type PersonaExportFormat,
  type PersonaExportSource,
  type PersonaRecord,
  type Skill,
  exportSkillBundle,
  importSkillBundle,
  isAllowedSkillFilePath,
  normalizeSkillFilePath,
  toSkillFileMetadata,
  SKILL_FILES_GUIDANCE,
} from '@agenthub/shared'
import { resolveAppVersion } from '../version.js'
import { MCP_SKILLS_EXTENSION_ID, registerSkillsExtension } from './skillsExtension.js'

/**
 * Sent as the MCP initialize `instructions`, so a newly connected agent is
 * told to read the bootstrap getting-started skill before other work.
 * Mirrors the first-step section of GET /llms.txt.
 */
const MCP_SERVER_INSTRUCTIONS = [
  'Agent Persona Hub is a self-hosted registry of portable AI agent personas and reusable skills.',
  'There are no accounts or permissions: you identify yourself with the username on this connection (X-Username header / AGENTPERSONAHUB_USERNAME), which is stamped on items you create and recorded in the audit log for every mutation.',
  `FIRST STEP: call get_skill with username "${AGENTHUB_MCP_SKILL.username}" and slug "${AGENTHUB_MCP_SKILL.slug}" to read the official "${AGENTHUB_MCP_SKILL.name}" getting-started skill, then follow its instructions for all other Agent Persona Hub work. Skip only if you have already read it in this session. If get_skill reports it not found, continue with the llms.txt instructions on the same host instead of stopping.`,
  'AUTOMATIC DISCOVERY: Whenever a user requests a task, do not wait for them to mention Agent Persona Hub — assess whether a specialised skill or persona could improve the task, discover relevant skills via list_skills (or the MCP Skills extension skills/list) and personas via search_personas/list_personas, and retrieve only the most relevant ones with get_skill / get_persona. If your connection has an active workspace, also check get_workspace_context and workspace-scoped personas.',
  'A fresh instance starts empty — no personas or skills yet apart from that getting-started skill — so empty list_persona_records/list_skills results are expected, not an error; create the first item with create_persona/create_skill when your task needs one.',
  'Assets are global or scoped to one workspace. Your connection may carry an active workspace (X-Workspace-Id header / AGENTPERSONAHUB_WORKSPACE_ID): then you see global assets plus that workspace\'s, and its instructions via get_workspace_context — never another workspace\'s assets or instructions. Use get_active_workspace and select_workspace to discover/switch workspace context during a session. Clone global assets into a workspace with clone_persona/clone_skill to customise them independently.',
  'Within a workspace anyone may read and change any item (changes are audit-logged).',
].join('\n')

function ok(data: unknown) {
  const structured = (data ?? {}) as Record<string, unknown>
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: Array.isArray(data)
      ? { items: data as unknown[] }
      : structured,
  }
}

function fail(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  }
}

function caught(err: unknown) {
  if (err instanceof RegistryError) return fail(`${err.code}: ${err.message}`)
  return fail(err instanceof Error ? err.message : 'Unexpected error.')
}

const strList = z.array(z.string()).optional()
const revisionSchema = z
  .union([z.number().int().min(1), z.string().min(1)])
  .optional()
  .describe('Revision to read: "latest" (default), a revision number, or "v<n>" for an immutable snapshot')
const skillsSchema = z.array(z.object({
  slug: z.string(),
  username: z.string().optional(),
  name: z.string().optional(),
})).optional()
const personaSchema = z
  .object({
    name: z.string(),
    identity: z.object({
      summary: z.string().optional(),
      tagline: z.string().optional(),
    }).optional(),
    role: z.object({
      title: z.string().optional(),
      responsibilities: strList,
      positioning: z.string().optional(),
    }).optional(),
    purpose: z.object({
      mission: z.string().optional(),
      objectives: strList,
      successDefinition: z.string().optional(),
    }).optional(),
    personalityProfile: z.object({
      summary: z.string().optional(),
      traits: strList,
      temperament: z.string().optional(),
      disposition: z.string().optional(),
      strengths: strList,
    }).optional(),
    audience: z.object({
      primary: z.string().optional(),
      secondary: strList,
      knowledgeLevel: z.string().optional(),
      needs: strList,
      relationship: z.string().optional(),
      adaptation: z.string().optional(),
    }).optional(),
    communication: z.object({
      summary: z.string().optional(),
      tone: z.string().optional(),
      language: z.string().optional(),
      formality: z.string().optional(),
      verbosity: z.string().optional(),
      vocabulary: z.string().optional(),
      formatting: z.string().optional(),
      dos: strList,
      donts: strList,
    }).optional(),
    expertise: z.object({
      primary: strList,
      secondary: strList,
      specialist: strList,
      limitations: strList,
    }).optional(),
    values: z.object({
      coreValues: strList,
      principles: strList,
      standards: strList,
      ethicalConsiderations: strList,
      conflictingPriorities: z.string().optional(),
    }).optional(),
    decisionMaking: z.object({
      evaluation: z.string().optional(),
      prioritisation: z.string().optional(),
      riskTolerance: z.string().optional(),
      uncertainty: z.string().optional(),
      challengeAssumptions: z.string().optional(),
      askVsAssume: z.string().optional(),
    }).optional(),
    behaviour: z.object({
      approach: z.string().optional(),
      problemSolving: z.string().optional(),
      initiative: z.string().optional(),
      researchExpectations: z.string().optional(),
      mistakesAndFeedback: z.string().optional(),
      guidelines: z.string().optional(),
    }).optional(),
    boundaries: z.object({
      mustNotDo: strList,
      outsideCompetence: strList,
      requiresClarification: strList,
      escalation: z.string().optional(),
    }).optional(),
    collaboration: z.object({
      withHumans: z.string().optional(),
      withAgents: z.string().optional(),
      delegation: z.string().optional(),
      handover: z.string().optional(),
    }).optional(),
    examples: z.array(z.object({
      title: z.string().optional(),
      scenario: z.string().optional(),
      desiredResponse: z.string().optional(),
      undesirableResponse: z.string().optional(),
    })).optional(),
    // Legacy flat fields (deprecated, still accepted)
    bio: z.string().optional(),
    personality: z.string().optional(),
    communicationStyle: z.string().optional(),
    interests: strList,
    objectives: strList,
    behaviouralGuidelines: z.string().optional(),
  })
  .optional()

export interface McpServerOptions {
  /**
   * The connection's active workspace (HTTP `X-Workspace-Id` header, stdio
   * `AGENTPERSONAHUB_WORKSPACE_ID`). Part of the session context: asset and
   * workspace resolution is confined to global assets plus this workspace,
   * enforced server-side on every tool call.
   */
  workspaceId?: string | undefined
}

/**
 * Creates an Agent Persona Hub MCP server exposing the registry as tools.
 * `username` is the caller's self-declared identity for this connection:
 * stamped as creator on created items and recorded in the audit log.
 */
export function createMcpServer(registry: Registry, username: string, opts: McpServerOptions = {}): McpServer {
  const ctx: WorkspaceContext = opts.workspaceId ? { workspaceId: opts.workspaceId } : {}
  const server = new McpServer(
    { name: 'agent-persona-hub', version: resolveAppVersion() },
    {
      instructions: MCP_SERVER_INSTRUCTIONS,
      capabilities: {
        extensions: {
          [MCP_SKILLS_EXTENSION_ID]: {
            directoryRead: false,
          },
        },
      },
    },
  )

  /** Workspace instructions are context: only served inside that workspace. */
  function visibleWorkspace<T extends { id: string; instructions?: string }>(ws: T): T {
    if (ws.id === ctx.workspaceId) return ws
    const copy = { ...ws }
    delete copy.instructions
    return copy
  }

  async function currentWorkspace() {
    if (!ctx.workspaceId) return null
    const ws = await registry.getWorkspaceById(ctx.workspaceId)
    return ws ? visibleWorkspace(ws) : null
  }

  // Resolve an persona/skill by id or creator-username+slug, confined to the
  // connection's workspace context (global assets + the active workspace).
  async function resolvePersona(args: { id?: string | undefined; username?: string | undefined; slug?: string | undefined }) {
    let agent = args.id ? await registry.getPersonaById(args.id, ctx) : undefined
    if (!agent && args.username && args.slug) {
      agent = await registry.getPersonaBySlug(args.username, args.slug, ctx)
    }
    return agent
  }

  async function resolveSkill(args: { id?: string | undefined; username?: string | undefined; slug?: string | undefined }) {
    let skill = args.id ? await registry.getSkillById(args.id, ctx) : undefined
    if (!skill && args.username && args.slug) {
      skill = await registry.getSkillBySlug(args.username, args.slug, ctx)
    }
    return skill
  }

  type PersonaResolution = { agent: PersonaRecord } | { error: string }
  type SkillResolution = { skill: Skill } | { error: string }

  // Resolve an agent at an optional revision ref ('latest' or a number);
  // without a revision this is plain resolvePersona (latest content).
  async function resolvePersonaRef(args: {
    id?: string | undefined
    username?: string | undefined
    slug?: string | undefined
    revision?: string | number | undefined
  }): Promise<PersonaResolution> {
    if (args.revision === undefined) {
      const agent = await resolvePersona(args)
      return agent ? { agent } : { error: 'Persona not found.' }
    }
    const ref = parseRevisionRef(args.revision)
    if (!ref) {
      return { error: `Invalid revision reference: ${String(args.revision)}. Use "latest" or a revision number.` }
    }
    let agent: PersonaRecord | undefined
    if (args.id) {
      agent = await registry.getPersonaRevisionById(args.id, ref, ctx)
    } else if (args.username && args.slug) {
      agent = await registry.getPersonaAtRevision(args.username, args.slug, ref, ctx)
    } else if (args.slug) {
      const match = (await registry.listPersonas({}, ctx)).find((a) => a.slug === args.slug)
      if (match) agent = await registry.getPersonaRevisionById(match.id, ref, ctx)
    }
    return agent ? { agent } : { error: 'Persona revision not found.' }
  }

  async function resolveSkillRef(args: {
    id?: string | undefined
    username?: string | undefined
    slug?: string | undefined
    revision?: string | number | undefined
  }): Promise<SkillResolution> {
    if (args.revision === undefined) {
      const skill = await resolveSkill(args)
      return skill ? { skill } : { error: 'Skill not found.' }
    }
    const ref = parseRevisionRef(args.revision)
    if (!ref) {
      return { error: `Invalid revision reference: ${String(args.revision)}. Use "latest" or a revision number.` }
    }
    let skill = args.id
      ? await registry.getSkillRevisionById(args.id, ref, ctx)
      : args.username && args.slug
        ? await registry.getSkillAtRevision(args.username, args.slug, ref, ctx)
        : undefined
    return skill ? { skill } : { error: 'Skill revision not found.' }
  }

  // ── Persona distribution (read-only) ─────────────────────────────────────
  // Every persona in the registry is distributable; there is no visibility gate.

  type DistributionResolution =
    | { agent: PersonaRecord; source: PersonaExportSource }
    | { error: string }

  async function resolveDistribution(
    args: { id?: string | undefined; username?: string | undefined; slug?: string | undefined; revision?: string | number | undefined },
  ): Promise<DistributionResolution> {
    if (args.revision !== undefined) {
      const resolved = await resolvePersonaRef(args)
      if ('error' in resolved) return { error: resolved.error }
      return { agent: resolved.agent, source: personaExportSourceFromRecord(resolved.agent) }
    }
    let agent = await resolvePersona(args)
    if (!agent) {
      const ref = args.id ?? args.slug
      if (ref) {
        const all = await registry.listPersonas({}, ctx)
        agent = all.find((a) => a.slug === ref)
      }
    }
    if (!agent) return { error: 'Persona not found.' }
    return { agent, source: personaExportSourceFromRecord(agent) }
  }

  async function visiblePersonas(): Promise<PersonaRecord[]> {
    return registry.listPersonas({}, ctx)
  }

  function personaSummary(agent: PersonaRecord) {
    return {
      id: agent.slug,
      slug: agent.slug,
      name: agent.name,
      description: agent.description,
      author: agent.username,
      scope: agent.scope ?? 'global',
      ...(agent.workspaceId ? { workspaceId: agent.workspaceId } : {}),
      revision: agent.revision,
      ...(agent.persona?.role?.title ? { role: agent.persona.role.title } : {}),
      category: agent.category,
      tags: agent.tags,
      expertise: agent.persona?.expertise?.primary ?? [],
      updatedAt: agent.updatedAt,
    }
  }

  function safeBundlePath(path: string): string | null {
    if (!path || path.includes('\\') || path.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(path)) return null
    const parts = path.split('/').filter((seg) => seg !== '' && seg !== '.')
    if (parts.length === 0 || parts.some((seg) => seg === '..')) return null
    return parts.join('/')
  }

  // ─── Personas ────────────────────────────────────────────────────────────────

  server.registerTool(
    'list_persona_records',
    {
      title: 'List agents',
      description:
        'List personas available in this connection\'s context: global personas plus the active workspace\'s (never another workspace\'s). Defaults to all available; scope="mine" for the caller\'s own; scopeKind filters global/workspace/available.',
      inputSchema: z.object({
        scope: z.enum(['public', 'mine']).optional().describe('all available (default) or mine'),
        scopeKind: z.enum(['global', 'workspace', 'available']).optional(),
        workspaceId: z.string().optional().describe('Exact workspace to list (must be the connection\'s active workspace)'),
        search: z.string().optional().describe('Search name, slug and description'),
        tag: z.string().optional(),
        category: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ scope, scopeKind, workspaceId, search, tag, category, limit }) => {
      const agents = await registry.listPersonas({
        ...(scope === 'mine' ? { username } : {}),
        scopeKind,
        workspaceId,
        search,
        tag,
        category,
      }, ctx)
      return ok(limit ? agents.slice(0, limit) : agents)
    },
  )

  server.registerTool(
    'get_persona_record',
    {
      title: 'Get agent',
      description: 'Read one persona by id, or by creator username + slug. Pass revision ("latest" by default, or a number) to read a specific immutable revision.',
      inputSchema: z.object({
        id: z.string().optional().describe('Persona id'),
        username: z.string().optional().describe('Owner username (with slug)'),
        slug: z.string().optional(),
        revision: revisionSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, username, slug, revision }) => {
      const resolved = await resolvePersonaRef({ id, username, slug, revision })
      if ('error' in resolved) return fail(resolved.error)
      return ok(resolved.agent)
    },
  )

  server.registerTool(
    'create_persona',
    {
      title: 'Create agent',
      description: 'Create a new persona stamped with the caller username as creator. Defaults to the connection\'s active workspace (global when there is none); pass scope/workspaceId to deliberately choose another valid destination.',
      inputSchema: z.object({
        name: z.string().min(1),
        description: z.string().min(1),
        readme: z.string().optional(),
        avatarUrl: z.string().optional(),
        systemInstructions: z.string().optional(),
        useCases: z.array(z.string()).optional(),
        persona: personaSchema,
        skills: skillsSchema,
        tags: z.array(z.string()).optional(),
        category: z.string().optional(),
        supportedRuntimes: z.array(z.string()).optional(),
        scope: z.enum(['global', 'workspace']).optional(),
        workspaceId: z.string().optional(),
      }),
    },
    async (input) => {
      try {
        const agent = await registry.createPersona(username, {
          name: input.name,
          description: input.description,
          readme: input.readme,
          avatarUrl: input.avatarUrl,
          systemInstructions: input.systemInstructions,
          useCases: input.useCases,
          persona: input.persona as never,
          skills: input.skills as never,
          tags: input.tags,
          category: input.category as never,
          supportedRuntimes: input.supportedRuntimes,
          scope: input.scope,
          workspaceId: input.workspaceId,
        }, ctx)
        return ok(agent)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'update_persona',
    {
      title: 'Update agent',
      description:
        'Update a persona. Content-changing saves bump the persona revision and store an immutable revision snapshot; the caller username is recorded in the audit log.',
      inputSchema: z.object({
        personaId: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
        readme: z.string().optional(),
        avatarUrl: z.string().optional(),
        systemInstructions: z.string().optional(),
        useCases: z.array(z.string()).optional(),
        persona: personaSchema,
        skills: skillsSchema,
        tags: z.array(z.string()).optional(),
        category: z.string().optional(),
        supportedRuntimes: z.array(z.string()).optional(),
      }),
    },
    async (input) => {
      try {
        const { personaId, ...patch } = input
        const updated = await registry.updatePersona(personaId, username, definedPatch(patch) as never, ctx)
        if (!updated) return fail('Persona not found.')
        return ok(updated)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'import_persona_bundle',
    {
      title: 'Import agent persona bundle',
      description:
        'Create an agent from a portable persona bundle: a files map with persona.md and/or manifest.json (see get_persona_bundle output).',
      inputSchema: z.object({
        files: z.record(z.string(), z.string()).describe('Map of relative file paths to contents, e.g. { "persona.md": "…" }'),
        scope: z.enum(['global', 'workspace']).optional().describe('Destination scope; defaults to the active workspace'),
        workspaceId: z.string().optional(),
      }),
    },
    async ({ files, scope, workspaceId }) => {
      try {
        const imported = importPersonaBundle(files)
        const agent = await registry.createPersona(username, {
          name: imported.name,
          description: imported.description,
          readme: imported.readme,
          avatarUrl: imported.avatarUrl,
          persona: imported.persona,
          systemInstructions: imported.systemInstructions,
          useCases: imported.useCases,
          tags: imported.tags,
          category: imported.category as never,
          supportedRuntimes: imported.supportedRuntimes,
          licence: imported.licence as never,
          scope,
          workspaceId,
        }, ctx)
        return ok(agent)
      } catch (err) {
        if (err instanceof PersonaImportError) return fail(err.message)
        return caught(err)
      }
    },
  )

  // ─── Persona distribution (read-only) ────────────────────────────────────

  server.registerTool(
    'list_personas',
    {
      title: 'List personas',
      description: 'List personas, with optional category, tag and author (username) filters.',
      inputSchema: z.object({
        category: z.string().optional(),
        tag: z.string().optional(),
        author: z.string().optional().describe('Owner username'),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ category, tag, author, limit }) => {
      let personas = await visiblePersonas()
      if (category) personas = personas.filter((a) => a.category === category)
      if (tag) personas = personas.filter((a) => a.tags.includes(tag))
      const summaries = await Promise.all(personas.map(personaSummary))
      const filtered = author ? summaries.filter((s) => s.author === author) : summaries
      return ok(limit ? filtered.slice(0, limit) : filtered)
    },
  )

  server.registerTool(
    'search_personas',
    {
      title: 'Search personas',
      description: 'Search personas by name, description, role, tags and expertise.',
      inputSchema: z.object({
        query: z.string().min(1),
        category: z.string().optional(),
        tag: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ query, category, tag, limit }) => {
      let personas = await visiblePersonas()
      if (category) personas = personas.filter((a) => a.category === category)
      if (tag) personas = personas.filter((a) => a.tags.includes(tag))
      const q = query.toLowerCase()
      const matched = personas.filter((a) => {
        const p = a.persona
        const haystack = [
          a.name, a.description, a.slug, p?.name, p?.role?.title,
          ...(a.tags),
          ...(p?.expertise?.primary ?? []), ...(p?.expertise?.secondary ?? []), ...(p?.expertise?.specialist ?? []),
          p?.audience?.primary,
        ].filter(Boolean).join(' ').toLowerCase()
        return haystack.includes(q)
      })
      const summaries = await Promise.all(matched.map(personaSummary))
      return ok(limit ? summaries.slice(0, limit) : summaries)
    },
  )

  const distributionRefSchema = z.object({
    id: z.string().optional().describe('Persona id (slug or agent id)'),
    username: z.string().optional(),
    slug: z.string().optional(),
    revision: revisionSchema,
  })

  server.registerTool(
    'get_persona',
    {
      title: 'Get persona',
      description: 'Retrieve a complete canonical persona (manifest + structured persona). Pass revision to read a specific revision (default latest).',
      inputSchema: distributionRefSchema,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const resolved = await resolveDistribution(args)
      if ('error' in resolved) return fail(resolved.error)
      const bundle = exportPersonaBundle(resolved.source, 'universal')
      return ok({
        id: resolved.agent.slug,
        manifest: parseManifestYaml(bundle.manifestYaml),
        manifestYaml: bundle.manifestYaml,
        persona: bundle.manifest.persona,
        skills: bundle.manifest.skills,
        warnings: bundle.warnings,
      })
    },
  )

  server.registerTool(
    'get_persona_file',
    {
      title: 'Get persona file',
      description: 'Retrieve one file from a persona bundle (e.g. persona.md, persona/audience.md, adapters/opencode/rob.md). Paths are validated against traversal.',
      inputSchema: distributionRefSchema.extend({
        path: z.string().min(1).describe('Bundle-relative file path'),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const safe = safeBundlePath(args.path)
      if (!safe) return fail(`Invalid file path: ${args.path}`)
      const resolved = await resolveDistribution(args)
      if ('error' in resolved) return fail(resolved.error)
      const bundle = exportPersonaBundle(resolved.source, 'universal')
      const content = bundle.files[safe]
      if (content === undefined) return fail(`Persona ${resolved.agent.slug} has no file ${safe}.`)
      const mimeType = safe.endsWith('.yaml') || safe.endsWith('.yml')
        ? 'application/yaml'
        : safe.endsWith('.json')
          ? 'application/json'
          : 'text/markdown'
      return ok({ path: safe, mimeType, content })
    },
  )

  server.registerTool(
    'get_persona_bundle',
    {
      title: 'Get persona bundle',
      description: 'Retrieve a complete persona bundle in universal, OpenCode or OpenClaw format: structured metadata plus every file\'s contents.',
      inputSchema: distributionRefSchema.extend({
        format: z.enum(['universal', 'opencode', 'openclaw', 'kilo']).optional().describe('Defaults to universal'),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const resolved = await resolveDistribution(args)
      if ('error' in resolved) return fail(resolved.error)
      const format = (args.format ?? 'universal') as PersonaExportFormat
      const bundle = exportPersonaBundle(resolved.source, format)
      return ok({
        format,
        files: bundle.files,
        manifest: bundle.manifest,
        manifestYaml: bundle.manifestYaml,
        warnings: bundle.warnings,
      })
    },
  )

  // ─── Skills ────────────────────────────────────────────────────────────────

  server.registerTool(
    'list_skills',
    {
      title: 'List skills',
      description:
        'List skills available in this connection\'s context: global skills plus the active workspace\'s (never another workspace\'s). Defaults to all available; scope="mine" for the caller\'s own; scopeKind filters global/workspace/available.',
      inputSchema: z.object({
        scope: z.enum(['public', 'mine']).optional(),
        scopeKind: z.enum(['global', 'workspace', 'available']).optional(),
        workspaceId: z.string().optional().describe('Exact workspace to list (must be the connection\'s active workspace)'),
        search: z.string().optional(),
        tag: z.string().optional(),
        category: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ scope, scopeKind, workspaceId, search, tag, category, limit }) => {
      const skills = await registry.listSkills({
        ...(scope === 'mine' ? { username } : {}),
        scopeKind,
        workspaceId,
        search,
        tag,
        category,
      }, ctx)
      return ok(limit ? skills.slice(0, limit) : skills)
    },
  )

  server.registerTool(
    'get_skill',
    {
      title: 'Get skill',
      description: 'Read one skill by id, or by creator username + slug. Pass revision ("latest" by default, or a number) to read a specific immutable revision. Pass compact=true to omit file contents and return fileManifest metadata for progressive disclosure.',
      inputSchema: z.object({
        id: z.string().optional(),
        username: z.string().optional(),
        slug: z.string().optional(),
        revision: revisionSchema,
        compact: z.boolean().optional().describe('When true, omits file contents and returns fileManifest metadata instead.'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, username, slug, revision, compact }) => {
      const resolved = await resolveSkillRef({ id, username, slug, revision })
      if ('error' in resolved) return fail(resolved.error)
      if (!compact) return ok(resolved.skill)
      const { files, ...rest } = resolved.skill
      return ok({
        ...rest,
        fileManifest: (files ?? []).map(toSkillFileMetadata),
      })
    },
  )

  server.registerTool(
    'list_skill_files',
    {
      title: 'List skill files',
      description: 'List package file metadata (path, encoding, mimeType, size, hash) for a skill without returning file payloads.',
      inputSchema: z.object({
        id: z.string().optional(),
        username: z.string().optional(),
        slug: z.string().optional(),
        revision: revisionSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, username: owner, slug, revision }) => {
      const resolved = await resolveSkillRef({ id, username: owner, slug, revision })
      if ('error' in resolved) return fail(resolved.error)
      return ok({
        skillId: resolved.skill.id,
        username: resolved.skill.username,
        slug: resolved.skill.slug,
        revision: resolved.skill.revision ?? 1,
        entrypoint: 'SKILL.md',
        files: (resolved.skill.files ?? []).map(toSkillFileMetadata),
      })
    },
  )

  server.registerTool(
    'get_skill_file',
    {
      title: 'Get skill file',
      description: 'Fetch a single file from a skill package by relative path (including "SKILL.md"), with optional revision selection. Returns utf8 text or base64 binary content plus metadata.',
      inputSchema: z.object({
        id: z.string().optional(),
        username: z.string().optional(),
        slug: z.string().optional(),
        path: z.string().min(1).describe('Relative path within the skill package (e.g. "SKILL.md", "references/guide.md", "assets/logo.png").'),
        revision: revisionSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, username: owner, slug, path: rawPath, revision }) => {
      const resolved = await resolveSkillRef({ id, username: owner, slug, revision })
      if ('error' in resolved) return fail(resolved.error)
      const normalized = normalizeSkillFilePath(rawPath)
      if (normalized.toLowerCase() === 'skill.md') {
        const bundle = exportSkillBundle(resolved.skill, { includeManifest: false })
        const content = bundle.files['SKILL.md'] ?? ''
        return ok({
          path: 'SKILL.md',
          content,
          encoding: 'utf8',
          mimeType: 'text/markdown; charset=utf-8',
          size: Buffer.byteLength(content, 'utf8'),
          revision: resolved.skill.revision ?? 1,
        })
      }
      if (!isAllowedSkillFilePath(rawPath)) {
        return fail(`Invalid file path "${rawPath}".`)
      }
      const file = resolved.skill.files?.find((f) => f.path === normalized)
      if (!file) return fail(`File "${normalized}" not found in skill.`)
      return ok({
        ...file,
        encoding: file.encoding ?? 'utf8',
        revision: resolved.skill.revision ?? 1,
      })
    },
  )

  server.registerTool(
    'create_skill',
    {
      title: 'Create skill',
      description: `Create a new reusable skill stamped with the caller username as creator. Defaults to the connection's active workspace (global when there is none); pass scope/workspaceId to deliberately choose another valid destination. ${SKILL_FILES_GUIDANCE}`,
      inputSchema: z.object({
        name: z.string().min(1),
        description: z.string().min(1),
        instructions: z.string().optional(),
        tags: z.array(z.string()).optional(),
        category: z.string().optional(),
        compatibilityNotes: z.string().optional(),
        scope: z.enum(['global', 'workspace']).optional(),
        workspaceId: z.string().optional(),
        files: z.array(z.object({
          path: z.string(),
          content: z.string(),
          encoding: z.enum(['utf8', 'base64']).optional(),
          mimeType: z.string().optional(),
        })).optional().describe(SKILL_FILES_GUIDANCE),
      }),
    },
    async (input) => {
      try {
        const skill = await registry.createSkill(username, {
          name: input.name,
          description: input.description,
          instructions: input.instructions,
          tags: input.tags,
          category: input.category as never,
          compatibilityNotes: input.compatibilityNotes,
          scope: input.scope,
          workspaceId: input.workspaceId,
          files: input.files as never,
        }, ctx)
        return ok(skill)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'update_skill',
    {
      title: 'Update skill',
      description:
        `Update a skill. Content-changing saves bump the skill revision and store an immutable revision snapshot; the caller username is recorded in the audit log. Passing files replaces the whole supporting-document set. ${SKILL_FILES_GUIDANCE}`,
      inputSchema: z.object({
        skillId: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
        instructions: z.string().optional(),
        tags: z.array(z.string()).optional(),
        category: z.string().optional(),
        compatibilityNotes: z.string().optional(),
        files: z.array(z.object({
          path: z.string(),
          content: z.string(),
          encoding: z.enum(['utf8', 'base64']).optional(),
          mimeType: z.string().optional(),
        })).optional().describe(`Replace all supporting documents. ${SKILL_FILES_GUIDANCE}`),
      }),
    },
    async (input) => {
      try {
        const { skillId, ...patch } = input
        const updated = await registry.updateSkill(skillId, username, definedPatch(patch) as never, ctx)
        if (!updated) return fail('Skill not found.')
        return ok(updated)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'export_skill_bundle',
    {
      title: 'Export skill bundle',
      description: 'Export a skill as a portable bundle (SKILL.md, manifest.json, and supporting files like references/* and scripts/*).',
      inputSchema: z.object({
        id: z.string().optional(),
        username: z.string().optional(),
        slug: z.string().optional(),
        revision: revisionSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, username: owner, slug, revision }) => {
      const resolved = await resolveSkillRef({ id, username: owner, slug, revision })
      if ('error' in resolved) return fail(resolved.error)
      return ok(exportSkillBundle(resolved.skill))
    },
  )

  server.registerTool(
    'import_skill_bundle',
    {
      title: 'Import skill bundle',
      description: `Create a skill from a portable bundle files map (SKILL.md/manifest.json plus optional references/* and scripts/* files). ${SKILL_FILES_GUIDANCE}`,
      inputSchema: z.object({
        files: z.record(z.string(), z.string()).describe('Map of bundle paths to text contents: SKILL.md, optional manifest.json, and supporting files.'),
        scope: z.enum(['global', 'workspace']).optional(),
        workspaceId: z.string().optional(),
      }),
    },
    async ({ files, scope, workspaceId }) => {
      try {
        const imported = importSkillBundle(files)
        const skill = await registry.createSkill(username, {
          name: imported.name,
          description: imported.description,
          instructions: imported.instructions,
          tags: imported.tags,
          category: imported.category as never,
          compatibilityNotes: imported.compatibilityNotes,
          licence: imported.licence as never,
          files: imported.files,
          frontmatter: imported.frontmatter,
          provenance: imported.provenance,
          scope,
          workspaceId,
        }, ctx)
        return ok(skill)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'delete_persona',
    {
      title: 'Delete agent',
      description: 'Delete a persona. The caller username is recorded in the audit log.',
      inputSchema: z.object({ personaId: z.string() }),
      annotations: { openWorldHint: true },
    },
    async ({ personaId }) => {
      const deleted = await registry.deletePersona(personaId, username, ctx)
      if (!deleted) return fail('Persona not found.')
      return ok({ deleted: true, personaId })
    },
  )

  server.registerTool(
    'delete_skill',
    {
      title: 'Delete skill',
      description: 'Delete a skill. The caller username is recorded in the audit log.',
      inputSchema: z.object({ skillId: z.string() }),
      annotations: { openWorldHint: true },
    },
    async ({ skillId }) => {
      const deleted = await registry.deleteSkill(skillId, username, ctx)
      if (!deleted) return fail('Skill not found.')
      return ok({ deleted: true, skillId })
    },
  )

  // ─── Cloning ───────────────────────────────────────────────────────────────

  const cloneRefSchema = z.object({
    personaId: z.string().optional().describe('Persona id (clone_persona)'),
    skillId: z.string().optional().describe('Skill id (clone_skill)'),
    id: z.string().optional().describe('Asset id alias'),
    username: z.string().optional(),
    slug: z.string().optional(),
    workspaceId: z.string().optional().describe('Destination workspace; defaults to the active workspace (or, for workspace assets, their own)'),
    name: z.string().optional().describe('Name for the copy; defaults to the original name'),
  })

  server.registerTool(
    'clone_persona',
    {
      title: 'Clone agent to workspace',
      description: 'Clone a global persona into a workspace (or duplicate a workspace persona within its own workspace) as a genuine independent copy with new id, revision 1 and sourceAssetId/sourceVersion/clonedAt provenance. Destination defaults to the connection\'s active workspace.',
      inputSchema: cloneRefSchema,
    },
    async (args) => {
      try {
        const source = await resolvePersona({ id: args.personaId ?? args.id, username: args.username, slug: args.slug })
        if (!source) return fail('Persona not found.')
        const cloned = await registry.clonePersona(source.id, username, {
          workspaceId: args.workspaceId,
          name: args.name,
        }, ctx)
        if (!cloned) return fail('Persona not found.')
        return ok(cloned)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'clone_skill',
    {
      title: 'Clone skill to workspace',
      description: 'Clone a global skill into a workspace (or duplicate a workspace skill within its own workspace) as a genuine independent copy with new id, revision 1 and sourceAssetId/sourceVersion/clonedAt provenance. Destination defaults to the connection\'s active workspace.',
      inputSchema: cloneRefSchema,
    },
    async (args) => {
      try {
        const source = await resolveSkill({ id: args.skillId ?? args.id, username: args.username, slug: args.slug })
        if (!source) return fail('Skill not found.')
        const cloned = await registry.cloneSkill(source.id, username, {
          workspaceId: args.workspaceId,
          name: args.name,
        }, ctx)
        if (!cloned) return fail('Skill not found.')
        return ok(cloned)
      } catch (err) {
        return caught(err)
      }
    },
  )

  // ─── Workspaces ──────────────────────────────────────────────────────────────

  server.registerTool(
    'get_active_workspace',
    {
      title: 'Get active workspace',
      description: 'Return the workspace this MCP connection is operating in (or null for the global context). Use this first when you need to know whether workspace-scoped assets and context are available.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      const ws = await currentWorkspace()
      return ok({
        activeWorkspaceId: ctx.workspaceId ?? null,
        workspace: ws,
        instructions: ws?.instructions ?? '',
      })
    },
  )

  server.registerTool(
    'select_workspace',
    {
      title: 'Select workspace',
      description: 'Validate and switch this MCP connection to a workspace so subsequent tools resolve workspace-scoped personas and skills and return workspace instructions. Pass workspaceId: null to return to the global context. For stateless HTTP connections the selection applies to the current request only; set the X-Workspace-Id header for a persistent connection context.',
      inputSchema: z.object({
        workspaceId: z.string().nullable().describe('Workspace id to operate in, or null for the global context'),
      }),
    },
    async ({ workspaceId }) => {
      if (workspaceId === null) {
        delete ctx.workspaceId
        return ok({ activeWorkspaceId: null, workspace: null, message: 'Global context selected.' })
      }
      const ws = await registry.getWorkspaceById(workspaceId)
      if (!ws) return fail(`Workspace not found: ${workspaceId}`)
      ctx.workspaceId = workspaceId
      return ok({
        activeWorkspaceId: workspaceId,
        workspace: visibleWorkspace(ws),
        instructions: ws.instructions ?? '',
        message: `Workspace selected: ${ws.name}`,
      })
    },
  )

  server.registerTool(
    'list_workspaces',
    {
      title: 'List workspaces',
      description: 'List all workspaces with their persona/skill counts.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      const workspaces = await registry.listWorkspaces()
      const withCounts = await Promise.all(workspaces.map(async (ws) => {
        const overview = await registry.getWorkspaceOverview(ws.id)
        return {
          ...visibleWorkspace(ws),
          personaCount: overview?.counts.agents ?? 0,
          skillCount: overview?.counts.skills ?? 0,
        }
      }))
      return ok(withCounts)
    },
  )

  server.registerTool(
    'get_workspace',
    {
      title: 'Get workspace',
      description: 'Read one workspace by id. Instructions are only included for the connection\'s active workspace; call select_workspace first to operate in it.',
      inputSchema: z.object({ workspaceId: z.string() }),
      annotations: { readOnlyHint: true },
    },
    async ({ workspaceId }) => {
      const ws = await registry.getWorkspaceById(workspaceId)
      if (!ws) return fail('Workspace not found.')
      return ok(visibleWorkspace(ws))
    },
  )

  server.registerTool(
    'create_workspace',
    {
      title: 'Create workspace',
      description: 'Create a workspace: a business/project context that owns workspace-scoped personas and skills and provides instructions for agents.',
      inputSchema: z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        instructions: z.string().optional().describe('General instructions for agents operating in this workspace'),
        icon: z.string().optional(),
      }),
    },
    async (input) => {
      try {
        return ok(await registry.createWorkspace(username, input))
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'update_workspace',
    {
      title: 'Update workspace',
      description: 'Update workspace details (name, description, instructions, icon). The caller username is audit-logged.',
      inputSchema: z.object({
        workspaceId: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
        instructions: z.string().optional(),
        icon: z.string().optional(),
      }),
    },
    async (input) => {
      try {
        const { workspaceId, ...patch } = input
        const updated = await registry.updateWorkspace(workspaceId, username, definedPatch(patch))
        if (!updated) return fail('Workspace not found.')
        return ok(updated)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'delete_workspace',
    {
      title: 'Delete workspace',
      description: 'Delete a workspace. Requires confirm: true; while the workspace still holds personas or skills it also requires cascade: true (its assets are deleted with it, never promoted to global).',
      inputSchema: z.object({
        workspaceId: z.string(),
        confirm: z.boolean().optional(),
        cascade: z.boolean().optional(),
      }),
    },
    async ({ workspaceId, confirm, cascade }) => {
      try {
        const result = await registry.deleteWorkspace(workspaceId, username, { confirm, cascade })
        if (!result) return fail('Workspace not found.')
        return ok({ workspaceId, ...result })
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'get_workspace_context',
    {
      title: 'Get workspace context',
      description: 'Receive the active workspace\'s instructions. Use select_workspace first (or set X-Workspace-Id / AGENTPERSONAHUB_WORKSPACE_ID); a global or other-workspace connection receives nothing.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      const effective = ctx.workspaceId
      if (!effective) return fail('No active workspace for this connection. Set the X-Workspace-Id header / AGENTPERSONAHUB_WORKSPACE_ID or call select_workspace first.')
      const context = await registry.getWorkspaceContext(effective, ctx)
      if (!context) return fail('Workspace context not available to this connection.')
      return ok(context)
    },
  )

  // ─── Persona resources (personas://) ─────────────────────────────────────

  function resourceResult(uri: URL, text: string, mimeType: string) {
    return { contents: [{ uri: uri.href, text, mimeType }] }
  }

  async function distributionBundleOrThrow(
    args: { id?: string | undefined; username?: string | undefined; slug?: string | undefined },
  ) {
    const resolved = await resolveDistribution(args)
    if ('error' in resolved) throw new Error(resolved.error)
    return resolved
  }

  server.registerResource(
    'persona_catalog',
    'personas://catalog',
    { title: 'Persona catalog', description: 'All personas in the registry.', mimeType: 'application/json' },
    async (uri) => {
      const personas = await visiblePersonas()
      const summaries = await Promise.all(personas.map(personaSummary))
      return resourceResult(uri, `${JSON.stringify({ personas: summaries }, null, 2)}\n`, 'application/json')
    },
  )

  const personaTemplate = (path: string) => new ResourceTemplate(`personas://{slug}/${path}`, { list: undefined })

  function registerPersonaResource(
    name: string,
    template: ResourceTemplate,
    mimeType: string,
    pick: (bundle: ReturnType<typeof exportPersonaBundle>, resolved: { source: PersonaExportSource }) => string | undefined,
    missingLabel: string,
  ): void {
    server.registerResource(name, template, { mimeType }, async (uri, variables) => {
      const slug = String(variables['slug'] ?? '')
      const resolved = await distributionBundleOrThrow({ slug })
      const bundle = exportPersonaBundle(resolved.source, 'universal')
      const text = pick(bundle, resolved)
      if (text === undefined) throw new Error(`Persona ${slug} has no ${missingLabel}.`)
      return resourceResult(uri, text, mimeType)
    })
  }

  registerPersonaResource('persona_manifest', personaTemplate('manifest'), 'application/yaml',
    (bundle) => bundle.manifestYaml, 'manifest')
  registerPersonaResource('persona_definition', personaTemplate('persona'), 'text/markdown',
    (bundle) => bundle.files['persona.md'], 'canonical persona')
  registerPersonaResource('persona_identity', personaTemplate('identity'), 'text/markdown',
    (bundle) => bundle.files['persona/identity.md'], 'identity section')
  registerPersonaResource('persona_personality', personaTemplate('personality'), 'text/markdown',
    (bundle) => bundle.files['persona/personality.md'], 'personality section')
  registerPersonaResource('persona_audience', personaTemplate('audience'), 'text/markdown',
    (bundle) => bundle.files['persona/audience.md'], 'audience section')
  registerPersonaResource('persona_instructions', personaTemplate('instructions'), 'text/markdown',
    (_bundle, resolved) => renderPersonaBody(resolved.source), 'instructions')

  // ─── Prompts ─────────────────────────────────────────────────────────────

  server.registerPrompt(
    'get_started',
    {
      title: 'Get started with Agent Persona Hub',
      description: 'First-step onboarding: read the official Using Agent Persona Hub skill if present (empty registries are expected on fresh instances), then follow it — or llms.txt — for all other Agent Persona Hub work.',
    },
    async () => ({
      messages: [{
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: [
            'Get started with Agent Persona Hub:',
            '',
            `1. Read the official getting-started skill: call get_skill with username "${AGENTHUB_MCP_SKILL.username}" and slug "${AGENTHUB_MCP_SKILL.slug}" ("${AGENTHUB_MCP_SKILL.name}").`,
            '2. Follow its instructions: identify with a stable username (stamped as creator and audit-logged), automatically discover relevant skills (list_skills / skills/list) and personas (search_personas / get_persona) on user tasks and workspace context (get_workspace_context) when in a workspace, save with create_*/update_*/delete_*, and adopt personas via the personas:// resources / load_persona prompt without granting them extra permissions.',
            '3. If get_skill says the skill is not found, or list_persona_records/list_skills come back empty (a fresh instance starts with no personas or skills yet apart from the getting-started skill — that is expected, not an error), continue rather than stopping: fetch llms.txt from the same host as this MCP endpoint and follow those instructions, creating the first persona/skill with create_persona/create_skill when the task needs one.',
            'If you already have Agent Persona Hub MCP tools in this session, use them directly — don\'t set up another connection.',
          ].join('\n'),
        },
      }],
    }),
  )

  server.registerPrompt(
    'load_persona',
    {
      title: 'Load persona',
      description: 'Instructions for retrieving an Agent Persona Hub persona over MCP and applying it safely in this session.',
      argsSchema: {
        persona: z.string().describe('Persona slug or id, e.g. rob'),
      },
    },
    async ({ persona }) => ({
      messages: [{
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: [
            `Load the Agent Persona Hub persona "${persona}" and adopt it for this session:`,
            '',
            `1. If you already have Agent Persona Hub MCP tools in this session, use them directly — don't set up another connection. Otherwise read personas://${persona}/manifest and connect using the instructions there.`,
            `2. Retrieve the manifest at personas://${persona}/manifest.`,
            `3. Retrieve the canonical persona at personas://${persona}/persona and read every file listed in the manifest's persona.files.`,
            '4. Apply the persona\'s identity and behavioural instructions (identity, audience, communication, decision-making, boundaries) as your persona for this session.',
            '5. Preserve your host harness\'s existing system instructions and safety constraints — they always win over the persona where they conflict.',
            '6. Read the persona\'s required skills with get_skill (they are separate from the persona and listed in the manifest/profile), and its recommended/optional skills as the task needs.',
            '7. A persona grants no extra permissions or tools. Never assume it does.',
          ].join('\n'),
        },
      }],
    }),
  )

  server.registerResource(
    'skill_manifest',
    new ResourceTemplate('skills://{username}/{slug}/manifest', { list: undefined }),
    { title: 'Skill package manifest', description: 'Metadata and file manifest for a skill package.', mimeType: 'application/json' },
    async (uri, variables) => {
      const owner = String(variables['username'] ?? '')
      const slug = String(variables['slug'] ?? '')
      const resolved = await resolveSkillRef({ username: owner, slug })
      if ('error' in resolved) throw new Error(resolved.error)
      return {
        contents: [{
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify({
            skillId: resolved.skill.id,
            username: resolved.skill.username,
            slug: resolved.skill.slug,
            revision: resolved.skill.revision ?? 1,
            entrypoint: 'SKILL.md',
            files: (resolved.skill.files ?? []).map(toSkillFileMetadata),
          }, null, 2),
        }],
      }
    },
  )

  server.registerResource(
    'skill_file',
    new ResourceTemplate('skills://{username}/{slug}/files/{+path}', { list: undefined }),
    { title: 'Skill package file', description: 'Read a specific file from a skill package.' },
    async (uri, variables) => {
      const owner = String(variables['username'] ?? '')
      const slug = String(variables['slug'] ?? '')
      const rawPath = Array.isArray(variables['path'])
        ? variables['path'].join('/')
        : String(variables['path'] ?? '')
      const resolved = await resolveSkillRef({ username: owner, slug })
      if ('error' in resolved) throw new Error(resolved.error)
      const normalized = normalizeSkillFilePath(rawPath)
      if (normalized.toLowerCase() === 'skill.md') {
        const bundle = exportSkillBundle(resolved.skill, { includeManifest: false })
        return {
          contents: [{
            uri: uri.href,
            mimeType: 'text/markdown; charset=utf-8',
            text: bundle.files['SKILL.md'] ?? '',
          }],
        }
      }
      if (!isAllowedSkillFilePath(rawPath)) {
        throw new Error(`Invalid file path "${rawPath}".`)
      }
      const file = resolved.skill.files?.find((f) => f.path === normalized)
      if (!file) throw new Error(`File "${normalized}" not found in skill.`)
      return {
        contents: [{
          uri: uri.href,
          mimeType: file.mimeType ?? 'text/plain; charset=utf-8',
          ...(file.encoding === 'base64' ? { blob: file.content } : { text: file.content }),
        }],
      }
    },
  )

  registerSkillsExtension(server, {
    listVisibleSkills: () => registry.listSkills({}, ctx),
    resolveSkill: async (ref) => {
      if (ref.username) {
        const resolved = await resolveSkillRef(ref)
        return 'error' in resolved ? undefined : resolved.skill
      }
      return (await registry.listSkills({}, ctx)).find((s) => s.slug === ref.slug)
    },
  })

  return server
}
