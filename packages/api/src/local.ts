import { serve } from '@hono/node-server'
import { createApp } from './app.js'
import { createRegistryForLocalDev, resolveStorageKind } from './store/factory.js'
import type { Registry } from './store/registry.js'

export interface LocalServer {
  url: string
  port: number
  close: () => Promise<void>
}

/**
 * Starts the API (REST + MCP at /mcp) on a local port.
 * There is no authentication: callers identify themselves with an
 * X-Username header (default "anonymous"), recorded in the audit log.
 * Storage defaults to DynamoDB Local (see `main`); pass an explicit
 * registry (e.g. a seeded in-memory one in tests) to override.
 */
export async function createLocalServer(
  registry?: Registry,
  port = Number(process.env['PORT'] ?? 3001),
): Promise<LocalServer> {
  const resolved = registry ?? (await createRegistryForLocalDev())
  const app = createApp({ registry: resolved })

  return new Promise<LocalServer>((resolve) => {
    const server = serve({ fetch: app.fetch, port }, (info) => {
      resolve({
        url: `http://localhost:${info.port}`,
        port: info.port,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res())
          }),
      })
    })
  })
}

async function main(): Promise<void> {
  // Default local storage is DynamoDB Local via docker compose.
  // Opt out with STORAGE=memory for the zero-infra in-memory registry.
  if (
    process.env['STORAGE'] === undefined &&
    process.env['DYNAMODB_ENDPOINT'] === undefined
  ) {
    process.env['STORAGE'] = 'dynamo'
    process.env['DYNAMODB_ENDPOINT'] = 'http://localhost:8000'
  }

  let server: LocalServer
  try {
    server = await createLocalServer(
      await createRegistryForLocalDev(),
      Number(process.env['PORT'] ?? 3001),
    )
  } catch (err) {
    console.error(
      `Failed to start Agent Persona Hub API: ${err instanceof Error ? err.message : String(err)}`,
    )
    if (resolveStorageKind() === 'dynamo') {
      console.error(
        '  Is DynamoDB Local running? Start it with `docker compose up -d` ' +
          '(root of the repo), or set STORAGE=memory to run without a database.',
      )
    }
    process.exit(1)
  }
  const { url } = server
  // With the web UI baked in (single-container mode) the API lives under
  // /api on the same port; root aliases (/mcp, /health, /llms.txt) hold.
  const restBase = process.env['WEB_DIST_DIR'] ? `${url}/api` : url
  console.log(`Agent Persona Hub API listening on ${url}`)
  console.log(`  Health:  ${url}/health`)
  console.log(`  Personas (REST): ${restBase}/personas`)
  console.log(`  MCP:     ${url}/mcp  (Streamable HTTP — point your agent here)`)
  console.log(`  llms.txt: ${url}/llms.txt  (full setup instructions for your agent — use a host reachable from its machine, not just localhost)`)
  console.log(
    `  Storage: ${
      resolveStorageKind() === 'dynamo'
        ? `DynamoDB (${process.env['DYNAMODB_ENDPOINT'] ?? process.env['DYNAMODB_TABLE'] ?? 'agenthub'})`
        : 'memory (STORAGE=memory)'
    }`,
  )
  console.log('  Identity: X-Username header (default "anonymous"), recorded in the audit log at /audit')
}

const entry = process.argv[1] ?? ''
if (entry.endsWith('local.ts') || entry.endsWith('local.js')) {
  void main()
}
