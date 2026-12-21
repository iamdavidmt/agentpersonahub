import { describe, it, expect } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../../src/mcp/server.js'
import { createApp } from '../../src/app.js'
import { createSeededRegistry } from '../../src/store/registry.js'
import { parseManifestYaml } from '@agenthub/shared'

type ToolResult = {
  content: Array<{ type: string; text?: string }>
  isError?: boolean
  structuredContent?: Record<string, unknown>
}
function resultJson(result: ToolResult): unknown {
  const data = result.structuredContent ?? (result.content[0]?.text ? JSON.parse(result.content[0].text) : undefined)
  return Array.isArray((data as { items?: unknown })?.items) ? (data as { items: unknown }).items : data
}


async function setup() {
  const registry = await createSeededRegistry()
  const rob = await registry.createPersona('localdev', {
    name: 'Rob', description: 'Advisor v2 draft',
    persona: { name: 'Rob', audience: { primary: 'PMs' } },
    skills: [
      { username: 'alice', slug: 'web-research' },
      { username: 'alice', slug: 'code-review' },
    ],
  })
  // Draft moves ahead: skills list changes.
  await registry.updatePersona(rob.id, 'localdev', {
    description: 'Advisor v2 draft',
    skills: [
      { username: 'alice', slug: 'code-review' },
      { slug: 'summarize' },
    ],
  })
  return { registry, rob }
}

describe('export parity across REST + MCP (185)', () => {
  it('every default export path agrees on skills and identity fields', async () => {
    const { registry, rob } = await setup()
    const app = createApp({ registry })

    // REST bundle
    const restRes = await app.request(`/personas/${rob.id}/persona/export`)
    const restBundle = await restRes.json() as {
      manifest: {
        slug?: string; name: string; state?: string; revision?: number; latestVersion?: string
        skills?: Array<{ slug: string }>
      }
      files: Record<string, string>
    }
    const restYaml = parseManifestYaml(restBundle.files['manifest.yaml']!)

    // MCP tools + resource over in-memory transport
    const server = createMcpServer(registry, 'localdev')
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'parity-test', version: '0.0.1' })
    await server.connect(st)
    await client.connect(ct)
    try {
      const viaGetAgentPersona = resultJson(await client.callTool({
        name: 'get_persona_bundle', arguments: { id: rob.id },
      }) as ToolResult) as typeof restBundle
      const viaBundle = resultJson(await client.callTool({
        name: 'get_persona_bundle', arguments: { id: 'rob' },
      }) as ToolResult) as { manifest: typeof restBundle.manifest }
      const resource = await client.readResource({ uri: 'personas://rob/manifest' })
      const resourceYaml = parseManifestYaml((resource.contents[0] as { text: string }).text)

      const skillSets = [
        restBundle.manifest.skills,
        viaGetAgentPersona.manifest.skills,
        viaBundle.manifest.skills,
      ]
      for (const skills of skillSets) {
        expect(skills?.map((r) => r.slug)).toEqual(['code-review', 'summarize'])
      }
      // manifest.yaml (REST + resource) agrees with manifest.json skills
      expect(restYaml.metadata.skills?.map((r) => r.slug)).toEqual(['code-review', 'summarize'])
      expect(resourceYaml.metadata.skills?.map((r) => r.slug)).toEqual(['code-review', 'summarize'])
      expect(restYaml.metadata.required_skills).toBeUndefined()
      expect(viaGetAgentPersona.manifest.name).toBe(restBundle.manifest.name)
      expect(viaGetAgentPersona.manifest.slug).toBe(restBundle.manifest.slug)
    } finally {
      await client.close()
    }
  })
})

describe('export revision labelling', () => {
  it('labels exports with the current revision only (no published versions exist)', async () => {
    const { registry, rob } = await setup()
    const app = createApp({ registry })
    const res = await app.request(`/personas/${rob.id}/persona/export?format=markdown`)
    const md = await res.text()
    expect(md).toContain('revision: 2')
    expect(md).toContain('Advisor v2 draft')
    expect(md).not.toContain('state:')
    expect(md).not.toMatch(/^version:/m)
    expect(md).not.toContain('latest_version:')

    const yamlRes = await app.request(`/personas/${rob.id}/persona/export?format=manifest-yaml`)
    const yaml = parseManifestYaml(await yamlRes.text())
    expect(yaml.revision).toBe(2)
    expect(yaml).not.toHaveProperty('state')
    expect(yaml).not.toHaveProperty('version')
    expect(yaml).not.toHaveProperty('latest_version')

    // A stale ?version= param is ignored: the current revision still exports.
    const pinned = await (await app.request(`/personas/${rob.id}/persona/export?format=markdown&version=1.0.0`)).text()
    expect(pinned).toContain('revision: 2')
    expect(pinned).toContain('Advisor v2 draft')
  })
})
