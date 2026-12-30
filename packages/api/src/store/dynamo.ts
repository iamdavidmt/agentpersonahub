import {
  CreateTableCommand,
  DescribeTableCommand,
  type DynamoDBClient,
} from '@aws-sdk/client-dynamodb'
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb'
import type {
  PersonaRecord,
  PersonaRevision,
  AuditLogEntry,
  Skill,
  SkillFileEncoding,
  SkillRevision,
  Workspace,
} from '@agenthub/shared'
import { decodeSkillFileBytes } from '@agenthub/shared'
import { createDocumentDynamoClient, createRawDynamoClient, TABLE_NAME } from '../db/client.js'
import { keys } from '../db/keys.js'
import {
  RegistryPersistence,
  RegistryService,
  type PersonaListFilter,
  type SkillListFilter,
} from './registry.js'
import {
  filterPersonas,
  filterSkills,
} from './service.js'
import {
  chunkBlobContent,
  externalizeSkillFiles,
  hydrateSkillFiles,
  sha256Hex,
  type SkillFileStore,
  type StoredSkillBlob,
} from './skillFiles.js'

export interface DynamoRegistryOptions {
  documentClient?: DynamoDBDocumentClient
  rawClient?: DynamoDBClient
  tableName?: string
}

type QueryInput = ConstructorParameters<typeof QueryCommand>[0]
type ScanInput = ConstructorParameters<typeof ScanCommand>[0]
type Item = Record<string, unknown>

const KEY_FIELDS = ['pk', 'sk', 'gsi1pk', 'gsi1sk', 'gsi2pk', 'gsi2sk', 'gsi3pk', 'gsi3sk', 'entityType'] as const

function stripKeys(item: Item): Item {
  const out: Item = { ...item }
  for (const field of KEY_FIELDS) delete out[field]
  return out
}

function compact<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T
}


/**
 * DynamoDB-backed Registry using the single-table design in `db/keys.ts`
 * (pk/sk + GSI1/GSI2; `ensureTable()` creates the table against DynamoDB
 * Local in docker — in AWS, create a table with the same schema).
 *
 * Lookup strategy:
 * - by id: GSI1 (`AGENT#<id>` / `SKILL#<id>`)
 * - by creator-username/slug: query the creator partition
 *   (`CREATOR#<username>`, `sk` begins `AGENT#`/`SKILL#`) and match the slug.
 *   GSI2 slug attributes are also written for future use.
 * - lists/search: Scan filtered by `entityType`, then the same in-memory
 *   filtering/sorting as InMemoryRegistry. Fine for local/registry scale;
 *   add dedicated access patterns before it grows.
 */
class DynamoPersistence implements RegistryPersistence {
  private readonly doc: DynamoDBDocumentClient
  private readonly raw: DynamoDBClient
  readonly tableName: string

  constructor(opts: DynamoRegistryOptions = {}) {
    // Construct clients lazily (at registry creation, reading env then)
    // rather than using import-time singletons: local.ts sets its
    // DYNAMODB_ENDPOINT default after modules are loaded.
    this.doc = opts.documentClient ?? createDocumentDynamoClient()
    this.raw = opts.rawClient ?? createRawDynamoClient()
    this.tableName = opts.tableName ?? process.env['DYNAMODB_TABLE'] ?? TABLE_NAME
  }

  // ─── Table bootstrap (creates the table if missing; local dev) ────

