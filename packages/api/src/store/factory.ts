import { DynamoRegistry } from './dynamo.js'
import {
  InMemoryRegistry,
  ensureAgentHubMcpSkill,
  type Registry,
} from './registry.js'

export type StorageKind = 'dynamo' | 'memory'

/**
 * Storage selection:
 * - `STORAGE=dynamo|memory` always wins.
 * - `DYNAMODB_ENDPOINT` set (DynamoDB Local via docker) -> dynamo
 * - running in Lambda (`AWS_LAMBDA_FUNCTION_NAME`) -> dynamo
 * - otherwise memory (zero-infra local dev / tests)
 */
export function resolveStorageKind(
  env: NodeJS.ProcessEnv = process.env,
): StorageKind {
  if (env['STORAGE'] === 'dynamo') return 'dynamo'
  if (env['STORAGE'] === 'memory') return 'memory'
  if (env['DYNAMODB_ENDPOINT']) return 'dynamo'
  if (env['AWS_LAMBDA_FUNCTION_NAME']) return 'dynamo'
  return 'memory'
}

/**
 * Synchronous registry for contexts that cannot await bootstrap (the Lambda
 * `app` singleton): DynamoDB when selected (in AWS the table must exist —
 * schema in db/keys.ts; `createRegistryForLocalDev` creates it locally),
 * else an empty in-memory registry.
 */
export function createDefaultRegistry(
  env: NodeJS.ProcessEnv = process.env,
): Registry {
  return resolveStorageKind(env) === 'dynamo'
    ? new DynamoRegistry()
    : new InMemoryRegistry()
}

/**
 * Registry for local processes (`pnpm dev`, stdio MCP): for DynamoDB it
 * ensures the table exists (DynamoDB Local); for memory it returns an empty
 * in-memory registry. Local dev starts EMPTY of personas and demo skills
 * (demo content lives in `createSeededRegistry`, a test fixture) — the one
 * exception is the bootstrap getting-started skill, which
 * `ensureAgentHubMcpSkill` installs (once) so the first-step handle in
 * llms.txt / the MCP instructions resolves on a fresh instance instead of
 * 404ing before an agent has read anything.
 * To wipe an existing local database: delete the `agenthub` table (or
 * `docker compose down -v`) and restart; it recreates empty (plus the
 * bootstrap skill).
 */
export async function createRegistryForLocalDev(
  env: NodeJS.ProcessEnv = process.env,
): Promise<Registry> {
  if (resolveStorageKind(env) === 'dynamo') {
    const registry = new DynamoRegistry()
    await registry.ensureTable()
    await ensureAgentHubMcpSkill(registry)
    return registry
  }
  const registry = new InMemoryRegistry()
  await ensureAgentHubMcpSkill(registry)
  return registry
}
