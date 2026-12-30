import { describe, it, expect } from 'vitest'
import { InMemoryRegistry } from '../../src/store/registry.js'
import { createApp } from '../../src/app.js'
import { AGENTHUB_MCP_SKILL, exportSkillBundle, importSkillBundle } from '@agenthub/shared'
import { llmsText } from '../../src/handlers/llms.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../../src/mcp/server.js'

type ToolResult = { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown }

function resultJson<T>(result: ToolResult): T {
  const text = result.content?.find((c) => c.type === 'text')?.text
  return (text ? JSON.parse(text) : result.structuredContent) as T
}

describe('skill supporting files', () => {
  it('documents the authoring flow for agents in llms.txt and the bootstrap skill', () => {
    const instructions = llmsText('http://localhost')
    for (const needle of [
      'export_skill_bundle',
      'import_skill_bundle',
      'list_skill_files',
      'get_skill_file',
      '`files: [{ "path": "references/guide.md"',
      '64 files, 512 KB per file',
    ]) {
      expect(instructions).toContain(needle)
    }
    expect(AGENTHUB_MCP_SKILL.instructions).toContain('## Skills with supporting documents')
    expect(AGENTHUB_MCP_SKILL.instructions).toContain('export_skill_bundle, import_skill_bundle')
  })

  it('validates paths and round-trips through store', async () => {
    const registry = new InMemoryRegistry()
    const created = await registry.createSkill('localdev', {
      name: 'Bundled Skill',
      description: 'Has files',
      instructions: 'Use the refs.',
      files: [
        { path: 'references/guide.md', content: '# Guide' },
        { path: 'scripts/check.sh', content: 'echo ok' },
      ],
    })
    expect(created.files?.map((f) => f.path)).toEqual(['references/guide.md', 'scripts/check.sh'])

    const fetched = await registry.getSkillById(created.id)
    expect(fetched?.files?.[0]?.content).toContain('Guide')

    await expect(registry.createSkill('localdev', {
      name: 'Bad',
      description: 'bad',
      files: [{ path: '../secret.txt', content: 'nope' }],
    })).rejects.toThrow(/Invalid file path/)

    await expect(registry.createSkill('localdev', {
      name: 'Bad2',
      description: 'bad',
      files: [{ path: '/etc/passwd', content: 'nope' }],
    })).rejects.toThrow(/Invalid file path/)
  })

  it('exports/imports bundles with supporting files', async () => {
    const bundle = exportSkillBundle({
      name: 'Bundled Skill',
      description: 'Has files',
      instructions: 'Body',
      files: [
        { path: 'references/guide.md', content: '# Guide' },
        { path: 'scripts/check.sh', content: 'echo ok' },
      ],
      slug: 'bundled-skill',
      username: 'alice',
    })
    expect(bundle.files['SKILL.md']).toContain('name: "Bundled Skill"')
    expect(bundle.files['references/guide.md']).toBe('# Guide')
    const imported = importSkillBundle(bundle.files)
    expect(imported.files?.map((f) => f.path)).toEqual(['references/guide.md', 'scripts/check.sh'])
  })

  it('REST create/update/export/import supports files', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })

    const createRes = await app.request('/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Username': 'localdev' },
      body: JSON.stringify({
        name: 'Bundled',
        description: 'desc',
        instructions: 'do it',
        files: [{ path: 'references/a.md', content: 'A' }],
      }),
    })
    expect(createRes.status).toBe(201)
    const created = await createRes.json() as { id: string }

    const updateRes = await app.request(`/skills/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Username': 'localdev' },
      body: JSON.stringify({ files: [{ path: 'scripts/run.sh', content: 'echo hi' }] }),
    })
    expect(updateRes.status).toBe(200)
    const updated = await updateRes.json() as { files: Array<{ path: string }> }
    expect(updated.files[0].path).toBe('scripts/run.sh')

    const exportRes = await app.request(`/skills/${created.id}/export`)
    expect(exportRes.status).toBe(200)
    const exported = await exportRes.json() as { files: Record<string, string> }
    expect(exported.files['scripts/run.sh']).toBe('echo hi')

    const importRes = await app.request('/skills/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Username': 'localdev' },
      body: JSON.stringify({ files: exported.files }),
    })
    expect(importRes.status).toBe(201)
    const imported = await importRes.json() as { files: Array<{ path: string }> }
    expect(imported.files[0].path).toBe('scripts/run.sh')
  })

  it('MCP create/get/update/export/import supports files', async () => {
    const registry = new InMemoryRegistry()
    const server = createMcpServer(registry, 'localdev')
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0.0.1' })
    await server.connect(serverTransport)
    await client.connect(clientTransport)
    try {
      const created = resultJson<{ id: string; files: Array<{ path: string }> }>(await client.callTool({
        name: 'create_skill',
        arguments: {
          name: 'MCP Skill', description: 'd',
          files: [{ path: 'references/r.md', content: '# R' }],
        },
      }) as ToolResult)
      expect(created.files[0].path).toBe('references/r.md')

      const got = resultJson<{ files: Array<{ content: string }> }>(await client.callTool({ name: 'get_skill', arguments: { id: created.id } }) as ToolResult)
      expect(got.files[0].content).toBe('# R')

      const updated = resultJson<{ files: Array<{ path: string }> }>(await client.callTool({
        name: 'update_skill',
        arguments: { skillId: created.id, files: [{ path: 'scripts/s.sh', content: 'echo s' }] },
      }) as ToolResult)
      expect(updated.files[0].path).toBe('scripts/s.sh')

      const bundle = resultJson<{ files: Record<string, string> }>(await client.callTool({ name: 'export_skill_bundle', arguments: { id: created.id } }) as ToolResult)
      expect(bundle.files['scripts/s.sh']).toBe('echo s')

      const imported = resultJson<{ files: Array<{ path: string }> }>(await client.callTool({ name: 'import_skill_bundle', arguments: { files: bundle.files } }) as ToolResult)
      expect(imported.files[0].path).toBe('scripts/s.sh')
    } finally {
      await client.close()
    }
  })
})
