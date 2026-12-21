import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../../src/app.js'
import { createSeededRegistry, InMemoryRegistry } from '../../src/store/registry.js'

const INDEX_HTML = '<!doctype html><html><body><div id="app">SPA</div></body></html>'
const ASSET_JS = "console.log('asset')\n"
const SECRET = 'top-secret-outside-dist'

let root: string
let webDistDir: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'agentpersonahub-static-'))
  webDistDir = join(root, 'dist')
  await mkdir(join(webDistDir, 'assets'), { recursive: true })
  await writeFile(join(webDistDir, 'index.html'), INDEX_HTML)
  await writeFile(join(webDistDir, 'assets', 'app.js'), ASSET_JS)
  await writeFile(join(root, 'secret.txt'), SECRET)
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

afterEach(() => {
  delete process.env['WEB_DIST_DIR']
})

async function staticApp() {
  return createApp({ registry: await createSeededRegistry(), webDistDir })
}

describe('single-container static web serving (#22)', () => {
  it('serves the SPA shell at / and for client-side routes', async () => {
    const app = await staticApp()
    for (const path of ['/', '/personas', '/skills', '/skills/alice/web-research', '/audit', '/alice/rob/2']) {
      const res = await app.request(path)
      expect(res.status, path).toBe(200)
      expect(res.headers.get('content-type'), path).toContain('text/html')
      expect(await res.text(), path).toContain('SPA')
    }
  })

  it('serves built assets from the web dist directory', async () => {
    const app = await staticApp()
    const res = await app.request('/assets/app.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('javascript')
    expect(await res.text()).toBe(ASSET_JS)
  })

  it('serves the REST API under /api, including mutations', async () => {
    const app = await staticApp()
    const list = await app.request('/api/personas')
    expect(list.status).toBe(200)
    const agents = await list.json() as Array<{ name: string }>
    expect(agents.map((a) => a.name)).toContain('Research Assistant')

    const created = await app.request('/api/personas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Username': 'ada' },
      body: JSON.stringify({ name: 'Static Mode Persona', description: 'created via /api' }),
    })
    expect(created.status).toBe(201)
    expect(((await created.json()) as { name: string }).name).toBe('Static Mode Persona')
  })

  it('keeps /api collisions API-shaped instead of falling back to the SPA', async () => {
    const app = await staticApp()
    const res = await app.request('/api/skills')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')

    const missing = await app.request('/api/does-not-exist')
    expect(missing.status).toBe(404)
    expect(missing.headers.get('content-type')).toContain('application/json')
    expect(((await missing.json()) as { code: string }).code).toBe('NOT_FOUND')
  })

  it('serves MCP and the root aliases (/mcp, /llms.txt, /health) like the Caddy stack', async () => {
    const app = await staticApp()

    const health = await app.request('/health')
    expect(health.status).toBe(200)
    const healthBody = (await health.json()) as { status: string; version: string }
    expect(healthBody.status).toBe('ok')
    expect(typeof healthBody.version).toBe('string')

    const version = await app.request('/version')
    expect(version.status).toBe(200)
    const versionBody = (await version.json()) as { version: string; deployment: string }
    expect(versionBody.version).toBe(healthBody.version)
    expect(typeof versionBody.deployment).toBe('string')

    const llms = await app.request('/llms.txt')
    expect(llms.status).toBe(200)
    expect(await llms.text()).toContain('http://localhost/llms.txt')

    for (const path of ['/mcp', '/api/mcp']) {
      const res = await app.request(path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      })
      expect(res.status, path).toBe(200)
      expect(await res.text(), path).toContain('list_persona_records')
    }
  })

  it('does not serve files outside the web dist directory', async () => {
    const app = await staticApp()
    for (const path of ['/../secret.txt', '/assets/../../secret.txt', '/%2e%2e%2fsecret.txt']) {
      const res = await app.request(path)
      expect(await res.text(), path).not.toContain(SECRET)
    }
  })

  it('reads WEB_DIST_DIR from the environment when no dir is passed', async () => {
    process.env['WEB_DIST_DIR'] = webDistDir
    const app = createApp({ registry: new InMemoryRegistry() })
    const res = await app.request('/')
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('SPA')
  })

  it('without a web dist dir the API keeps its root-mounted behaviour (host dev)', async () => {
    const app = createApp({ registry: await createSeededRegistry() })
    const root = await app.request('/')
    expect(root.status).toBe(200)
    expect(((await root.json()) as { name: string }).name).toBe('Agent Persona Hub API')

    const agents = await app.request('/personas')
    expect(agents.status).toBe(200)

    const spaRoute = await app.request('/alice/rob/2')
    expect(spaRoute.status).toBe(404)
  })
})
