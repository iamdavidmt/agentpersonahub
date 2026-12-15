import { describe, it, expect, beforeEach } from 'vitest'
import { DynamoRegistry } from '../../src/store/dynamo.js'
import { resolveStorageKind, createDefaultRegistry } from '../../src/store/factory.js'
import { seedRegistry } from '../../src/store/registry.js'
import { rawClient } from '../../src/db/client.js'
import { DeleteTableCommand } from '@aws-sdk/client-dynamodb'

type Item = Record<string, unknown>

function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Item)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, clean(v)]),
    )
  }
  return value
}

function conditionalError(): Error {
  const err = new Error('ConditionalCheckFailedException')
  err.name = 'ConditionalCheckFailedException'
  return err
}

/** Minimal in-memory stand-in for DynamoDBDocumentClient over the commands DynamoRegistry sends. */
class FakeDynamoDocumentClient {
  items = new Map<string, Item>()

  private keyOf(pk: unknown, sk: unknown): string {
    return `${String(pk)}\u0000${String(sk)}`
  }

  async send(command: { input?: Record<string, unknown>; constructor: { name: string } }): Promise<unknown> {
    const input = (command.input ?? {}) as Record<string, unknown>
    const name = command.constructor.name

    if (name.includes('Get')) {
      const key = input['Key'] as Item
      const item = this.items.get(this.keyOf(key['pk'], key['sk']))
      return { Item: item ? structuredClone(item) : undefined }
    }

    if (name.includes('Put')) {
      const item = clean(input['Item']) as Item
      const condition = String(input['ConditionExpression'] ?? '')
      if (condition.includes('attribute_not_exists') && this.items.has(this.keyOf(item['pk'], item['sk']))) {
        throw conditionalError()
      }
      this.items.set(this.keyOf(item['pk'], item['sk']), structuredClone(item))
      return {}
    }

    if (name.includes('Delete')) {
      const key = input['Key'] as Item
      this.items.delete(this.keyOf(key['pk'], key['sk']))
      return {}
    }

    if (name.includes('Query')) {
      const values = (input['ExpressionAttributeValues'] ?? {}) as Item
      const all = [...this.items.values()]
      let filtered: Item[]
      if (input['IndexName'] === 'GSI1') {
        filtered = all.filter(
          (i) =>
            i['gsi1pk'] === values[':gsi1pk'] &&
            (values[':gsi1sk'] === undefined || i['gsi1sk'] === values[':gsi1sk']),
        )
      } else if (input['IndexName'] === 'GSI3') {
        filtered = all.filter(
          (i) =>
            i['gsi3pk'] === values[':gsi3pk'] &&
            (values[':gsi3sk'] === undefined || i['gsi3sk'] === values[':gsi3sk']),
        )
      } else if (input['IndexName'] === 'GSI2') {
        filtered = all.filter(
          (i) =>
            i['gsi2pk'] === values[':gsi2pk'] &&
            (values[':gsi2sk'] === undefined || i['gsi2sk'] === values[':gsi2sk']),
        )
      } else {
        filtered = all.filter((i) => {
          if (i['pk'] !== values[':pk']) return false
          if (values[':skPrefix'] !== undefined) {
            return String(i['sk']).startsWith(String(values[':skPrefix']))
          }
          return true
        })
      }
      filtered.sort((a, b) => String(a['sk']).localeCompare(String(b['sk'])))
      return { Items: filtered.map((i) => structuredClone(i)) }
    }

    if (name.includes('Scan')) {
      const values = (input['ExpressionAttributeValues'] ?? {}) as Item
      const all = [...this.items.values()]
      const filtered =
        values[':entityType'] !== undefined
          ? all.filter((i) => i['entityType'] === values[':entityType'])
          : all
      return { Items: filtered.map((i) => structuredClone(i)) }
    }

    throw new Error(`FakeDynamoDocumentClient: unsupported command ${name}`)
  }
}

class FakeRawDynamoClient {
  exists = false
  createdWith: Record<string, unknown> | undefined

  async send(command: { input?: Record<string, unknown>; constructor: { name: string } }): Promise<unknown> {
    const name = command.constructor.name
    if (name.includes('Describe')) {
      if (!this.exists) {
        const err = new Error('ResourceNotFoundException')
        err.name = 'ResourceNotFoundException'
        throw err
      }
      return { Table: { TableStatus: 'ACTIVE' } }
    }
    if (name.includes('Create')) {
      this.exists = true
      this.createdWith = command.input
      return {}
    }
    throw new Error(`FakeRawDynamoClient: unsupported command ${name}`)
  }
}

function makeRegistry(): { fake: FakeDynamoDocumentClient; registry: DynamoRegistry } {
  const fake = new FakeDynamoDocumentClient()
  return {
    fake,
    registry: new DynamoRegistry({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      documentClient: fake as any,
      tableName: 'agenthub-test',
    }),
  }
}

