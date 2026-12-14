import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { createAgentRoutes } from './handlers/agents.js'
import { createSkillRoutes } from './handlers/skills.js'
import { createAuditRoutes } from './handlers/audit.js'
import { llmsText } from './handlers/llms.js'
import { identityMiddleware } from './middleware/identity.js'
import { createRateLimitMiddleware } from './middleware/rateLimit.js'
import { handleMcpFetch } from './mcp/http.js'
import { createDefaultRegistry, resolveStorageKind } from './store/factory.js'
import type { Registry } from './store/registry.js'

export interface AppDeps {
  registry?: Registry
}

export function createApp(deps: AppDeps = {}): Hono {
  const registry = deps.registry ?? createDefaultRegistry()

  const app = new Hono()
  // Deployed builds pin CORS to the web origin(s) via WEB_ORIGIN (comma-separated);
  // local dev defaults to any origin.
  const webOrigins = process.env['WEB_ORIGIN']?.split(',').map((s) => s.trim()).filter(Boolean)
  app.use('*', cors(webOrigins?.length ? { origin: webOrigins } : {}))
  // Resolve the caller's self-declared username (X-Username header, default
  // "anonymous") for attribution/audit, then rate-limit per caller.
  app.use('*', identityMiddleware)
  app.use('*', createRateLimitMiddleware())

  app.get('/', (c) =>
    c.json({
      name: 'Agent Persona Hub API',
      version: '0.0.1',
      storage: resolveStorageKind(),
      mcp: '/mcp',
      usernameHeader: 'x-username',
      endpoints: {
        health: '/health',
        agents: '/agents',
        skills: '/skills',
        audit: '/audit',
      },
    }),
  )

  app.get('/health', (c) => c.json({ status: 'ok' }))

  // Agent-readable MCP instructions (derived MCP URL from the Host header)
  app.get('/llms.txt', (c) => {
    const { origin } = new URL(c.req.url)
    return c.text(llmsText(origin), 200, {
      'Content-Type': 'text/plain; charset=utf-8',
    })
  })

  app.route('/agents', createAgentRoutes(registry))
  app.route('/skills', createSkillRoutes(registry))
  app.route('/audit', createAuditRoutes(registry))

  // MCP Streamable HTTP endpoint for agents/clients to connect to.
  app.all('/mcp', (c) => handleMcpFetch(registry, c.req.raw))

  return app
}

export const app = createApp()

export default app