  async ensureTable(): Promise<void> {
    const name = this.tableName
    try {
      await this.raw.send(new DescribeTableCommand({ TableName: name }))
      return
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'ResourceNotFoundException') throw err
    }
    try {
      await this.raw.send(
        new CreateTableCommand({
          TableName: name,
          BillingMode: 'PAY_PER_REQUEST',
          AttributeDefinitions: [
            { AttributeName: 'pk', AttributeType: 'S' },
            { AttributeName: 'sk', AttributeType: 'S' },
            { AttributeName: 'gsi1pk', AttributeType: 'S' },
            { AttributeName: 'gsi1sk', AttributeType: 'S' },
            { AttributeName: 'gsi2pk', AttributeType: 'S' },
            { AttributeName: 'gsi2sk', AttributeType: 'S' },
            { AttributeName: 'gsi3pk', AttributeType: 'S' },
            { AttributeName: 'gsi3sk', AttributeType: 'S' },
          ],
          KeySchema: [
            { AttributeName: 'pk', KeyType: 'HASH' },
            { AttributeName: 'sk', KeyType: 'RANGE' },
          ],
          GlobalSecondaryIndexes: [
            {
              IndexName: 'GSI1',
              KeySchema: [
                { AttributeName: 'gsi1pk', KeyType: 'HASH' },
                { AttributeName: 'gsi1sk', KeyType: 'RANGE' },
              ],
              Projection: { ProjectionType: 'ALL' },
            },
            {
              IndexName: 'GSI2',
              KeySchema: [
                { AttributeName: 'gsi2pk', KeyType: 'HASH' },
                { AttributeName: 'gsi2sk', KeyType: 'RANGE' },
              ],
              Projection: { ProjectionType: 'ALL' },
            },
            {
              IndexName: 'GSI3',
              KeySchema: [
                { AttributeName: 'gsi3pk', KeyType: 'HASH' },
                { AttributeName: 'gsi3sk', KeyType: 'RANGE' },
              ],
              Projection: { ProjectionType: 'ALL' },
            },
          ],
        }),
      )
    } catch (err) {
      // Another process created it concurrently.
      if (err instanceof Error && err.name === 'ResourceInUseException') return
      throw err
    }
    for (let attempt = 0; attempt < 50; attempt++) {
      const described = await this.raw.send(new DescribeTableCommand({ TableName: name }))
      if (described.Table?.TableStatus === 'ACTIVE' || described.Table?.TableStatus === undefined) return
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }

  // ─── Low-level helpers ─────────────────────────────────────────────────────

  private async getItem(pk: string, sk: string): Promise<Item | undefined> {
    const result = await this.doc.send(
      new GetCommand({ TableName: this.tableName, Key: { pk, sk } }),
    )
    return result.Item as Item | undefined
  }

