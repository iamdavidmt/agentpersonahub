import { describe, it, expect } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { InMemoryRegistry } from '../../src/store/registry.js'
import { createMcpServer } from '../../src/mcp/server.js'

type ToolResult = { content?: Array<{ type: string; text?: string }>; isError?: boolean }

function resultJson<T>(result: ToolResult): T {
  const text = result.content?.find((c) => c.type === 'text')?.text ?? '{}'
  return JSON.parse(text) as T
}

describe('MCP progressive skill file access (Phase 3)', () => {
  it('supports compact get_skill, list_skill_files, get_skill_file (text, binary, SKILL.md, revisions), and resources', async () => {
    const registry = new InMemoryRegistry()
    const binBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')
    const skill = await registry.createSkill('alice', {
      name: 'Progressive Skill',
      description: 'Large package',
      instructions: 'See docs/v1/guide.md',
      files: [
        { path: 'docs/v1/guide.md', content: '# V1 Guide' },
        { path: 'assets/logo.png', content: binBase64, encoding: 'base64' },
      ],
    })
    await registry.upsertSkillFile(skill.id, 'alice', {
      path: 'docs/v1/guide.md',
      content: '# V2 Guide',
    })

    const server = createMcpServer(registry, 'bob')
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0.0.1' })
    await server.connect(serverTransport)
    await client.connect(clientTransport)

    try {
      // Default get_skill still returns full files array (backward compat)
      const full = resultJson<{ files?: unknown[] }>(
        (await client.callTool({ name: 'get_skill', arguments: { id: skill.id } })) as ToolResult,
      )
      expect(full.files).toHaveLength(2)

      // Compact get_skill omits files and returns fileManifest
      const compact = resultJson<{ files?: unknown; fileManifest: Array<{ path: string; size: number }> }>(
        (await client.callTool({ name: 'get_skill', arguments: { id: skill.id, compact: true } })) as ToolResult,
      )
      expect(compact.files).toBeUndefined()
      expect(compact.fileManifest.map((f) => f.path)).toEqual(['assets/logo.png', 'docs/v1/guide.md'])

      // list_skill_files
      const listed = resultJson<{ entrypoint: string; files: Array<{ path: string }> }>(
        (await client.callTool({ name: 'list_skill_files', arguments: { id: skill.id } })) as ToolResult,
      )
      expect(listed.entrypoint).toBe('SKILL.md')
      expect(listed.files.map((f) => f.path)).toEqual(['assets/logo.png', 'docs/v1/guide.md'])

      // get_skill_file for SKILL.md
      const mdFile = resultJson<{ path: string; content: string }>(
        (await client.callTool({ name: 'get_skill_file', arguments: { id: skill.id, path: 'SKILL.md' } })) as ToolResult,
      )
      expect(mdFile.path).toBe('SKILL.md')
      expect(mdFile.content).toContain('name: "Progressive Skill"')

      // get_skill_file for binary file
      const binFile = resultJson<{ encoding: string; content: string; mimeType: string }>(
        (await client.callTool({ name: 'get_skill_file', arguments: { id: skill.id, path: 'assets/logo.png' } })) as ToolResult,
      )
      expect(binFile.encoding).toBe('base64')
      expect(binFile.content).toBe(binBase64)
      expect(binFile.mimeType).toBe('image/png')

      // get_skill_file at historical revision 1
      const rev1File = resultJson<{ content: string; revision: number }>(
        (await client.callTool({
          name: 'get_skill_file',
          arguments: { id: skill.id, path: 'docs/v1/guide.md', revision: 1 },
        })) as ToolResult,
      )
      expect(rev1File.revision).toBe(1)
      expect(rev1File.content).toBe('# V1 Guide')

      // Rejects traversal path
      const badRes = (await client.callTool({
        name: 'get_skill_file',
        arguments: { id: skill.id, path: '../secret.txt' },
      })) as ToolResult
      expect(badRes.isError).toBe(true)

      // MCP resources: manifest + file
      const manifestRes = await client.readResource({ uri: `skills://alice/${skill.slug}/manifest` })
      expect(manifestRes.contents[0]!.text).toContain('docs/v1/guide.md')

      const fileRes = await client.readResource({ uri: `skills://alice/${skill.slug}/files/docs/v1/guide.md` })
      expect(fileRes.contents[0]!.text).toBe('# V2 Guide')
    } finally {
      await client.close()
    }
  })

  it('enforces workspace isolation on MCP skill file tools', async () => {
    const registry = new InMemoryRegistry()
    const ws = await registry.createWorkspace('alice', { name: 'WS1' })
    const skill = await registry.createSkill('alice', {
      name: 'Scoped Skill',
      description: 'Private',
      scope: 'workspace',
      workspaceId: ws.id,
      files: [{ path: 'references/secret.md', content: 'top secret' }],
    })

    // Connection without workspace cannot access workspace skill files
    const serverNoWs = createMcpServer(registry, 'bob')
    const [ct1, st1] = InMemoryTransport.createLinkedPair()
    const c1 = new Client({ name: 'test-nows', version: '0.0.1' })
    await serverNoWs.connect(st1)
    await c1.connect(ct1)
    try {
      const res = (await c1.callTool({
        name: 'get_skill_file',
        arguments: { id: skill.id, path: 'references/secret.md' },
      })) as ToolResult
      expect(res.isError).toBe(true)
    } finally {
      await c1.close()
    }
  })
})
