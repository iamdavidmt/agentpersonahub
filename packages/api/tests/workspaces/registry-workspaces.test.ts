import { describe, it, expect, beforeEach } from 'vitest'
import { InMemoryRegistry, RegistryError } from '../../src/store/registry.js'

describe('Workspaces — registry foundation', () => {
  let registry: InMemoryRegistry
  beforeEach(() => {
    registry = new InMemoryRegistry()
  })

  it('creates, reads, lists and updates a workspace, audit-logged', async () => {
    const ws = await registry.createWorkspace('alice', {
      name: 'Acme Marketing',
      description: 'Marketing for Acme',
      instructions: 'Use British English.',
      icon: 'AM',
    })
    expect(ws.id).toBeTruthy()
    expect(ws.username).toBe('alice')
    expect((await registry.getWorkspaceById(ws.id))?.name).toBe('Acme Marketing')
    expect((await registry.listWorkspaces()).map((w) => w.id)).toEqual([ws.id])

    const updated = await registry.updateWorkspace(ws.id, 'bob', { description: 'New desc' })
    expect(updated?.description).toBe('New desc')
    expect(updated?.instructions).toBe('Use British English.')

    const entries = await registry.listAuditEntries()
    expect(entries.map((e) => e.action)).toEqual(['workspace.update', 'workspace.create'])
    expect(entries[0]).toMatchObject({ entityType: 'workspace', entityId: ws.id })
  })

  it('treats existing-created assets as global by default', async () => {
    const agent = await registry.createAgent('alice', { name: 'Researcher', description: 'x' })
    expect(agent.scope).toBe('global')
    expect(agent.workspaceId).toBeUndefined()
    const skill = await registry.createSkill('alice', { name: 'SEO', description: 'x' })
    expect(skill.scope).toBe('global')
    expect(skill.workspaceId).toBeUndefined()
  })

  it('creates workspace-scoped assets when a workspace context is active', async () => {
    const ws = await registry.createWorkspace('alice', { name: 'Acme' })
    const agent = await registry.createAgent(
      'alice',
      { name: 'Acme Writer', description: 'x' },
      { workspaceId: ws.id },
    )
    expect(agent.scope).toBe('workspace')
    expect(agent.workspaceId).toBe(ws.id)

    const skill = await registry.createSkill(
      'alice',
      { name: 'Acme SEO', description: 'x', scope: 'workspace', workspaceId: ws.id },
    )
    expect(skill.scope).toBe('workspace')
    expect(skill.workspaceId).toBe(ws.id)
  })

  it('rejects invalid scope combinations and unknown workspaces', async () => {
    await expect(
      registry.createAgent('alice', { name: 'Bad', description: 'x', scope: 'workspace' }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'INVALID_WORKSPACE' }))
    await expect(
      registry.createAgent('alice', {
        name: 'Bad2', description: 'x', scope: 'global', workspaceId: 'no-such',
      }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'INVALID_SCOPE' }))
    await expect(
      registry.createSkill('alice', {
        name: 'Bad3', description: 'x', scope: 'workspace', workspaceId: 'no-such',
      }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'WORKSPACE_NOT_FOUND' }))
    await expect(
      registry.createAgent('alice', { name: 'Bad4', description: 'x' }, { workspaceId: 'gone' }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'WORKSPACE_NOT_FOUND' }))
  })

  it('isolates workspace assets: invisible outside their workspace, visible inside', async () => {
    const acme = await registry.createWorkspace('alice', { name: 'Acme' })
    const smith = await registry.createWorkspace('alice', { name: 'Smith' })
    const globalAgent = await registry.createAgent('alice', { name: 'Global Helper', description: 'g' })
    const acmeAgent = await registry.createAgent(
      'alice', { name: 'Acme Helper', description: 'a' }, { workspaceId: acme.id },
    )
    const smithAgent = await registry.createAgent(
      'alice', { name: 'Smith Helper', description: 's' }, { workspaceId: smith.id },
    )
    const acmeSkill = await registry.createSkill(
      'alice', { name: 'Acme Skill', description: 'a' }, { workspaceId: acme.id },
    )

    // Global context: global only
    expect((await registry.listAgents({})).map((a) => a.id)).toEqual([globalAgent.id])
    expect((await registry.listSkills({})).map((s) => s.id)).toEqual([])
    expect(await registry.getAgentById(acmeAgent.id)).toBeUndefined()
    expect(await registry.getSkillById(acmeSkill.id)).toBeUndefined()
    expect(await registry.getAgentBySlug('alice', acmeAgent.slug)).toBeUndefined()

    // Acme context: global + Acme, never Smith
    const inAcme = await registry.listAgents({}, { workspaceId: acme.id })
    expect(inAcme.map((a) => a.id).sort()).toEqual([globalAgent.id, acmeAgent.id].sort())
    expect((await registry.listSkills({}, { workspaceId: acme.id })).map((s) => s.id)).toEqual([acmeSkill.id])
    expect((await registry.getAgentById(acmeAgent.id, { workspaceId: acme.id }))?.id).toBe(acmeAgent.id)
    expect(await registry.getAgentById(smithAgent.id, { workspaceId: acme.id })).toBeUndefined()
    expect(await registry.getAgentBySlug('alice', acmeAgent.slug, { workspaceId: acme.id })).toBeDefined()
    expect(await registry.getAgentBySlug('alice', smithAgent.slug, { workspaceId: acme.id })).toBeUndefined()

    // Explicit filters
    expect((await registry.listAgents({ scopeKind: 'global' }, { workspaceId: acme.id })).map((a) => a.id))
      .toEqual([globalAgent.id])
    expect((await registry.listAgents({ scopeKind: 'workspace' }, { workspaceId: acme.id })).map((a) => a.id))
      .toEqual([acmeAgent.id])
    await expect(registry.listAgents({ workspaceId: smith.id }, { workspaceId: acme.id }))
      .rejects.toMatchObject({ code: 'INVALID_SCOPE' })
  })

  it('does not let a context update or delete another workspace asset', async () => {
    const acme = await registry.createWorkspace('alice', { name: 'Acme' })
    const smith = await registry.createWorkspace('alice', { name: 'Smith' })
    const smithAgent = await registry.createAgent(
      'alice', { name: 'Smith Helper', description: 's' }, { workspaceId: smith.id },
    )
    expect(await registry.updateAgent(smithAgent.id, 'mallory', { description: 'pwned' }, { workspaceId: acme.id }))
      .toBeNull()
    expect(await registry.deleteAgent(smithAgent.id, 'mallory', { workspaceId: acme.id })).toBe(false)
    expect((await registry.getAgentById(smithAgent.id, { workspaceId: smith.id }))?.description).toBe('s')
  })

  it('refuses to move an asset between scopes via update', async () => {
    const ws = await registry.createWorkspace('alice', { name: 'Acme' })
    const agent = await registry.createAgent('alice', { name: 'Helper', description: 'x' })
    await expect(
      registry.updateAgent(agent.id, 'alice', { scope: 'workspace', workspaceId: ws.id } as never),
    ).rejects.toThrowError(expect.objectContaining({ code: 'INVALID_SCOPE' }))
    expect((await registry.getAgentById(agent.id))?.scope).toBe('global')
  })
})

