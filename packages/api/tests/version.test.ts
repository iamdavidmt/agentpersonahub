import { describe, it, expect, vi, afterEach } from 'vitest'
import { resolveAppVersion, resolveDeployment } from '../src/version.js'
import { createApp } from '../src/app.js'

describe('resolveAppVersion', () => {
  it('uses AGENTPERSONAHUB_VERSION, stripping a leading v', () => {
    expect(resolveAppVersion({ AGENTPERSONAHUB_VERSION: 'v1.2.3' }, '0.0.1')).toBe('1.2.3')
    expect(resolveAppVersion({ AGENTPERSONAHUB_VERSION: '1.2.3' }, '0.0.1')).toBe('1.2.3')
    expect(resolveAppVersion({ AGENTPERSONAHUB_VERSION: ' v0.1.0-rc.1 ' }, '0.0.1')).toBe('0.1.0-rc.1')
  })

  it('shortens full commit SHAs to sha-<short>', () => {
    const sha = '0123456789abcdef0123456789abcdef01234567'
    expect(resolveAppVersion({ AGENTPERSONAHUB_VERSION: `sha-${sha}` }, '0.0.1')).toBe('sha-0123456')
    expect(resolveAppVersion({ AGENTPERSONAHUB_VERSION: sha }, '0.0.1')).toBe('sha-0123456')
  })

  it('falls back when unset or empty', () => {
    expect(resolveAppVersion({}, '0.0.1')).toBe('0.0.1')
    expect(resolveAppVersion({ AGENTPERSONAHUB_VERSION: '  ' }, '0.0.1')).toBe('0.0.1')
    expect(resolveAppVersion({ AGENTPERSONAHUB_VERSION: undefined }, '0.0.1')).toBe('0.0.1')
  })
})

describe('resolveDeployment', () => {
  it('accepts the known deployment modes', () => {
    expect(resolveDeployment({ AGENTPERSONAHUB_DEPLOYMENT: 'single' })).toBe('single')
    expect(resolveDeployment({ AGENTPERSONAHUB_DEPLOYMENT: 'compose' })).toBe('compose')
    expect(resolveDeployment({ AGENTPERSONAHUB_DEPLOYMENT: 'host' })).toBe('host')
  })

  it('defaults to host for unset/unknown values', () => {
    expect(resolveDeployment({})).toBe('host')
    expect(resolveDeployment({ AGENTPERSONAHUB_DEPLOYMENT: 'kubernetes' })).toBe('host')
    expect(resolveDeployment({ AGENTPERSONAHUB_DEPLOYMENT: ' Single ' })).toBe('single')
  })
})

describe('version endpoints', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('GET /version reports the resolved version and deployment (#37)', async () => {
    vi.stubEnv('AGENTPERSONAHUB_VERSION', 'v9.9.9')
    vi.stubEnv('AGENTPERSONAHUB_DEPLOYMENT', 'single')
    const app = createApp()
    const res = await app.request('/version')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ version: '9.9.9', deployment: 'single' })
  })

  it('GET / and GET /health carry the resolved version (no hardcoded 0.0.1)', async () => {
    vi.stubEnv('AGENTPERSONAHUB_VERSION', 'v9.9.9')
    const app = createApp()

    const root = await app.request('/')
    expect(((await root.json()) as { version: string }).version).toBe('9.9.9')

    const health = await app.request('/health')
    expect(await health.json()).toEqual({ status: 'ok', version: '9.9.9' })
  })

  it('defaults to host deployment without env markers', async () => {
    const app = createApp()
    const res = await app.request('/version')
    const body = (await res.json()) as { version: string; deployment: string }
    expect(body.deployment).toBe('host')
    expect(typeof body.version).toBe('string')
    expect(body.version.length).toBeGreaterThan(0)
  })
})
