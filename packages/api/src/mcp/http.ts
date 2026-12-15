import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { createMcpServer } from './server.js'
import { usernameFromHeader, workspaceIdFromHeader } from '../middleware/identity.js'
import type { Registry } from '../store/registry.js'

/**
 * Handles one MCP Streamable HTTP request (stateless: a fresh server +
 * transport per request, JSON responses instead of SSE streams).
 * Works over any web-standard fetch handler (Hono local server and Lambda).
 *
 * The caller's identity is the self-declared `X-Username` header (default
 * "anonymous"); it is stamped as creator on items the caller creates and
 * recorded in the audit log for every mutation. The connection's active
 * workspace is the `X-Workspace-Id` header: tool calls are confined to
 * global assets plus that workspace's, validated server-side per call.
 */
export async function handleMcpFetch(registry: Registry, request: Request): Promise<Response> {
  const username = usernameFromHeader(request.headers.get('x-username') ?? undefined)
  const workspaceId = workspaceIdFromHeader(request.headers.get('x-workspace-id') ?? undefined)
  if (workspaceId) {
    const ws = await registry.getWorkspaceById(workspaceId)
    if (!ws) {
      return new Response(JSON.stringify({ code: 'WORKSPACE_NOT_FOUND', message: `Workspace not found: ${workspaceId}` }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      })
    }
  }
  const server = createMcpServer(registry, username, { workspaceId })
  // Omitting sessionIdGenerator selects stateless mode.
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  })
  await server.connect(transport)
  try {
    return await transport.handleRequest(request)
  } finally {
    await transport.close().catch(() => undefined)
    await server.close().catch(() => undefined)
  }
}