describe('Workspaces — cloning', () => {
  let registry: InMemoryRegistry
  beforeEach(() => {
    registry = new InMemoryRegistry()
  })

  it('clones a global persona into a workspace as an independent copy with provenance', async () => {
    const ws = await registry.createWorkspace('alice', { name: 'Acme Marketing' })
    const globalAgent = await registry.createAgent('alice', {
      name: 'SEO Researcher',
      description: 'Researches SEO',
      persona: { name: 'Sue', bio: 'SEO expert' },
      tags: ['seo'],
    })
    await registry.updateAgent(globalAgent.id, 'alice', { description: 'Researches SEO deeply' })

    const clone = await registry.cloneAgent(
      globalAgent.id, 'bob', { workspaceId: ws.id },
    )
    expect(clone).toBeDefined()
    expect(clone!.id).not.toBe(globalAgent.id)
    expect(clone!.scope).toBe('workspace')
    expect(clone!.workspaceId).toBe(ws.id)
    expect(clone!.username).toBe('bob')
    expect(clone!.description).toBe('Researches SEO deeply')
    expect(clone!.persona?.name).toBe('Sue')
    expect(clone!.tags).toEqual(['seo'])
    expect(clone!.revision).toBe(1)
    expect(clone!.sourceAssetId).toBe(globalAgent.id)
    expect(clone!.sourceVersion).toBe(2)
    expect(clone!.clonedAt).toBeTruthy()
    expect((await registry.listAgentRevisions(clone!.id)).map((r) => r.revision)).toEqual([1])

    // Editing the clone does not modify the original, and vice versa.
    await registry.updateAgent(clone!.id, 'bob', { description: 'Acme-tuned' }, { workspaceId: ws.id })
    expect((await registry.getAgentById(clone!.id, { workspaceId: ws.id }))?.description).toBe('Acme-tuned')
    expect((await registry.getAgentById(globalAgent.id))?.description).toBe('Researches SEO deeply')
    await registry.updateAgent(globalAgent.id, 'alice', { description: 'Global v3' })
    expect((await registry.getAgentById(clone!.id, { workspaceId: ws.id }))?.description).toBe('Acme-tuned')
  })

  it('clones a global skill into a workspace and duplicates within the workspace', async () => {
    const ws = await registry.createWorkspace('alice', { name: 'Acme' })
    const globalSkill = await registry.createSkill('alice', {
      name: 'SEO Research', description: 'x', instructions: 'Search',
    })
    const clone = await registry.cloneSkill(globalSkill.id, 'alice', { workspaceId: ws.id })
    expect(clone!.scope).toBe('workspace')
    expect(clone!.workspaceId).toBe(ws.id)
    expect(clone!.sourceAssetId).toBe(globalSkill.id)
    expect(clone!.sourceVersion).toBe(1)
    await registry.updateSkill(clone!.id, 'alice', { instructions: 'Acme-only search' }, { workspaceId: ws.id })
    expect((await registry.getSkillById(globalSkill.id))?.instructions).toBe('Search')

    // Duplicate within the same workspace (no destination needed).
    const dupe = await registry.cloneSkill(clone!.id, 'alice', {}, { workspaceId: ws.id })
    expect(dupe!.workspaceId).toBe(ws.id)
    expect(dupe!.sourceAssetId).toBe(clone!.id)
    // Cross-workspace duplication is refused (hidden behind the context check
    // when operating in another workspace, explicit without one).
    const other = await registry.createWorkspace('alice', { name: 'Other' })
    await expect(
      registry.cloneSkill(clone!.id, 'alice', { workspaceId: other.id }, { workspaceId: ws.id }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'INVALID_SCOPE' }))
    // Without the workspace context the source itself is inaccessible.
    expect(await registry.cloneSkill(clone!.id, 'alice', { workspaceId: ws.id })).toBeNull()
  })

  it('requires a valid destination workspace for cloning a global asset', async () => {
    const globalSkill = await registry.createSkill('alice', { name: 'SEO', description: 'x' })
    await expect(registry.cloneSkill(globalSkill.id, 'alice', {})).rejects.toThrowError(
      expect.objectContaining({ code: 'INVALID_WORKSPACE' }),
    )
    await expect(
      registry.cloneSkill(globalSkill.id, 'alice', { workspaceId: 'no-such' }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'WORKSPACE_NOT_FOUND' }))
    expect(await registry.cloneSkill('no-such-id', 'alice', { workspaceId: 'x' })).toBeNull()
  })

  it('clones under a chosen name', async () => {
    const ws = await registry.createWorkspace('alice', { name: 'Acme' })
    const globalSkill = await registry.createSkill('alice', { name: 'SEO Research', description: 'x' })
    const clone = await registry.cloneSkill(globalSkill.id, 'alice', {
      workspaceId: ws.id, name: 'Acme SEO Research',
    })
    expect(clone!.name).toBe('Acme SEO Research')
    expect(clone!.slug).toBe('acme-seo-research')
  })
})

