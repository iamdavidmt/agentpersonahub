import { describe, it, expect, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../../src/mcp/server.js'
import { InMemoryRegistry } from '../../src/store/registry.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createLocalServer } from '../../src/local.js'

type ToolResult = {
  content: Array<{ type: string; text?: string }>
  isError?: boolean
  structuredContent?: Record<string, unknown>
}

function resultJson(result: ToolResult): unknown {
  const text = result.content.find((c) => c.type === 'text')?.text
  return text ? JSON.parse(text) : result.structuredContent
}

let clients: Client[] = []
afterEach(async () => {
  for (const c of clients) await c.close().catch(() => undefined)
  clients = []
})

async function connect(registry: InMemoryRegistry, workspaceId?: string) {
  const server = createMcpServer(registry, 'agent-one', workspaceId ? { workspaceId } : undefined)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'agenthub-workspace-test', version: '0.0.1' })
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  clients.push(client)
  return client
}

async function setup() {
  const registry = new InMemoryRegistry()
  const acme = await registry.createWorkspace('alice', {
    name: 'Acme Marketing', instructions: 'Use British English.',
  })
  const smith = await registry.createWorkspace('alice', { name: 'Smith Consulting' })
  const globalSkill = await registry.createSkill('alice', {
    name: 'SEO Research', description: 'global', instructions: 'Search the web',
  })
  const acmeSkill = await registry.createSkill(
    'alice', { name: 'Acme SEO', description: 'acme', instructions: 'Acme search' },
    { workspaceId: acme.id },
  )
  const smithSkill = await registry.createSkill(
    'alice', { name: 'Smith SEO', description: 'smith', instructions: 'Smith search' },
    { workspaceId: smith.id },
  )
  await registry.createKnowledgeDocument('alice', acme.id, {
    title: 'Brand guidelines', content: 'Acme voice: friendly.',
  })
  return { registry, acme, smith, globalSkill, acmeSkill, smithSkill }
}

