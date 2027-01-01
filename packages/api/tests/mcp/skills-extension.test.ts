import { createHash } from 'node:crypto'
import { describe, it, expect, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'
import { createMcpServer } from '../../src/mcp/server.js'
import { createSeededRegistry } from '../../src/store/registry.js'
import { createApp } from '../../src/app.js'

const SkillsListResultSchema = z.object({
  resultType: z.string(),
  skills: z.array(z.object({
    uri: z.string(),
    frontmatter: z.object({
      name: z.string(),
      description: z.string(),
      license: z.string().optional(),
      compatibility: z.string().optional(),
      metadata: z.record(z.string(), z.string()),
    }),
    resources: z.array(z.object({
      uri: z.string(),
      digest: z.string(),
      size: z.number(),
    })),
  })),
  nextCursor: z.string().optional(),
})

const SkillsGetResultSchema = z.object({
  resultType: z.string(),
  skill: z.object({
    uri: z.string(),
    frontmatter: z.object({
      name: z.string(),
      description: z.string(),
      metadata: z.record(z.string(), z.string()),
    }),
    resources: z.array(z.object({
      uri: z.string(),
      digest: z.string(),
      size: z.number(),
    })),
  }),
})

let client: Client | undefined
afterEach(async () => { await client?.close() })

async function connectClient(username = 'localdev', workspaceId?: string) {
  const registry = await createSeededRegistry()
  const server = createMcpServer(registry, username, { workspaceId })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'skills-ext-test', version: '0.0.1' })
  await server.connect(st)
  await client.connect(ct)
  return { client: client!, registry }
}

