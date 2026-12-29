import { describe, it, expect, beforeEach } from 'vitest'
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { DynamoRegistry } from '../../src/store/dynamo.js'
import { InMemoryRegistry } from '../../src/store/registry.js'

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

class FakeDynamoDocClient {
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
        const err = new Error('ConditionalCheckFailedException')
        err.name = 'ConditionalCheckFailedException'
        throw err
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
      } else if (input['IndexName'] === 'GSI2') {
        filtered = all.filter(
          (i) =>
            i['gsi2pk'] === values[':gsi2pk'] &&
            (values[':gsi2sk'] === undefined || i['gsi2sk'] === values[':gsi2sk']),
        )
      } else {
        const pk = values[':pk']
        const prefix = (values[':skPrefix'] ?? values[':prefix']) as string | undefined
        filtered = all.filter(
          (i) => i['pk'] === pk && (prefix === undefined || String(i['sk']).startsWith(prefix)),
        )
      }
      return { Items: filtered.map((i) => structuredClone(i)) }
    }

    if (name.includes('Scan')) {
      const values = (input['ExpressionAttributeValues'] ?? {}) as Item
      const et = values[':entityType'] ?? values[':et']
      const filtered = [...this.items.values()].filter((i) => i['entityType'] === et)
      return { Items: filtered.map((i) => structuredClone(i)) }
    }

    return {}
  }
}