  private async putItem(item: Item, conditionExpression?: string): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: compact(item),
        ...(conditionExpression ? { ConditionExpression: conditionExpression } : {}),
      }),
    )
  }

  private async deleteItem(pk: string, sk: string): Promise<void> {
    await this.doc.send(new DeleteCommand({ TableName: this.tableName, Key: { pk, sk } }))
  }

  private async queryAll(input: Omit<QueryInput, 'TableName' | 'ExclusiveStartKey'>): Promise<Item[]> {
    const items: Item[] = []
    let exclusiveStartKey: Item | undefined
    do {
      const result = await this.doc.send(
        new QueryCommand({
          TableName: this.tableName,
          ...input,
          ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      )
      items.push(...((result.Items ?? []) as Item[]))
      exclusiveStartKey = result.LastEvaluatedKey as Item | undefined
    } while (exclusiveStartKey)
    return items
  }

  private async scanAll(input: Omit<ScanInput, 'TableName' | 'ExclusiveStartKey'>): Promise<Item[]> {
    const items: Item[] = []
    let exclusiveStartKey: Item | undefined
    do {
      const result = await this.doc.send(
        new ScanCommand({
          TableName: this.tableName,
          ...input,
          ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      )
      items.push(...((result.Items ?? []) as Item[]))
      exclusiveStartKey = result.LastEvaluatedKey as Item | undefined
    } while (exclusiveStartKey)
    return items
  }

  private scanByEntity(entityType: string): Promise<Item[]> {
    return this.scanAll({
      FilterExpression: 'entityType = :entityType',
      ExpressionAttributeValues: { ':entityType': entityType },
    })
  }

  private queryPk(pk: string, skPrefix?: string): Promise<Item[]> {
    return this.queryAll({
      KeyConditionExpression: skPrefix
        ? 'pk = :pk AND begins_with(sk, :skPrefix)'
        : 'pk = :pk',
      ExpressionAttributeValues: skPrefix
        ? { ':pk': pk, ':skPrefix': skPrefix }
        : { ':pk': pk },
    })
  }

  private async queryGsi1(gsi1pk: string, gsi1sk?: string): Promise<Item[]> {
    return this.queryAll({
      IndexName: 'GSI1',
      KeyConditionExpression: gsi1sk
        ? 'gsi1pk = :gsi1pk AND gsi1sk = :gsi1sk'
        : 'gsi1pk = :gsi1pk',
      ExpressionAttributeValues: gsi1sk
        ? { ':gsi1pk': gsi1pk, ':gsi1sk': gsi1sk }
        : { ':gsi1pk': gsi1pk },
    })
  }

  private personaItem(agent: PersonaRecord): Item {
    return compact({
      pk: keys.agent.pk(agent.username),
      sk: keys.agent.sk(agent.id),
      entityType: 'AGENT',
      ...stripKeys(agent as unknown as Item),
      gsi1pk: keys.agent.gsi1pk(agent.id),
      gsi1sk: keys.agent.gsi1sk(),
      gsi2pk: keys.agent.gsi2pk(agent.username),
      gsi2sk: keys.agent.gsi2sk(agent.slug),
    })
  }

  private skillItem(skill: Skill): Item {
    return compact({
      pk: keys.skill.pk(skill.username),
      sk: keys.skill.sk(skill.id),
      entityType: 'SKILL',
      ...stripKeys(skill as unknown as Item),
      gsi1pk: keys.skill.gsi1pk(skill.id),
      gsi1sk: keys.skill.gsi1sk(),
      gsi2pk: keys.skill.gsi2pk(skill.username),
      gsi2sk: keys.skill.gsi2sk(skill.slug),
    })
  }

  async putPersonaRevision(snapshot: PersonaRevision): Promise<void> {
    await this.putItem(
      compact({
        pk: keys.agentRevision.pk(snapshot.personaId),
        sk: keys.agentRevision.sk(snapshot.revision),
        entityType: 'AGENT_REVISION',
        ...snapshot,
      }),
      'attribute_not_exists(pk) AND attribute_not_exists(sk)',
    )
  }

  async putSkillRevision(snapshot: SkillRevision): Promise<void> {
    const files = await externalizeSkillFiles(snapshot.skillId, snapshot.files, this.fileStore())
    const persisted = files !== undefined ? { ...snapshot, files } : snapshot
    await this.putItem(
      compact({
        pk: keys.skillRevision.pk(snapshot.skillId),
        sk: keys.skillRevision.sk(snapshot.revision),
        entityType: 'SKILL_REVISION',
        ...persisted,
      }),
      'attribute_not_exists(pk) AND attribute_not_exists(sk)',
    )
  }

  private fileStore(): SkillFileStore {
    return {
      putBlob: async (skillId: string, content: string, encoding: SkillFileEncoding): Promise<string> => {
        const digest = sha256Hex(decodeSkillFileBytes(content, encoding))
        const chunks = chunkBlobContent(content)
        for (let i = 0; i < chunks.length; i++) {
          await this.putItem({
            pk: keys.skillBlob.pk(skillId),
            sk: keys.skillBlob.sk(digest, i),
            entityType: 'SKILL_BLOB',
            blobId: digest,
            chunkIndex: i,
            totalChunks: chunks.length,
            encoding,
            content: chunks[i]!,
          })
        }
        return `blob:${digest}`
      },
      getBlob: async (skillId: string, storageRef: string): Promise<StoredSkillBlob | undefined> => {
        const digest = storageRef.startsWith('blob:') ? storageRef.slice(5) : storageRef
        const items = await this.queryPk(keys.skillBlob.pk(skillId), keys.skillBlob.prefix(digest))
        if (items.length === 0) return undefined
        items.sort((a, b) => Number(a['chunkIndex'] ?? 0) - Number(b['chunkIndex'] ?? 0))
        const encoding = (items[0]?.['encoding'] as SkillFileEncoding | undefined) ?? 'utf8'
        const content = items.map((i) => String(i['content'] ?? '')).join('')
        return { content, encoding }
      },
      deleteSkillBlobs: async (skillId: string): Promise<void> => {
        const blobs = await this.queryPk(keys.skillBlob.pk(skillId), keys.skillBlob.prefix())
        for (const blob of blobs) {
          await this.deleteItem(blob['pk'] as string, blob['sk'] as string)
        }
      },
    }
  }

  private async hydrateSkill(skill: Skill): Promise<Skill> {
    if (!skill.files?.some((f) => f.storageRef)) return skill
    const files = await hydrateSkillFiles(skill.id, skill.files, this.fileStore())
    return files !== undefined ? { ...skill, files } : skill
  }

  private async hydrateSkillRevision(snap: SkillRevision): Promise<SkillRevision> {
    if (!snap.files?.some((f) => f.storageRef)) return snap
    const files = await hydrateSkillFiles(snap.skillId, snap.files, this.fileStore())
    return files !== undefined ? { ...snap, files } : snap
  }

  private async creatorPersonas(username: string): Promise<PersonaRecord[]> {
    const items = await this.queryPk(keys.agent.pk(username), 'AGENT#')
    return items.map((i) => stripKeys(i) as unknown as PersonaRecord)
  }

  async listPersonas(filter: PersonaListFilter = {}): Promise<PersonaRecord[]> {
    // Creator listings use the creator partition; unfiltered listings scan.
    const agents: PersonaRecord[] = filter.username
      ? await this.creatorPersonas(filter.username)
      : (await this.scanByEntity('AGENT')).map((i) => stripKeys(i) as unknown as PersonaRecord)
    return filterPersonas(agents, filter)
  }

  async getPersonaById(id: string): Promise<PersonaRecord | undefined> {
    const items = await this.queryGsi1(keys.agent.gsi1pk(id), keys.agent.gsi1sk())
    const item = items[0]
    return item ? (stripKeys(item) as unknown as PersonaRecord) : undefined
  }

  async listPersonaRevisions(personaId: string): Promise<PersonaRevision[]> {
    const items = await this.queryPk(keys.agentRevision.pk(personaId), 'REVISION#')
    return items
      .map((i) => stripKeys(i) as unknown as PersonaRevision)
      .sort((a, b) => a.revision - b.revision)
  }

  private async creatorSkills(username: string): Promise<Skill[]> {
    const items = await this.queryPk(keys.skill.pk(username), 'SKILL#')
    const skills = items.map((i) => stripKeys(i) as unknown as Skill)
    return Promise.all(skills.map((s) => this.hydrateSkill(s)))
  }

  async listSkills(filter: SkillListFilter = {}): Promise<Skill[]> {
    const raw: Skill[] = filter.username
      ? await this.creatorSkills(filter.username)
      : await Promise.all(
          (await this.scanByEntity('SKILL')).map((i) => this.hydrateSkill(stripKeys(i) as unknown as Skill)),
        )
    return filterSkills(raw, filter)
  }

  async getSkillById(id: string): Promise<Skill | undefined> {
    const items = await this.queryGsi1(keys.skill.gsi1pk(id), keys.skill.gsi1sk())
    const item = items[0]
    return item ? this.hydrateSkill(stripKeys(item) as unknown as Skill) : undefined
  }

  async listSkillRevisions(skillId: string): Promise<SkillRevision[]> {
    const items = await this.queryPk(keys.skillRevision.pk(skillId), 'REVISION#')
    const snaps = items
      .map((i) => stripKeys(i) as unknown as SkillRevision)
      .sort((a, b) => a.revision - b.revision)
    return Promise.all(snaps.map((s) => this.hydrateSkillRevision(s)))
  }

  // ─── RegistryPersistence: writes ────────────────────────────────────────

  async putPersona(agent: PersonaRecord): Promise<void> {
    await this.putItem(this.personaItem(agent))
  }

  async putSkill(skill: Skill): Promise<void> {
    const files = await externalizeSkillFiles(skill.id, skill.files, this.fileStore())
    const persisted = files !== undefined ? { ...skill, files } : skill
    await this.putItem(this.skillItem(persisted))
  }

  async deletePersonaCascade(id: string, username: string): Promise<void> {
    const revisions = await this.queryPk(keys.agentRevision.pk(id), 'REVISION#')
    for (const revision of revisions) {
      await this.deleteItem(revision['pk'] as string, revision['sk'] as string)
    }
    await this.deleteItem(keys.agent.pk(username), keys.agent.sk(id))
  }

  async deleteSkillCascade(id: string, username: string): Promise<void> {
    const revisions = await this.queryPk(keys.skillRevision.pk(id), 'REVISION#')
    for (const revision of revisions) {
      await this.deleteItem(revision['pk'] as string, revision['sk'] as string)
    }
    await this.fileStore().deleteSkillBlobs(id)
    await this.deleteItem(keys.skill.pk(username), keys.skill.sk(id))
  }

  async listCreatorPersonaSlugs(username: string): Promise<Array<{ id: string; slug: string }>> {
    return (await this.creatorPersonas(username)).map((a) => ({ id: a.id, slug: a.slug }))
  }

  async listCreatorSkillSlugs(username: string): Promise<Array<{ id: string; slug: string }>> {
    return (await this.creatorSkills(username)).map((s) => ({ id: s.id, slug: s.slug }))
  }

  async putAuditEntry(entry: AuditLogEntry): Promise<void> {
    // The storage discriminator (`entityType: 'AUDIT_LOG'`) collides with the
    // entry's own entityType field, so store that one as auditEntityType.
    const { entityType, ...rest } = entry
    await this.putItem(
      compact({
        pk: keys.audit.pk(),
        sk: keys.audit.sk(entry.createdAt, entry.id),
        entityType: 'AUDIT_LOG',
        ...rest,
        auditEntityType: entityType,
      }),
    )
  }

  async listAuditEntries(): Promise<AuditLogEntry[]> {
    const items = await this.scanByEntity('AUDIT_LOG')
    return items.map((i) => {
      const { auditEntityType, ...rest } = stripKeys(i)
      return { ...rest, entityType: auditEntityType } as unknown as AuditLogEntry
    })
  }

  // ─── Workspaces ────────────────────────────────────────────────────────────

  private workspaceItem(workspace: Workspace): Item {
    return compact({
      pk: keys.workspace.pk(workspace.id),
      sk: keys.workspace.sk(),
      entityType: 'WORKSPACE',
      ...stripKeys(workspace as unknown as Item),
      gsi1pk: keys.workspace.gsi1pk(workspace.id),
      gsi1sk: keys.workspace.gsi1sk(),
    })
  }

  async listWorkspaces(): Promise<Workspace[]> {
    const items = await this.scanByEntity('WORKSPACE')
    return items.map((i) => stripKeys(i) as unknown as Workspace)
  }

  async getWorkspaceById(id: string): Promise<Workspace | undefined> {
    const items = await this.queryGsi1(keys.workspace.gsi1pk(id), keys.workspace.gsi1sk())
    const item = items[0]
    return item ? (stripKeys(item) as unknown as Workspace) : undefined
  }

  async putWorkspace(workspace: Workspace): Promise<void> {
    await this.putItem(this.workspaceItem(workspace))
  }

  async deleteWorkspaceCascade(id: string): Promise<void> {
    await this.deleteItem(keys.workspace.pk(id), keys.workspace.sk())
  }

}

/**
 * DynamoDB-backed Registry: the shared RegistryService orchestration over
 * DynamoPersistence (single-table design in db/keys.ts).
 */
export class DynamoRegistry extends RegistryService {
  readonly tableName: string

  constructor(opts: DynamoRegistryOptions = {}) {
    const persistence = new DynamoPersistence(opts)
    super(persistence)
    this.tableName = persistence.tableName
  }

  async ensureTable(): Promise<void> {
    return (this.db as DynamoPersistence).ensureTable()
  }


}