describe('Workspaces — knowledge and context', () => {
  let registry: InMemoryRegistry
  beforeEach(() => {
    registry = new InMemoryRegistry()
  })

  it('stores knowledge per workspace and only serves it in that workspace context', async () => {
    const acme = await registry.createWorkspace('alice', {
      name: 'Acme', instructions: 'Use British English.',
    })
    const smith = await registry.createWorkspace('alice', { name: 'Smith' })
    const doc = await registry.createKnowledgeDocument(
      'alice', acme.id, { title: 'Brand guidelines', content: '# Brand\nVoice: friendly.' },
    )
    expect(doc.workspaceId).toBe(acme.id)
    expect(doc.title).toBe('Brand guidelines')

    expect((await registry.listKnowledgeDocuments(acme.id, { workspaceId: acme.id })).map((d) => d.id))
      .toEqual([doc.id])
    expect(await registry.listKnowledgeDocuments(acme.id, { workspaceId: smith.id })).toEqual([])
    expect(await registry.listKnowledgeDocuments(acme.id)).toEqual([])
    expect(await registry.getKnowledgeDocumentById(doc.id)).toBeUndefined()
    expect((await registry.getKnowledgeDocumentById(doc.id, { workspaceId: acme.id }))?.title)
      .toBe('Brand guidelines')
    expect(await registry.getKnowledgeDocumentById(doc.id, { workspaceId: smith.id })).toBeUndefined()

    const updated = await registry.updateKnowledgeDocument(
      doc.id, 'alice', { content: '# Brand\nVoice: expert.' }, { workspaceId: acme.id },
    )
    expect(updated?.content).toContain('expert')
    expect(await registry.deleteKnowledgeDocument(doc.id, 'alice', { workspaceId: smith.id })).toBe(false)
    expect(await registry.deleteKnowledgeDocument(doc.id, 'alice', { workspaceId: acme.id })).toBe(true)
  })

  it('delivers workspace context only to its own workspace', async () => {
    const acme = await registry.createWorkspace('alice', {
      name: 'Acme', instructions: 'Always use the Acme brand voice.',
    })
    await registry.createKnowledgeDocument('alice', acme.id, { title: 'Pricing', content: '£10' })

    const ctx = await registry.getWorkspaceContext(acme.id, { workspaceId: acme.id })
    expect(ctx?.workspace.id).toBe(acme.id)
    expect(ctx?.instructions).toBe('Always use the Acme brand voice.')
    expect(ctx?.knowledgeDocuments.map((d) => d.title)).toEqual(['Pricing'])

    expect(await registry.getWorkspaceContext(acme.id)).toBeUndefined()
    await expect(registry.getWorkspaceContext(acme.id, { workspaceId: 'other' }))
      .rejects.toMatchObject({ code: 'WORKSPACE_NOT_FOUND' })
  })
})

