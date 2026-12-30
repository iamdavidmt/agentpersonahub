// DynamoDB key helpers for the single-table design.
//
// Table: agenthub
// PK / SK — primary key (partitioned by creator username for personas/skills)
// GSI1PK / GSI1SK — lookup by entity id
// GSI2PK / GSI2SK — slug-based URL lookups (creator-username/slug)

export const keys = {
  agent: {
    pk: (username: string) => `CREATOR#${username}`,
    sk: (personaId: string) => `AGENT#${personaId}`,
    gsi1pk: (personaId: string) => `AGENT#${personaId}`,
    gsi1sk: () => '#META',
    gsi2pk: (username: string) => `AGENT_SLUG#${username}`,
    gsi2sk: (slug: string) => slug,
  },

  agentRevision: {
    pk: (personaId: string) => `AGENT#${personaId}`,
    sk: (revision: number) => `REVISION#${revision}`,
  },

  skill: {
    pk: (username: string) => `CREATOR#${username}`,
    sk: (skillId: string) => `SKILL#${skillId}`,
    gsi1pk: (skillId: string) => `SKILL#${skillId}`,
    gsi1sk: () => '#META',
    gsi2pk: (username: string) => `SKILL_SLUG#${username}`,
    gsi2sk: (slug: string) => slug,
  },

  skillRevision: {
    pk: (skillId: string) => `SKILL#${skillId}`,
    sk: (revision: number) => `REVISION#${revision}`,
  },

  skillBlob: {
    pk: (skillId: string) => `SKILL#${skillId}`,
    sk: (blobId: string, chunkIndex: number) =>
      `BLOB#${blobId}#${String(chunkIndex).padStart(4, '0')}`,
    prefix: (blobId?: string) => (blobId ? `BLOB#${blobId}#` : 'BLOB#'),
  },

  audit: {
    pk: () => 'AUDIT',
    sk: (createdAt: string, id: string) => `${createdAt}#${id}`,
  },

  workspace: {
    pk: (workspaceId: string) => `WORKSPACE#${workspaceId}`,
    sk: () => '#META',
    gsi1pk: (workspaceId: string) => `WORKSPACE#${workspaceId}`,
    gsi1sk: () => '#META',
  },
}