describe('DynamoRegistry — agents and skills', () => {
  let registry: DynamoRegistry
  beforeEach(async () => {
    registry = makeRegistry().registry
  })

  it('creates agents with per-creator unique slugs and lists them', async () => {
    const a = await registry.createAgent('alice', { name: 'Helper', description: 'a' })
    const b = await registry.createAgent('alice', { name: 'Helper', description: 'b' })
    expect(a.slug).toBe('helper')
    expect(b.slug).toBe('helper-2')
    expect((await registry.listAgents({})).map((x) => x.id)).toEqual(expect.arrayContaining([a.id, b.id]))
    expect((await registry.getAgentById(a.id))?.slug).toBe('helper')
  })

  it('resolves agents by creator username/slug for any caller', async () => {
    const mine = await registry.createAgent('alice', { name: 'Mine', description: 'x' })
    expect((await registry.getAgentBySlug('alice', mine.slug))?.id).toBe(mine.id)
  })

  it('updates, revises and deletes agents, audit-logged under the caller', async () => {
    const agent = await registry.createAgent('alice', { name: 'Bye', description: 'x' })
    await registry.updateAgent(agent.id, 'bob', { description: 'y' })
    expect((await registry.listAgentRevisions(agent.id)).map((r) => r.revision)).toEqual([1, 2])
    // No ownership gate: any caller username may delete; it is audit-logged.
    expect(await registry.deleteAgent(agent.id, 'bob')).toBe(true)
    expect(await registry.getAgentById(agent.id)).toBeUndefined()
    expect(await registry.listAgentRevisions(agent.id)).toEqual([])
    const entries = await registry.listAuditEntries()
    expect(entries.map((e) => [e.username, e.action])).toEqual([
      ['bob', 'agent.delete'],
      ['bob', 'agent.update'],
      ['alice', 'agent.create'],
    ])
  })

  it('creates skills and lists them by creator/search', async () => {
    const skill = await registry.createSkill('alice', {
      name: 'Summarizer',
      description: 'Summarizes text',
      instructions: 'Be brief.',
    })
    await registry.createSkill('alice', {
      name: 'Open Summarizer',
      description: 'Summarizes openly',
    })
    expect((await registry.listSkills({ search: 'open' })).map((s) => s.name)).toEqual(['Open Summarizer'])
    expect((await registry.getSkillBySlug('alice', skill.slug))?.id).toBe(skill.id)
  })
})

describe('DynamoRegistry — seeding and table bootstrap', () => {
  it('seeds the demo registry against DynamoDB', async () => {
    const { registry } = makeRegistry()
    await seedRegistry(registry)
    const names = (await registry.listAgents({})).map((a) => a.name)
    expect(names).toContain('Research Assistant')
    expect(names).not.toContain('Alice Private Notes')
    expect((await registry.getAgentBySlug('alice', 'research-assistant'))?.name).toBe('Research Assistant')
    expect((await registry.listSkills({})).length).toBeGreaterThan(0)
  })

  it('ensureTable creates the single-table schema with GSI1/GSI2/GSI3', async () => {
    const raw = new FakeRawDynamoClient()
    const fake = new FakeDynamoDocumentClient()
    const withRaw = new DynamoRegistry({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      documentClient: fake as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rawClient: raw as any,
      tableName: 'agenthub-test',
    })
    await withRaw.ensureTable()
    expect(raw.exists).toBe(true)
    const indexes = (raw.createdWith?.['GlobalSecondaryIndexes'] ?? []) as Array<Record<string, unknown>>
    expect(indexes.map((i) => i['IndexName'])).toEqual(['GSI1', 'GSI2', 'GSI3'])
    // Idempotent: a second call describes instead of creating.
    await withRaw.ensureTable()
  })
})