describe('Workspaces — MCP tools', () => {
  it('advertises workspace and clone tools', async () => {
    const { registry } = await setup()
    const client = await connect(registry)
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    for (const name of [
      'get_active_workspace', 'select_workspace', 'list_workspaces', 'get_workspace', 'create_workspace', 'update_workspace',
      'delete_workspace', 'get_workspace_context', 'list_workspace_knowledge',
      'get_workspace_knowledge', 'create_workspace_knowledge', 'clone_agent', 'clone_skill',
    ]) {
      expect(names).toContain(name)
    }
  })

  it('a global agent discovers global assets only and can clone into a workspace', async () => {
    const { registry, acme, globalSkill, acmeSkill } = await setup()
    const client = await connect(registry)

    const skills = resultJson(await client.callTool({
      name: 'list_skills', arguments: {},
    }) as ToolResult) as Array<{ id: string; name: string }>
    expect(skills.map((s) => s.name)).toEqual(['SEO Research'])

    const hidden = await client.callTool({
      name: 'get_skill', arguments: { id: acmeSkill.id },
    }) as ToolResult
    expect(hidden.isError).toBe(true)

    // Global context must not receive workspace instructions/knowledge.
    const ctx = await client.callTool({
      name: 'get_workspace_context', arguments: {},
    }) as ToolResult
    expect(ctx.isError).toBe(true)

    // Explicit workspace filters fail clearly instead of returning an empty list.
    const exact = await client.callTool({
      name: 'list_skills', arguments: { workspaceId: acme.id },
    }) as ToolResult
    expect(exact.isError).toBe(true)
    const workspaceKind = await client.callTool({
      name: 'list_skills', arguments: { scopeKind: 'workspace' },
    }) as ToolResult
    expect(workspaceKind.isError).toBe(true)

    const cloned = resultJson(await client.callTool({
      name: 'clone_skill',
      arguments: { skillId: globalSkill.id, workspaceId: acme.id, name: 'Acme SEO Research' },
    }) as ToolResult) as { id: string; scope: string; workspaceId: string; sourceAssetId: string }
    expect(cloned.scope).toBe('workspace')
    expect(cloned.workspaceId).toBe(acme.id)
    expect(cloned.sourceAssetId).toBe(globalSkill.id)
  })

  it('a workspace agent sees global + its own assets, its context, and nothing from other workspaces', async () => {
    const { registry, acme, smith, globalSkill, acmeSkill, smithSkill } = await setup()
    const client = await connect(registry, acme.id)

    const skills = resultJson(await client.callTool({
      name: 'list_skills', arguments: {},
    }) as ToolResult) as Array<{ name: string }>
    expect(skills.map((s) => s.name).sort()).toEqual(['Acme SEO', 'SEO Research'])

    const own = resultJson(await client.callTool({
      name: 'get_skill', arguments: { id: acmeSkill.id },
    }) as ToolResult) as { name: string }
    expect(own.name).toBe('Acme SEO')

    const other = await client.callTool({
      name: 'get_skill', arguments: { id: smithSkill.id },
    }) as ToolResult
    expect(other.isError).toBe(true)

    const otherBySlug = await client.callTool({
      name: 'get_skill', arguments: { username: 'alice', slug: 'smith-seo' },
    }) as ToolResult
    expect(otherBySlug.isError).toBe(true)

    // Search surfaces respect the same boundary.
    const searched = resultJson(await client.callTool({
      name: 'search_personas', arguments: { query: 'SEO' },
    }) as ToolResult) as unknown[]
    expect(Array.isArray(searched)).toBe(true)

    const ctx = resultJson(await client.callTool({
      name: 'get_workspace_context', arguments: {},
    }) as ToolResult) as {
      instructions: string
      knowledgeDocuments: Array<{ title: string; content: string }>
    }
    expect(ctx.instructions).toBe('Use British English.')
    expect(ctx.knowledgeDocuments.map((d) => d.title)).toEqual(['Brand guidelines'])
    expect(ctx.knowledgeDocuments[0]!.content).toContain('friendly')

    const active = resultJson(await client.callTool({
      name: 'get_active_workspace', arguments: {},
    }) as ToolResult) as { activeWorkspaceId: string }
    expect(active.activeWorkspaceId).toBe(acme.id)

    const switchResult = resultJson(await client.callTool({
      name: 'select_workspace', arguments: { workspaceId: smith.id },
    }) as ToolResult) as { activeWorkspaceId: string }
    expect(switchResult.activeWorkspaceId).toBe(smith.id)
    const afterSwitch = resultJson(await client.callTool({
      name: 'list_skills', arguments: {},
    }) as ToolResult) as Array<{ name: string }>
    expect(afterSwitch.map((s) => s.name).sort()).toEqual(['SEO Research', 'Smith SEO'])
    const switchedCtx = resultJson(await client.callTool({
      name: 'get_active_workspace', arguments: {},
    }) as ToolResult) as { activeWorkspaceId: string }
    expect(switchedCtx.activeWorkspaceId).toBe(smith.id)

    const badSwitch = await client.callTool({
      name: 'select_workspace', arguments: { workspaceId: 'missing' },
    }) as ToolResult
    expect(badSwitch.isError).toBe(true)
    const backToGlobal = resultJson(await client.callTool({
      name: 'select_workspace', arguments: { workspaceId: null },
    }) as ToolResult) as { activeWorkspaceId: string | null }
    expect(backToGlobal.activeWorkspaceId).toBeNull()

    await client.callTool({ name: 'select_workspace', arguments: { workspaceId: acme.id } })
    const knowledge = resultJson(await client.callTool({
      name: 'list_workspace_knowledge', arguments: {},
    }) as ToolResult) as Array<{ title: string }>
    expect(knowledge.map((d) => d.title)).toEqual(['Brand guidelines'])
    expect(globalSkill.id).toBeTruthy()
  })

  it('creates workspace assets by default and refuses cross-workspace destinations', async () => {
    const { registry, acme, smith } = await setup()
    const client = await connect(registry, acme.id)

    const created = resultJson(await client.callTool({
      name: 'create_skill',
      arguments: { name: 'Acme Writer Skill', description: 'x', instructions: 'Write' },
    }) as ToolResult) as { scope: string; workspaceId: string }
    expect(created.scope).toBe('workspace')
    expect(created.workspaceId).toBe(acme.id)

    const refused = await client.callTool({
      name: 'create_skill',
      arguments: { name: 'Sneaky', description: 'x', workspaceId: smith.id },
    }) as ToolResult
    expect(refused.isError).toBe(true)
  })

  it('manages workspaces over MCP with safe deletion', async () => {
    const { registry } = await setup()
    const client = await connect(registry)
    const created = resultJson(await client.callTool({
      name: 'create_workspace',
      arguments: { name: 'Finance', description: 'Finance dept', instructions: 'Be precise.' },
    }) as ToolResult) as { id: string; name: string }
    expect(created.name).toBe('Finance')

    const listed = resultJson(await client.callTool({
      name: 'list_workspaces', arguments: {},
    }) as ToolResult) as Array<{ name: string }>
    expect(listed.map((w) => w.name)).toContain('Finance')

    const unconfirmed = await client.callTool({
      name: 'delete_workspace', arguments: { workspaceId: created.id },
    }) as ToolResult
    expect(unconfirmed.isError).toBe(true)

    const deleted = resultJson(await client.callTool({
      name: 'delete_workspace', arguments: { workspaceId: created.id, confirm: true },
    }) as ToolResult) as { deleted: boolean }
    expect(deleted.deleted).toBe(true)
  })

  it('reads the connection workspace from the X-Workspace-Id header over HTTP', async () => {
    const { registry, acme } = await setup()
    const server = await createLocalServer(registry, 0)
    try {
      const inWorkspace = new Client({ name: 'ws-http', version: '0.0.1' })
      const t1 = new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
        requestInit: { headers: { 'X-Workspace-Id': acme.id } },
      })
      await inWorkspace.connect(t1)
      const ctxResult = resultJson(await inWorkspace.callTool({
        name: 'get_workspace_context', arguments: {},
      }) as ToolResult) as { instructions: string }
      expect(ctxResult.instructions).toBe('Use British English.')
      const skills = resultJson(await inWorkspace.callTool({
        name: 'list_skills', arguments: {},
      }) as ToolResult) as Array<{ name: string }>
      expect(skills.map((s) => s.name).sort()).toEqual(['Acme SEO', 'SEO Research'])
      await inWorkspace.close()

      const global = new Client({ name: 'global-http', version: '0.0.1' })
      const t2 = new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`))
      await global.connect(t2)
      const denied = await global.callTool({
        name: 'get_workspace_context', arguments: {},
      }) as ToolResult
      expect(denied.isError).toBe(true)
      const globalSkills = resultJson(await global.callTool({
        name: 'list_skills', arguments: {},
      }) as ToolResult) as Array<{ name: string }>
      expect(globalSkills.map((s) => s.name)).toEqual(['SEO Research'])
      await global.close()
    } finally {
      await server.close()
    }
  }, 15000)

  it('rejects an unknown X-Workspace-Id header over HTTP', async () => {
    const { registry } = await setup()
    const server = await createLocalServer(registry, 0)
    try {
      const res = await fetch(`${server.url}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'accept': 'application/json, text/event-stream',
          'x-workspace-id': 'no-such-workspace',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'bad-workspace-test', version: '0.0.1' },
          },
        }),
      })
      expect(res.status).toBe(404)
      expect(await res.json()).toMatchObject({ code: 'WORKSPACE_NOT_FOUND' })
    } finally {
      await server.close()
    }
  })

  it('clones a global persona into the active workspace', async () => {
    const { registry, acme } = await setup()
    const globalAgent = await registry.createAgent('alice', {
      name: 'Researcher', description: 'global persona',
    })
    const client = await connect(registry, acme.id)
    const cloned = resultJson(await client.callTool({
      name: 'clone_agent', arguments: { agentId: globalAgent.id },
    }) as ToolResult) as { scope: string; workspaceId: string; sourceAssetId: string; sourceVersion?: number }
    expect(cloned.scope).toBe('workspace')
    expect(cloned.workspaceId).toBe(acme.id)
    expect(cloned.sourceAssetId).toBe(globalAgent.id)
    expect(cloned.sourceVersion).toBe(1)
  })
})
