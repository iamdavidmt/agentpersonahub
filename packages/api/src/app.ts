import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { serveStatic } from '@hono/node-server/serve-static'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPersonaRoutes } from './handlers/personas.js'
import { createSkillRoutes } from './handlers/skills.js'
import { createWorkspaceRoutes } from './handlers/workspaces.js'
import { createAuditRoutes } from './handlers/audit.js'
import { llmsText } from './handlers/llms.js'
import { identityMiddleware } from './middleware/identity.js'
import { createRateLimitMiddleware } from './middleware/rateLimit.js'
import { handleMcpFetch } from './mcp/http.js'
import { createDefaultRegistry, resolveStorageKind } from './store/factory.js'
import type { Registry } from './store/registry.js'
import { resolveAppVersion, resolveDeployment } from './version.js'
import { errorStatus } from './handlers/scope.js'
import { RegistryError } from './store/registry.js'
import type { VersionInfo } from '@agenthub/shared'

export interface AppDeps {
  registry?: Registry
  /**
   * Directory holding the built web UI (packages/web/dist). When set — via
   * this option or the WEB_DIST_DIR env var — the app mirrors the Caddy
   * single-port stack: REST/MCP under /api, /mcp + /llms.txt + /health at
   * the root, and the SPA (with client-side fallback) everywhere else. This
   * is what the single-container image uses; unset keeps host-dev behaviour
   * (API root-mounted, no web UI).
   */
  webDistDir?: string
}

export function createApp(deps: AppDeps = {}): Hono {
  const registry = deps.registry ?? createDefaultRegistry()
  const webDistDir = deps.webDistDir ?? process.env['WEB_DIST_DIR']

  const api = new Hono()
  api.onError((err, c) => {
    if (err instanceof RegistryError) {
      return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
    }
    throw err
  })
  // Deployed builds pin CORS to the web origin(s) via WEB_ORIGIN (comma-separated);
  // local dev defaults to any origin.
  const webOrigins = process.env['WEB_ORIGIN']?.split(',').map((s) => s.trim()).filter(Boolean)
  api.use('*', cors(webOrigins?.length ? { origin: webOrigins } : {}))
  // Resolve the caller's self-declared username (X-Username header, default
  // "anonymous") for attribution/audit, then rate-limit per caller.
  api.use('*', identityMiddleware)
  api.use('*', createRateLimitMiddleware())

  api.get('/', (c) =>
    c.json({
      name: 'Agent Persona Hub API',
      version: resolveAppVersion(),
      storage: resolveStorageKind(),
      mcp: '/mcp',
      usernameHeader: 'x-username',
      workspaceHeader: 'x-workspace-id',
      endpoints: {
        health: '/health',
        version: '/version',
        agents: '/personas',
        skills: '/skills',
        workspaces: '/workspaces',
        audit: '/audit',
      },
    }),
  )

  api.get('/health', (c) => c.json({ status: 'ok', version: resolveAppVersion() }))

  // Running version + deployment mode (issue #37): the web UI footer shows
  // the version and mode-correct update instructions from this.
  api.get('/version', (c) => {
    const info: VersionInfo = { version: resolveAppVersion(), deployment: resolveDeployment() }
    return c.json(info)
  })

  // Persona-readable MCP instructions (derived MCP URL from the Host header)
  api.get('/llms.txt', (c) => {
    const { origin } = new URL(c.req.url)
    return c.text(llmsText(origin), 200, {
      'Content-Type': 'text/plain; charset=utf-8',
    })
  })

  api.route('/personas', createPersonaRoutes(registry))
  api.route('/skills', createSkillRoutes(registry))
  api.route('/workspaces', createWorkspaceRoutes(registry))
  api.route('/audit', createAuditRoutes(registry))

  // MCP Streamable HTTP endpoint for agents/clients to connect to.
  api.all('/mcp', (c) => handleMcpFetch(registry, c.req.raw))

  const app = new Hono()
  if (!webDistDir) {
    app.route('/', api)
    return app
  }

  // Single-container mode (see docker/single): the same-origin browser
  // calls /api/* (the web bundle is built with VITE_API_URL=/api), MCP and
  // the public root endpoints stay at /mcp, /llms.txt, /health, /version, and every
  // other GET serves the SPA — mirroring docker/caddy/Caddyfile, whose
  // /api prefix-stripping the /api mount replaces. Mounting the API only
  // under /api is what keeps colliding paths (/skills, /audit, …) usable
  // as both SPA routes and API routes.
  app.route('/api', api)
  app.all('/mcp', (c) => api.fetch(c.req.raw))
  app.get('/llms.txt', (c) => api.fetch(c.req.raw))
  app.get('/health', (c) => api.fetch(c.req.raw))
  app.get('/version', (c) => api.fetch(c.req.raw))
  app.all('/api/*', (c) => c.json({ code: 'NOT_FOUND', message: 'Not found.' }, 404))

  app.use('*', serveStatic({ root: webDistDir }))
  // SPA fallback: client-side routes (/personas, /alice/rob/2, …) serve the
  // app shell instead of 404ing. Non-GET methods and /api/* never reach here.
  app.get('/*', async (c) => {
    const index = await readFile(join(webDistDir, 'index.html'), 'utf8').catch(() => undefined)
    return index === undefined ? c.notFound() : c.html(index)
  })

  return app
}

export const app = createApp()

export default app
