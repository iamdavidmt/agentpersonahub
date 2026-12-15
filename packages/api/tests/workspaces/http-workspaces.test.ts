import { describe, it, expect, beforeEach } from 'vitest'
import { createApp } from '../../src/app.js'
import { InMemoryRegistry } from '../../src/store/registry.js'

describe('Workspaces — REST API', () => {
  let registry: InMemoryRegistry
  let app: ReturnType<typeof createApp>

  beforeEach(() => {
    registry = new InMemoryRegistry()
    app = createApp({ registry })
  })

  async function req(path: string, init: RequestInit = {}) {
    const res = await app.request(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Username': 'alice',
        ...(init.headers ?? {}),
      },
    })
    return { res, body: await res.json().catch(() => ({})) }
  }

  async function makeWorkspace(name: string) {
    const { res, body } = await req('/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name, description: `${name} desc`, instructions: `${name} rules` }),
    })
    expect(res.status).toBe(201)
    return body
  }

  it('creates and lists workspaces', async () => {
    const ws = await makeWorkspace('Acme Marketing')
    const { res, body } = await req('/workspaces')
    expect(res.status).toBe(200)
    expect(body.map((w: { id: string }) => w.id)).toContain(ws.id)
    const one = await req(`/workspaces/${ws.id}`)
    expect(one.body.name).toBe('Acme Marketing')
    // Instructions are context: hidden outside the workspace, shown inside it.
    expect(one.body.instructions).toBeUndefined()
    const inside = await req(`/workspaces/${ws.id}`, { headers: { 'X-Workspace-Id': ws.id } })
    expect(inside.body.instructions).toBe('Acme Marketing rules')
  })

  it('scopes asset creation and listing by the X-Workspace-Id header', async () => {
    const acme = await makeWorkspace('Acme Marketing')
    const smith = await makeWorkspace('Smith Consulting')
    const acmeH = { 'X-Workspace-Id': acme.id }
    const smithH = { 'X-Workspace-Id': smith.id }

    // Inside Acme: default destination is the workspace.
    const inAcme = await req('/agents', {
      method: 'POST', headers: acmeH,
      body: JSON.stringify({ name: 'Acme Writer', description: 'Acme only' }),
    })
    expect(inAcme.res.status).toBe(201)
    expect(inAcme.body.scope).toBe('workspace')
    expect(inAcme.body.workspaceId).toBe(acme.id)

    // Outside any workspace: global.
    const global = await req('/agents', {
      method: 'POST', body: JSON.stringify({ name: 'Global Writer', description: 'everywhere' }),
    })
    expect(global.body.scope).toBe('global')

    // Explicit destination selector wins over the header default.
    const deliberate = await req('/agents', {
      method: 'POST', headers: acmeH,
      body: JSON.stringify({ name: 'Deliberate Global', description: 'x', scope: 'global' }),
    })
    expect(deliberate.body.scope).toBe('global')

    // Listing: global context sees global only; Acme sees global + Acme; Smith sees global only.
    const listGlobal = await req('/agents')
    expect(listGlobal.body.map((a: { name: string }) => a.name).sort())
      .toEqual(['Deliberate Global', 'Global Writer'])
    const listAcme = await req('/agents', { headers: acmeH })
    expect(listAcme.body.map((a: { name: string }) => a.name))
      .toEqual(expect.arrayContaining(['Acme Writer', 'Global Writer']))
    expect(listAcme.body.map((a: { name: string }) => a.name)).not.toContain('Smith')
    const listSmith = await req('/agents', { headers: smithH })
    expect(listSmith.body.map((a: { name: string }) => a.name)).not.toContain('Acme Writer')

    // scopeKind filters
    const onlyGlobal = await req('/agents?scopeKind=global', { headers: acmeH })
    expect(onlyGlobal.body.map((a: { name: string }) => a.name).sort())
      .toEqual(['Deliberate Global', 'Global Writer'])
    const onlyWs = await req('/agents?scopeKind=workspace', { headers: acmeH })
    expect(onlyWs.body.map((a: { name: string }) => a.name)).toEqual(['Acme Writer'])

    // Direct fetch by username/slug hides other-workspace assets.
    const missing = await req(`/agents/alice/acme-writer`)
    expect(missing.res.status).toBe(404)
    const found = await req(`/agents/alice/acme-writer`, { headers: acmeH })
    expect(found.res.status).toBe(200)
    expect(found.body.name).toBe('Acme Writer')
    const wrongWs = await req(`/agents/alice/acme-writer`, { headers: smithH })
    expect(wrongWs.res.status).toBe(404)
  })

  it('validates the active workspace header server-side', async () => {
    const bad = await req('/agents', {
      method: 'POST', headers: { 'X-Workspace-Id': 'no-such-workspace' },
      body: JSON.stringify({ name: 'X', description: 'x' }),
    })
    expect(bad.res.status).toBe(404)
    expect(bad.body.code).toBe('WORKSPACE_NOT_FOUND')
  })

  it('fails explicit workspace filters without a matching context', async () => {
    const acme = await makeWorkspace('Acme Marketing')
    const smith = await makeWorkspace('Smith Consulting')

    const exact = await req(`/agents?workspaceId=${acme.id}`)
    expect(exact.res.status).toBe(400)
    expect(exact.body.code).toBe('INVALID_WORKSPACE')

    const workspaceKind = await req('/agents?scopeKind=workspace')
    expect(workspaceKind.res.status).toBe(400)
    expect(workspaceKind.body.code).toBe('INVALID_WORKSPACE')

    const mismatch = await req(`/agents?workspaceId=${acme.id}`, {
      headers: { 'X-Workspace-Id': smith.id },
    })
    expect(mismatch.res.status).toBe(400)
    expect(mismatch.body.code).toBe('INVALID_SCOPE')
  })

  it('clones global personas and skills into a workspace over REST', async () => {
    const acme = await makeWorkspace('Acme Marketing')
    const agent = await req('/agents', {
      method: 'POST', body: JSON.stringify({ name: 'SEO Researcher', description: 'global' }),
    })
    expect(agent.res.status).toBe(201)
    const clone = await req(`/agents/${agent.body.id}/clone`, {
      method: 'POST', body: JSON.stringify({ workspaceId: acme.id, name: 'Acme SEO Researcher' }),
    })
    expect(clone.res.status).toBe(201)
    expect(clone.body.scope).toBe('workspace')
    expect(clone.body.workspaceId).toBe(acme.id)
    expect(clone.body.name).toBe('Acme SEO Researcher')
    expect(clone.body.sourceAssetId).toBe(agent.body.id)
    expect(clone.body.sourceVersion).toBe(1)
    expect(clone.body.id).not.toBe(agent.body.id)

    // Editing the clone leaves the global original untouched.
    const edited = await req(`/agents/${clone.body.id}`, {
      method: 'PUT', headers: { 'X-Workspace-Id': acme.id },
      body: JSON.stringify({ description: 'Acme tuned' }),
    })
    expect(edited.res.status).toBe(200)
    const original = await req(`/agents/${agent.body.id}/revisions`, { headers: { 'X-Workspace-Id': acme.id } })
    expect(original.body).toHaveLength(1)

    const skill = await req('/skills', {
      method: 'POST', body: JSON.stringify({ name: 'SEO Research', description: 'g', instructions: 'Search' }),
    })
    const skillClone = await req(`/skills/${skill.body.id}/clone`, {
      method: 'POST', body: JSON.stringify({ workspaceId: acme.id }),
    })
    expect(skillClone.res.status).toBe(201)
    expect(skillClone.body.workspaceId).toBe(acme.id)

    // Clone destination must exist.
    const badClone = await req(`/skills/${skill.body.id}/clone`, {
      method: 'POST', body: JSON.stringify({ workspaceId: 'no-such' }),
    })
    expect(badClone.res.status).toBe(404)
  })

  it('serves workspace context and knowledge only in that workspace', async () => {
    const acme = await makeWorkspace('Acme')
    const smith = await makeWorkspace('Smith')
    const acmeH = { 'X-Workspace-Id': acme.id }

    const doc = await req(`/workspaces/${acme.id}/knowledge`, {
      method: 'POST', headers: acmeH,
      body: JSON.stringify({ title: 'Brand guidelines', content: '# Brand\nFriendly voice.' }),
    })
    expect(doc.res.status).toBe(201)
    expect(doc.body.workspaceId).toBe(acme.id)

    const ctxGood = await req(`/workspaces/${acme.id}/context`, { headers: acmeH })
    expect(ctxGood.res.status).toBe(200)
    expect(ctxGood.body.instructions).toBe('Acme rules')
    expect(ctxGood.body.knowledgeDocuments.map((d: { title: string }) => d.title)).toEqual(['Brand guidelines'])

    const ctxGlobal = await req(`/workspaces/${acme.id}/context`)
    expect(ctxGlobal.res.status).toBe(404)
    const ctxOther = await req(`/workspaces/${acme.id}/context`, { headers: { 'X-Workspace-Id': smith.id } })
    expect(ctxOther.res.status).toBe(404)
    const listOther = await req(`/workspaces/${acme.id}/knowledge`, { headers: { 'X-Workspace-Id': smith.id } })
    expect(listOther.res.status).toBe(404)
  })

  it('deletes a workspace only with confirmation and cascade while non-empty', async () => {
    const acme = await makeWorkspace('Acme')
    await req('/agents', {
      method: 'POST', headers: { 'X-Workspace-Id': acme.id },
      body: JSON.stringify({ name: 'Acme Writer', description: 'x' }),
    })

    const noConfirm = await req(`/workspaces/${acme.id}`, { method: 'DELETE' })
    expect(noConfirm.res.status).toBe(409)
    expect(noConfirm.body.code).toBe('CONFIRMATION_REQUIRED')

    const noCascade = await req(`/workspaces/${acme.id}?confirm=true`, { method: 'DELETE' })
    expect(noCascade.res.status).toBe(409)
    expect(noCascade.body.code).toBe('WORKSPACE_NOT_EMPTY')

    const stillThere = await req(`/workspaces/${acme.id}`)
    expect(stillThere.res.status).toBe(200)

    const gone = await req(`/workspaces/${acme.id}?confirm=true&cascade=true`, { method: 'DELETE' })
    expect(gone.res.status).toBe(200)
    const after = await req(`/workspaces/${acme.id}`)
    expect(after.res.status).toBe(404)
    // The scoped asset is gone, not promoted to global.
    const agents = await req('/agents')
    expect(agents.body).toEqual([])
  })

  it('updates a workspace over REST and audit-logs it', async () => {
    const ws = await makeWorkspace('Acme')
    const updated = await req(`/workspaces/${ws.id}`, {
      method: 'PUT', body: JSON.stringify({ instructions: 'New rules' }),
    })
    expect(updated.res.status).toBe(200)
    expect(updated.body.instructions).toBe('New rules')
    const audit = await registry.listAuditEntries({ entityType: 'workspace' as never })
    expect(audit.map((e) => e.action)).toEqual(['workspace.update', 'workspace.create'])
  })
})