describe('Workspaces — safe deletion', () => {
  it('refuses deletion without confirmation, and refuses non-empty deletion without cascade', async () => {
    const registry = new InMemoryRegistry()
    const ws = await registry.createWorkspace('alice', { name: 'Acme' })
    await registry.createAgent('alice', { name: 'Acme Helper', description: 'x' }, { workspaceId: ws.id })

    await expect(registry.deleteWorkspace(ws.id, 'alice', {})).rejects.toThrowError(
      expect.objectContaining({ code: 'CONFIRMATION_REQUIRED' }),
    )
    await expect(registry.deleteWorkspace(ws.id, 'alice', { confirm: true })).rejects.toThrowError(
      expect.objectContaining({ code: 'WORKSPACE_NOT_EMPTY' }),
    )
    // Nothing was deleted and nothing became global.
    expect((await registry.getWorkspaceById(ws.id))?.name).toBe('Acme')
    expect((await registry.listAgents({}, { workspaceId: ws.id })).map((a) => a.name)).toEqual(['Acme Helper'])

    const result = await registry.deleteWorkspace(ws.id, 'alice', { confirm: true, cascade: true })
    expect(result).not.toBeNull()
    expect(await registry.getWorkspaceById(ws.id)).toBeUndefined()
    await expect(registry.listAgents({}, { workspaceId: ws.id }))
      .rejects.toMatchObject({ code: 'WORKSPACE_NOT_FOUND' })
    expect(await registry.listAgents({})).toEqual([])
  })

  it('deletes an empty workspace with confirmation alone, and leaves globals untouched', async () => {
    const registry = new InMemoryRegistry()
    const keep = await registry.createAgent('alice', { name: 'Global', description: 'x' })
    const ws = await registry.createWorkspace('alice', { name: 'Empty' })
    const doomedSkill = await registry.createSkill('alice', { name: 'Doomed', description: 'x' }, { workspaceId: ws.id })
    await registry.createKnowledgeDocument('alice', ws.id, { title: 'Doc', content: 'x' })
    const result = await registry.deleteWorkspace(ws.id, 'alice', { confirm: true, cascade: true })
    expect(result!.skills).toBe(1)
    expect(result!.knowledgeDocuments).toBe(1)
    await expect(registry.getSkillById(doomedSkill.id, { workspaceId: ws.id }))
      .rejects.toMatchObject({ code: 'WORKSPACE_NOT_FOUND' })
    expect((await registry.getAgentById(keep.id))?.name).toBe('Global')
    expect(await registry.deleteWorkspace('no-such', 'alice', { confirm: true, cascade: true })).toBeNull()
  })

  it('throws RegistryError instances (not plain strings) for workspace errors', async () => {
    const registry = new InMemoryRegistry()
    await expect(registry.createSkill('alice', {
      name: 'X', description: 'x', scope: 'workspace', workspaceId: 'nope',
    })).rejects.toBeInstanceOf(RegistryError)
  })
})
