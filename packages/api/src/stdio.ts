import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createMcpServer } from './mcp/server.js'
import { createRegistryForLocalDev } from './store/factory.js'
import { usernameFromHeader, workspaceIdFromHeader } from './middleware/identity.js'

/**
 * stdio MCP entry point: agent harnesses that spawn a local process
 * (e.g. `tsx src/stdio.ts`) can talk to Agent Persona Hub over stdin/stdout.
 * Storage follows the usual selection (STORAGE / DYNAMODB_ENDPOINT);
 * with neither set it uses an otherwise-empty in-memory registry private to this
 * process — set DYNAMODB_ENDPOINT=http://localhost:8000 (and run
 * `docker compose up -d`) to share the local DynamoDB with the HTTP API.
 *
 * Caller identity is the AGENTPERSONAHUB_USERNAME environment variable
 * (default "anonymous"), stamped on created items and audit-logged. The
 * legacy AGENTHUB_USERNAME name is still accepted as a fallback. The active
 * workspace is AGENTPERSONAHUB_WORKSPACE_ID, when set.
 */
async function main(): Promise<void> {
  const registry = await createRegistryForLocalDev()
  const username = usernameFromHeader(
    process.env['AGENTPERSONAHUB_USERNAME'] ?? process.env['AGENTHUB_USERNAME'],
  )
  const workspaceId = workspaceIdFromHeader(process.env['AGENTPERSONAHUB_WORKSPACE_ID'])
  if (workspaceId) {
    const ws = await registry.getWorkspaceById(workspaceId)
    if (!ws) {
      throw new Error(`WORKSPACE_NOT_FOUND: ${workspaceId}`)
    }
  }
  const server = createMcpServer(registry, username, { workspaceId })
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

void main()
