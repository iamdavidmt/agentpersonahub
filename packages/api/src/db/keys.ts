// DynamoDB key helpers for the single-table design.
//
// Table: agenthub
// PK / SK — primary key (partitioned by creator username for agents/skills)
// GSI1PK / GSI1SK — lookup by entity id
// GSI2PK / GSI2SK — slug-based URL lookups (creator-username/slug)

export const keys = {
  agent: {
    pk: (username: string) => `CREATOR#${username}`,
    sk: (agentId: string) => `AGENT#${agentId}`,
    gsi1pk: (agentId: string) => `AGENT#${agentId}`,
    gsi1sk: () => '#META',
    gsi2pk: (username: string) => `AGENT_SLUG#${username}`,
    gsi2sk: (slug: string) => slug,
  },

  agentRevision: {
    pk: (agentId: string) => `AGENT#${agentId}`,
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

  workspaceKnowledge: {
    pk: (workspaceId: string) => `WORKSPACE#${workspaceId}`,
    sk: (documentId: string) => `KNOWLEDGE#${documentId}`,
    gsi1pk: (documentId: string) => `KNOWLEDGE#${documentId}`,
    gsi1sk: () => '#META',
  },
}