describe('Official MCP Skills extension (io.modelcontextprotocol/skills)', () => {
  it('declares io.modelcontextprotocol/skills in server capabilities', async () => {
    const { client } = await connectClient()
    const caps = client.getServerCapabilities() as {
      resources?: unknown
      extensions?: Record<string, unknown>
    }
    expect(caps.resources).toBeDefined()
    expect(caps.extensions?.['io.modelcontextprotocol/skills']).toEqual({ directoryRead: false })
  })

  it('lists skills via skills/list with frontmatter and sha256 resource manifests', async () => {
    const { client, registry } = await connectClient()
    await registry.createSkill('alice', {
      name: 'Packaged Skill',
      description: 'Skill with supporting files',
      instructions: 'See references/guide.md',
      files: [
        { path: 'references/guide.md', content: '# Guide\nHello', encoding: 'utf8' },
      ],
    })

    const res = await client.request(
      { method: 'skills/list', params: {} },
      SkillsListResultSchema,
    )
    expect(res.resultType).toBe('complete')
    const packaged = res.skills.find((s) => s.uri === 'skill://alice/packaged-skill/SKILL.md')
    expect(packaged).toBeDefined()
    expect(packaged!.frontmatter.name).toBe('packaged-skill')
    expect(packaged!.frontmatter.description).toBe('Skill with supporting files')
    expect(packaged!.frontmatter.metadata.username).toBe('alice')
    expect(packaged!.resources.map((r) => r.uri)).toEqual([
      'skill://alice/packaged-skill/SKILL.md',
      'skill://alice/packaged-skill/references/guide.md',
    ])

    // Read SKILL.md and supporting file via resources/read and verify sha256 digests
    const skillMdRead = await client.readResource({ uri: 'skill://alice/packaged-skill/SKILL.md' })
    const skillMdText = (skillMdRead.contents[0] as { text: string }).text
    expect(skillMdText).toContain('slug: "packaged-skill"')
    expect(skillMdText).toContain('See references/guide.md')
    const expectedSkillMdDigest = `sha256:${createHash('sha256').update(skillMdText, 'utf8').digest('hex')}`
    expect(packaged!.resources[0]!.digest).toBe(expectedSkillMdDigest)
    expect(packaged!.resources[0]!.size).toBe(Buffer.byteLength(skillMdText, 'utf8'))

    const guideRead = await client.readResource({ uri: 'skill://alice/packaged-skill/references/guide.md' })
    expect((guideRead.contents[0] as { text: string }).text).toBe('# Guide\nHello')
  })

  it('retrieves a single skill via skills/get and rejects unknown/invalid URIs with -32602', async () => {
    const { client } = await connectClient()
    const got = await client.request(
      { method: 'skills/get', params: { uri: 'skill://agentpersonahub/using-agent-persona-hub/SKILL.md' } },
      SkillsGetResultSchema,
    )
    expect(got.resultType).toBe('complete')
    expect(got.skill.uri).toBe('skill://agentpersonahub/using-agent-persona-hub/SKILL.md')
    expect(got.skill.frontmatter.name).toBe('using-agent-persona-hub')

    // Shorthand single-segment URI also resolves
    const shorthand = await client.request(
      { method: 'skills/get', params: { uri: 'skill://using-agent-persona-hub/SKILL.md' } },
      SkillsGetResultSchema,
    )
    expect(shorthand.skill.uri).toBe('skill://agentpersonahub/using-agent-persona-hub/SKILL.md')

    await expect(
      client.request({ method: 'skills/get', params: { uri: 'skill://nobody/missing/SKILL.md' } }, SkillsGetResultSchema),
    ).rejects.toMatchObject({ code: -32602 })

    await expect(
      client.request({ method: 'skills/get', params: { uri: 'https://example.com/SKILL.md' } }, SkillsGetResultSchema),
    ).rejects.toMatchObject({ code: -32602 })
  })

  it('confines skills/list, skills/get, and skill:// resources/read to the active workspace', async () => {
    const registry = await createSeededRegistry()
    const wsA = await registry.createWorkspace('alice', { name: 'Workspace A' })
    const wsB = await registry.createWorkspace('alice', { name: 'Workspace B' })
    await registry.createSkill('alice', {
      name: 'WS A Skill',
      description: 'Only in A',
      instructions: 'Secret A',
      scope: 'workspace',
      workspaceId: wsA.id,
    })
    await registry.createSkill('alice', {
      name: 'WS B Skill',
      description: 'Only in B',
      instructions: 'Secret B',
      scope: 'workspace',
      workspaceId: wsB.id,
    })

    const serverA = createMcpServer(registry, 'alice', { workspaceId: wsA.id })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'ws-a-client', version: '0.0.1' })
    await serverA.connect(st)
    await client.connect(ct)

    const listed = await client.request({ method: 'skills/list', params: {} }, SkillsListResultSchema)
    const uris = listed.skills.map((s) => s.uri)
    expect(uris).toContain('skill://alice/ws-a-skill/SKILL.md')
    expect(uris).not.toContain('skill://alice/ws-b-skill/SKILL.md')

    await expect(
      client.request({ method: 'skills/get', params: { uri: 'skill://alice/ws-b-skill/SKILL.md' } }, SkillsGetResultSchema),
    ).rejects.toMatchObject({ code: -32602 })

    await expect(
      client.readResource({ uri: 'skill://alice/ws-b-skill/SKILL.md' }),
    ).rejects.toThrow()
  })
})

describe('Automatic Persona and Skill Discovery instructions', () => {
  it('includes Automatic Persona and Skill Discovery in using-agent-persona-hub, MCP instructions, and /llms.txt', async () => {
    const { client, registry } = await connectClient()
    const instructions = client.getInstructions() ?? ''
    expect(instructions).toContain('AUTOMATIC DISCOVERY')
    expect(instructions).toContain('skills/list')

    const skill = await registry.getSkillBySlug('agentpersonahub', 'using-agent-persona-hub')
    expect(skill?.instructions).toContain('## Automatic Persona and Skill Discovery')
    expect(skill?.instructions).toContain('Never require users to mention Agent Persona Hub.')
    expect(skill?.instructions).toContain('Don\'t load all available skills.')

    const app = createApp({ registry })
    const res = await app.request('/llms.txt')
    const llms = await res.text()
    expect(llms).toContain('## Automatic discovery on user tasks')
    expect(llms).toContain('io.modelcontextprotocol/skills')
    expect(llms).toContain('skills/list')
  })
})
