import { describe, it, expect } from 'vitest'
import { createApp } from '../../src/app.js'
import { createSeededRegistry } from '../../src/store/registry.js'

async function makeRob() {
  const registry = await createSeededRegistry()
  const app = createApp({ registry })
  const created = await registry.createPersona('localdev', {
    name: 'Rob',
    description: 'Advisor',
    persona: { name: 'Rob', audience: { primary: 'PMs v1' } },
  })
  await registry.updatePersona(created.id, 'localdev', {
    persona: { name: 'Rob', audience: { primary: 'Founders v2' } },
  })
  return { registry, app, created }
}

describe('REST persona export formats', () => {
  it('exports a ZIP bundle', async () => {
    const { app, created } = await makeRob()
    const res = await app.request(`/personas/${created.id}/persona/export?format=zip`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/zip')
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(Buffer.from(bytes.slice(0, 4)).toString('latin1')).toBe('PK\x03\x04')
  })

  it('exports platform bundles and manifest.yaml', async () => {
    const { app, created } = await makeRob()
    const oc = await app.request(`/personas/${created.id}/persona/export?format=opencode`)
    const ocBody = await oc.json() as { files: Record<string, string> }
    expect(Object.keys(ocBody.files)).toContain('adapters/opencode/rob.md')

    const kilo = await app.request(`/personas/${created.id}/persona/export?format=kilo`)
    const kiloBody = await kilo.json() as { files: Record<string, string> }
    expect(Object.keys(kiloBody.files)).toContain('adapters/kilo/rob.md')

    const yamlRes = await app.request(`/personas/${created.id}/persona/export?format=manifest-yaml`)
    expect(yamlRes.status).toBe(200)
    expect(await yamlRes.text()).toContain('schema_version: "1.0"')
  })

  it('exports the current revision (pinned versions were removed)', async () => {
    const { app, created } = await makeRob()
    const current = await app.request(`/personas/${created.id}/persona/export?format=markdown`)
    const currentText = await current.text()
    expect(currentText).toContain('Founders v2')
    expect(currentText).not.toMatch(/^version:/m)

    // A stale ?version= param is ignored rather than 404ing.
    const withParam = await app.request(`/personas/${created.id}/persona/export?format=markdown&version=9.9.9`)
    expect(withParam.status).toBe(200)
    expect(await withParam.text()).toContain('Founders v2')
  })
})