describe('DynamoRegistry — workspaces', () => {
  it('round-trips workspaces, scoped assets, clones and knowledge', async () => {
    const { fake, registry } = makeRegistry()
    const ws = await registry.createWorkspace('alice', {
      name: 'Acme', instructions: 'Use British English.',
    })
    const other = await registry.createWorkspace('alice', { name: 'Other' })

    const globalSkill = await registry.createSkill('alice', {
      name: 'SEO Research', description: 'g', instructions: 'Search',
    })
    expect(globalSkill.scope).toBe('global')

    const scoped = await registry.createSkill(
      'alice', { name: 'Acme SEO', description: 'x' }, { workspaceId: ws.id },
    )
    expect(scoped.scope).toBe('workspace')
    expect(scoped.workspaceId).toBe(ws.id)

    // Isolation over the fake Dynamo client (scan/query paths).
    expect((await registry.listSkills({})).map((s) => s.id)).toEqual([globalSkill.id])
    expect((await registry.listSkills({}, { workspaceId: ws.id })).map((s) => s.id).sort())
      .toEqual([globalSkill.id, scoped.id].sort())
    expect(await registry.getSkillById(scoped.id, { workspaceId: other.id })).toBeUndefined()
    expect((await registry.getSkillById(scoped.id, { workspaceId: ws.id }))?.name).toBe('Acme SEO')

    // Clone + provenance, independently editable.
    const clone = await registry.cloneSkill(globalSkill.id, 'bob', { workspaceId: ws.id })
    expect(clone!.sourceAssetId).toBe(globalSkill.id)
    await registry.updateSkill(clone!.id, 'bob', { instructions: 'Acme search' }, { workspaceId: ws.id })
    expect((await registry.getSkillById(globalSkill.id))?.instructions).toBe('Search')

    // Knowledge is stored under the workspace partition and context-gated.
    const doc = await registry.createKnowledgeDocument('alice', ws.id, {
      title: 'Brand', content: 'Friendly.',
    })
    expect((await registry.listKnowledgeDocuments(ws.id, { workspaceId: ws.id })).map((d) => d.id))
      .toEqual([doc.id])
    expect(await registry.listKnowledgeDocuments(ws.id)).toEqual([])
    const ctx = await registry.getWorkspaceContext(ws.id, { workspaceId: ws.id })
    expect(ctx?.instructions).toBe('Use British English.')

    // Legacy items (no scope field) read back as global.
    const legacyItem = [...fake.items.values()].find((i) => i['entityType'] === 'SKILL' && i['name'] === 'SEO Research')!
    delete legacyItem['scope']
    expect((await registry.getSkillById(globalSkill.id))?.scope).toBe('global')

    // Safe deletion cascades only with confirmation.
    await expect(registry.deleteWorkspace(ws.id, 'alice', { confirm: true })).rejects.toThrow()
    await registry.deleteWorkspace(ws.id, 'alice', { confirm: true, cascade: true })
    expect(await registry.getWorkspaceById(ws.id)).toBeUndefined()
    await expect(registry.getSkillById(scoped.id, { workspaceId: ws.id }))
      .rejects.toMatchObject({ code: 'WORKSPACE_NOT_FOUND' })
    expect((await registry.listSkills({})).map((s) => s.id)).toEqual([globalSkill.id])
  })
})

describe('resolveStorageKind', () => {
  it('prefers explicit STORAGE', () => {
    expect(resolveStorageKind({ STORAGE: 'memory', DYNAMODB_ENDPOINT: 'http://localhost:8000' })).toBe('memory')
    expect(resolveStorageKind({ STORAGE: 'dynamo' })).toBe('dynamo')
  })

  it('uses DynamoDB for a local endpoint or Lambda, memory otherwise', () => {
    expect(resolveStorageKind({ DYNAMODB_ENDPOINT: 'http://localhost:8000' })).toBe('dynamo')
    expect(resolveStorageKind({ AWS_LAMBDA_FUNCTION_NAME: 'agenthub-dev-api' })).toBe('dynamo')
    expect(resolveStorageKind({})).toBe('memory')
  })

  it('createDefaultRegistry matches the selection', () => {
    expect(createDefaultRegistry({ STORAGE: 'dynamo' })).toBeInstanceOf(DynamoRegistry)
    expect(createDefaultRegistry({})).not.toBeInstanceOf(DynamoRegistry)
  })
})

// Live check against DynamoDB Local (`docker compose up -d`):
//   DYNAMODB_INTEGRATION=1 DYNAMODB_ENDPOINT=http://localhost:8000 pnpm vitest run tests/store/dynamo.test.ts
describe.skipIf(process.env['DYNAMODB_INTEGRATION'] !== '1')('DynamoRegistry — live DynamoDB Local', () => {
  const tableName = process.env['DYNAMODB_TABLE_TEST'] ?? 'agenthub-integration-test'
  const registry = new DynamoRegistry({ tableName })

  it('ensures the table and round-trips agents/skills', async () => {
    await registry.ensureTable()
    try {
      const skill = await registry.createSkill('alice', {
        name: 'Live Skill',
        description: 'created against DynamoDB Local',
          })
      const agent = await registry.createAgent('alice', {
        name: 'Live Agent',
        description: 'created against DynamoDB Local',
          })
      expect((await registry.getAgentBySlug('alice', agent.slug))?.id).toBe(agent.id)
      expect((await registry.getSkillBySlug('alice', skill.slug))?.id).toBe(skill.id)
      expect((await registry.listAuditEntries()).map((e) => e.action)).toEqual(['agent.create', 'skill.create'])

      expect(await registry.deleteAgent(agent.id, 'alice')).toBe(true)
      expect(await registry.getAgentById(agent.id)).toBeUndefined()
    } finally {
      await rawClient.send(new DeleteTableCommand({ TableName: tableName })).catch(() => undefined)
    }
  }, 30000)
})