describe('skill file storage + Dynamo-safe persistence (Phase 1)', () => {
  let fakeDoc: FakeDynamoDocClient
  let dynamo: DynamoRegistry

  beforeEach(() => {
    fakeDoc = new FakeDynamoDocClient()
    dynamo = new DynamoRegistry({ documentClient: fakeDoc as unknown as DynamoDBDocumentClient })
  })

  it('externalizes large and binary payloads into chunked DynamoDB blob items well under 400KB', async () => {
    // 450 KB text payload (exceeds DynamoDB 400KB item limit if stored inline!)
    const largeText = 'A'.repeat(450 * 1024)
    const binBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe])
    const binBase64 = Buffer.from(binBytes).toString('base64')

    const created = await dynamo.createSkill('alice', {
      name: 'Large Package',
      description: 'Has large text and binary files',
      files: [
        { path: 'references/large.txt', content: largeText },
        { path: 'assets/logo.png', content: binBase64, encoding: 'base64' },
        { path: 'scripts/tiny.sh', content: 'echo ok' },
      ],
    })

    // Check raw DynamoDB items: metadata & revision items must be small (< 50 KB), blobs must be chunked (< 220 KB)
    const allItems = [...fakeDoc.items.values()]
    const metaItems = allItems.filter((i) => i['entityType'] === 'SKILL' || i['entityType'] === 'SKILL_REVISION')
    expect(metaItems.length).toBe(2)
    for (const item of metaItems) {
      expect(JSON.stringify(item).length).toBeLessThan(50 * 1024)
    }

    const blobItems = allItems.filter((i) => i['entityType'] === 'SKILL_BLOB')
    expect(blobItems.length).toBeGreaterThanOrEqual(4) // 3 chunks for 450KB + 1 for binary
    for (const blob of blobItems) {
      expect(JSON.stringify(blob).length).toBeLessThan(220 * 1024)
    }

    // Hydrated read returns exact original contents
    const fetched = await dynamo.getSkillById(created.id)
    expect(fetched?.files).toHaveLength(3)
    expect(fetched?.files?.find((f) => f.path === 'references/large.txt')?.content).toBe(largeText)
    expect(fetched?.files?.find((f) => f.path === 'assets/logo.png')?.content).toBe(binBase64)
    expect(fetched?.files?.find((f) => f.path === 'scripts/tiny.sh')?.content).toBe('echo ok')
  })

  it('preserves historical revision files when individual files are updated or deleted', async () => {
    const created = await dynamo.createSkill('alice', {
      name: 'Versioned Package',
      description: 'v1',
      files: [
        { path: 'references/a.md', content: 'A v1' },
        { path: 'assets/bin.dat', content: Buffer.from([1, 2, 3]).toString('base64'), encoding: 'base64' },
      ],
    })
    expect(created.revision).toBe(1)

    // Update only references/a.md via upsertSkillFile; assets/bin.dat must remain untouched
    const updated = await dynamo.upsertSkillFile(created.id, 'bob', {
      path: 'references/a.md',
      content: 'A v2 ' + 'X'.repeat(30 * 1024),
    })
    expect(updated?.revision).toBe(2)
    expect(updated?.files?.find((f) => f.path === 'assets/bin.dat')?.content).toBe(
      Buffer.from([1, 2, 3]).toString('base64'),
    )

    // Delete references/a.md in rev 3
    const delResult = await dynamo.deleteSkillFile(created.id, 'bob', 'references/a.md')
    expect(delResult?.deleted).toBe(true)
    expect(delResult?.skill.revision).toBe(3)
    expect(delResult?.skill.files?.map((f) => f.path)).toEqual(['assets/bin.dat'])

    // Historical revisions still return their exact file contents
    const rev1File = await dynamo.getSkillFile(created.id, 'references/a.md', 1)
    expect(rev1File?.content).toBe('A v1')

    const rev2File = await dynamo.getSkillFile(created.id, 'references/a.md', 2)
    expect(rev2File?.content).toContain('A v2 ')

    const rev3File = await dynamo.getSkillFile(created.id, 'references/a.md', 3)
    expect(rev3File).toBeUndefined()

    // Audit log recorded create + 2 updates
    const audits = (await dynamo.listAuditEntries({ entityType: 'skill' })).filter(
      (a) => a.entityId === created.id,
    )
    expect(audits.map((a) => a.action)).toEqual(['skill.update', 'skill.update', 'skill.create'])
  })

  it('reads legacy embedded skill files transparently without storageRef', async () => {
    const legacyId = 'legacy-skill-1'
    fakeDoc.items.set(`CREATOR#alice\u0000SKILL#${legacyId}`, {
      pk: 'CREATOR#alice',
      sk: `SKILL#${legacyId}`,
      gsi1pk: `SKILL#${legacyId}`,
      gsi1sk: '#META',
      gsi2pk: 'SKILL_SLUG#alice',
      gsi2sk: 'legacy-skill',
      entityType: 'SKILL',
      id: legacyId,
      slug: 'legacy-skill',
      username: 'alice',
      name: 'Legacy Skill',
      description: 'Stored before blob externalization',
      tags: [],
      files: [{ path: 'references/old.md', content: '# Old embedded doc' }],
      revision: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })

    const fetched = await dynamo.getSkillById(legacyId)
    expect(fetched?.files).toEqual([{ path: 'references/old.md', content: '# Old embedded doc' }])
  })

  it('deletes all blob chunks on deleteSkill', async () => {
    const created = await dynamo.createSkill('alice', {
      name: 'To Delete',
      description: 'desc',
      files: [{ path: 'references/big.txt', content: 'Z'.repeat(300 * 1024) }],
    })
    expect([...fakeDoc.items.values()].some((i) => i['entityType'] === 'SKILL_BLOB')).toBe(true)

    await dynamo.deleteSkill(created.id, 'alice')
    expect([...fakeDoc.items.values()].some((i) => i['entityType'] === 'SKILL_BLOB')).toBe(false)
  })

  it('supports individual file operations in InMemoryRegistry too', async () => {
    const mem = new InMemoryRegistry()
    const created = await mem.createSkill('alice', {
      name: 'Mem Skill',
      description: 'desc',
      files: [{ path: 'docs/one.md', content: '1' }],
    })
    const upserted = await mem.upsertSkillFile(created.id, 'alice', { path: 'docs/two.md', content: '2' })
    expect(upserted?.files?.map((f) => f.path)).toEqual(['docs/one.md', 'docs/two.md'])
    expect(upserted?.revision).toBe(2)

    const file1 = await mem.getSkillFile(created.id, 'docs/one.md', 1)
    expect(file1?.content).toBe('1')
  })
})
