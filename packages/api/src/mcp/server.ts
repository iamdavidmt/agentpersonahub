import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { parseRevisionRef, RegistryError, definedPatch, type Registry } from '../store/registry.js'
import {
  AGENTHUB_MCP_SKILL,
  PersonaImportError,
  exportPersonaBundle,
  importPersonaBundle,
  parseManifestYaml,
  personaExportSourceFromAgent,
  renderPersonaBody,
  type Agent,
  type PersonaExportFormat,
  type PersonaExportSource,
  type Skill,
} from '@agenthub/shared'
import { resolveAppVersion } from '../version.js'

/**
 * Sent as the MCP initialize `instructions`, so a newly connected agent is
 * told to read the bootstrap getting-started skill before other work.
 * Mirrors the first-step section of GET /llms.txt.
 */
const MCP_SERVER_INSTRUCTIONS = [
  'Agent Persona Hub is a self-hosted registry of portable AI agent personas and reusable skills.',
  'There are no accounts or permissions: you identify yourself with the username on this connection (X-Username header / AGENTPERSONAHUB_USERNAME), which is stamped on items you create and recorded in the audit log for every mutation.',
  `FIRST STEP: call get_skill with username "${AGENTHUB_MCP_SKILL.username}" and slug "${AGENTHUB_MCP_SKILL.slug}" to read the official "${AGENTHUB_MCP_SKILL.name}" getting-started skill, then follow its instructions for all other Agent Persona Hub work. Skip only if you have already read it in this session. If get_skill reports it not found, continue with the llms.txt instructions on the same host instead of stopping.`,
  'A fresh instance starts empty — no personas or skills yet apart from that getting-started skill — so empty list_agents/list_skills results are expected, not an error; create the first item with create_agent/create_skill when your task needs one.',
  'There is no private/public distinction: anyone may read and change any item (changes are audit-logged).',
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

/**
 * Creates an Agent Persona Hub MCP server exposing the registry as tools.
 * `username` is the caller's self-declared identity for this connection:
 * stamped as creator on created items and recorded in the audit log.
 */
export function createMcpServer(registry: Registry, username: string): McpServer {
  const server = new McpServer(
    { name: 'agent-persona-hub', version: resolveAppVersion() },
    { instructions: MCP_SERVER_INSTRUCTIONS },
  )

  // Resolve an agent/skill by id or creator-username+slug. There is no
  // private/public distinction: every item is readable by any caller.
  async function resolveAgent(args: { id?: string | undefined; username?: string | undefined; slug?: string | undefined }) {
    let agent = args.id ? await registry.getAgentById(args.id) : undefined
    if (!agent && args.username && args.slug) {
      agent = await registry.getAgentBySlug(args.username, args.slug)
    }
    return agent
  }

  async function resolveSkill(args: { id?: string | undefined; username?: string | undefined; slug?: string | undefined }) {
    let skill = args.id ? await registry.getSkillById(args.id) : undefined
    if (!skill && args.username && args.slug) {
      skill = await registry.getSkillBySlug(args.username, args.slug)
    }
    return skill
  }

  type AgentResolution = { agent: Agent } | { error: string }
  type SkillResolution = { skill: Skill } | { error: string }

  // Resolve an agent at an optional revision ref ('latest' or a number);
  // without a revision this is plain resolveAgent (latest content).
  async function resolveAgentRef(args: {
    id?: string | undefined
    username?: string | undefined
    slug?: string | undefined
    revision?: string | number | undefined
  }): Promise<AgentResolution> {
    if (args.revision === undefined) {
      const agent = await resolveAgent(args)
      return agent ? { agent } : { error: 'Persona not found.' }
    }
    const ref = parseRevisionRef(args.revision)
    if (!ref) {
      return { error: `Invalid revision reference: ${String(args.revision)}. Use "latest" or a revision number.` }
    }
    let agent: Agent | undefined
    if (args.id) {
      agent = await registry.getAgentRevisionById(args.id, ref)
    } else if (args.username && args.slug) {
      agent = await registry.getAgentAtRevision(args.username, args.slug, ref)
    } else if (args.slug) {
      const match = (await registry.listAgents({})).find((a) => a.slug === args.slug)
      if (match) agent = await registry.getAgentRevisionById(match.id, ref)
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
      ? await registry.getSkillRevisionById(args.id, ref)
      : args.username && args.slug
        ? await registry.getSkillAtRevision(args.username, args.slug, ref)
        : undefined
    return skill ? { skill } : { error: 'Skill revision not found.' }
  }

  // ── Persona distribution (read-only) ─────────────────────────────────────
  // Every persona in the registry is distributable; there is no visibility gate.

  type DistributionResolution =
    | { agent: Agent; source: PersonaExportSource }
    | { error: string }

  async function resolveDistribution(
    args: { id?: string | undefined; username?: string | undefined; slug?: string | undefined; revision?: string | number | undefined },
  ): Promise<DistributionResolution> {
    if (args.revision !== undefined) {
      const resolved = await resolveAgentRef(args)
      if ('error' in resolved) return { error: resolved.error }
      return { agent: resolved.agent, source: personaExportSourceFromAgent(resolved.agent) }
    }
    let agent = await resolveAgent(args)
    if (!agent) {
      const ref = args.id ?? args.slug
      if (ref) {
        const all = await registry.listAgents({})
        agent = all.find((a) => a.slug === ref)
      }
    }
    if (!agent) return { error: 'Persona not found.' }
    return { agent, source: personaExportSourceFromAgent(agent) }
  }

  async function visiblePersonas(): Promise<Agent[]> {
    return registry.listAgents({})
  }

  function personaSummary(agent: Agent) {
    return {
      id: agent.slug,
      slug: agent.slug,
      name: agent.name,
      description: agent.description,
      author: agent.username,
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

  // ─── Agents ────────────────────────────────────────────────────────────────

  server.registerTool(
    'list_agents',
    {
      title: 'List agents',
      description:
        'List personas in the Agent Persona Hub registry. Defaults to all personas; pass scope="mine" for the caller\'s own personas.',
      inputSchema: z.object({
        scope: z.enum(['public', 'mine']).optional().describe('all (default) or mine'),
        search: z.string().optional().describe('Search name, slug and description'),
        tag: z.string().optional(),
        category: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ scope, search, tag, category, limit }) => {
      const agents = await registry.listAgents({
        ...(scope === 'mine' ? { username } : {}),
        search,
        tag,
        category,
      })
      return ok(limit ? agents.slice(0, limit) : agents)
    },
  )

  server.registerTool(
    'get_agent',
    {
      title: 'Get agent',
      description: 'Read one persona by id, or by creator username + slug. Pass revision ("latest" by default, or a number) to read a specific immutable revision.',
      inputSchema: z.object({
        id: z.string().optional().describe('Agent id'),
        username: z.string().optional().describe('Owner username (with slug)'),
        slug: z.string().optional(),
        revision: revisionSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, username, slug, revision }) => {
      const resolved = await resolveAgentRef({ id, username, slug, revision })
      if ('error' in resolved) return fail(resolved.error)
      return ok(resolved.agent)
    },
  )

  server.registerTool(
    'create_agent',
    {
      title: 'Create agent',
      description: 'Create a new persona stamped with the caller username as creator.',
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
      }),
    },
    async (input) => {
      try {
        const agent = await registry.createAgent(username, {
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
        })
        return ok(agent)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'update_agent',
    {
      title: 'Update agent',
      description:
        'Update a persona. Content-changing saves bump the persona revision and store an immutable revision snapshot; the caller username is recorded in the audit log.',
      inputSchema: z.object({
        agentId: z.string(),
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
        const { agentId, ...patch } = input
        const updated = await registry.updateAgent(agentId, username, definedPatch(patch) as never)
        if (!updated) return fail('Persona not found.')
        return ok(updated)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'get_agent_persona',
    {
      title: 'Get agent persona bundle',
      description:
        'Export a persona record as its portable persona bundle (persona.md with YAML frontmatter + manifest.json). Harness-agnostic: contains no skills, tools, model or credentials. Pass revision to export a specific revision (default latest).',
      inputSchema: z.object({
        id: z.string().optional().describe('Agent id'),
        username: z.string().optional().describe('Owner username (with slug)'),
        slug: z.string().optional(),
        revision: revisionSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, username, slug, revision }) => {
      const resolved = await resolveAgentRef({ id, username, slug, revision })
      if ('error' in resolved) {
        return fail(resolved.error)
      }
      const bundle = exportPersonaBundle(personaExportSourceFromAgent(resolved.agent))
      return ok(bundle)
    },
  )

  server.registerTool(
    'import_agent_persona',
    {
      title: 'Import agent persona bundle',
      description:
        'Create an agent from a portable persona bundle: a files map with persona.md and/or manifest.json (see get_agent_persona output).',
      inputSchema: z.object({
        files: z.record(z.string(), z.string()).describe('Map of relative file paths to contents, e.g. { "persona.md": "…" }'),
      }),
    },
    async ({ files }) => {
      try {
        const imported = importPersonaBundle(files)
        const agent = await registry.createAgent(username, {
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
        })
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
        'List skills in the Agent Persona Hub skill registry. Defaults to all skills; pass scope="mine" for the caller\'s own.',
      inputSchema: z.object({
        scope: z.enum(['public', 'mine']).optional(),
        search: z.string().optional(),
        tag: z.string().optional(),
        category: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ scope, search, tag, category, limit }) => {
      const skills = await registry.listSkills({
        ...(scope === 'mine' ? { username } : {}),
        search,
        tag,
        category,
      })
      return ok(limit ? skills.slice(0, limit) : skills)
    },
  )

  server.registerTool(
    'get_skill',
    {
      title: 'Get skill',
      description: 'Read one skill by id, or by creator username + slug. Pass revision ("latest" by default, or a number) to read a specific immutable revision.',
      inputSchema: z.object({
        id: z.string().optional(),
        username: z.string().optional(),
        slug: z.string().optional(),
        revision: revisionSchema,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, username, slug, revision }) => {
      const resolved = await resolveSkillRef({ id, username, slug, revision })
      if ('error' in resolved) return fail(resolved.error)
      return ok(resolved.skill)
    },
  )

  server.registerTool(
    'create_skill',
    {
      title: 'Create skill',
      description: 'Create a new reusable skill stamped with the caller username as creator.',
      inputSchema: z.object({
        name: z.string().min(1),
        description: z.string().min(1),
        instructions: z.string().optional(),
        tags: z.array(z.string()).optional(),
        category: z.string().optional(),
        compatibilityNotes: z.string().optional(),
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
        })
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
        'Update a skill. Content-changing saves bump the skill revision and store an immutable revision snapshot; the caller username is recorded in the audit log.',
      inputSchema: z.object({
        skillId: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
        instructions: z.string().optional(),
        tags: z.array(z.string()).optional(),
        category: z.string().optional(),
        compatibilityNotes: z.string().optional(),
      }),
    },
    async (input) => {
      try {
        const { skillId, ...patch } = input
        const updated = await registry.updateSkill(skillId, username, definedPatch(patch) as never)
        if (!updated) return fail('Skill not found.')
        return ok(updated)
      } catch (err) {
        return caught(err)
      }
    },
  )

  server.registerTool(
    'delete_agent',
    {
      title: 'Delete agent',
      description: 'Delete a persona. The caller username is recorded in the audit log.',
      inputSchema: z.object({ agentId: z.string() }),
      annotations: { openWorldHint: true },
    },
    async ({ agentId }) => {
      const deleted = await registry.deleteAgent(agentId, username)
      if (!deleted) return fail('Persona not found.')
      return ok({ deleted: true, agentId })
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
      const deleted = await registry.deleteSkill(skillId, username)
      if (!deleted) return fail('Skill not found.')
      return ok({ deleted: true, skillId })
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
            '2. Follow its instructions: identify with a stable username (stamped as creator and audit-logged), discover with list_*/get_*, save with create_*/update_*/delete_*, and adopt personas via the personas:// resources / load_persona prompt without granting them extra permissions.',
            '3. If get_skill says the skill is not found, or list_agents/list_skills come back empty (a fresh instance starts with no personas or skills yet apart from the getting-started skill — that is expected, not an error), continue rather than stopping: fetch llms.txt from the same host as this MCP endpoint and follow those instructions, creating the first persona/skill with create_agent/create_skill when the task needs one.',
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
  return server
}
