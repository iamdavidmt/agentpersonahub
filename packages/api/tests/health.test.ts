import { describe, it, expect } from 'vitest'
import { app } from '../src/app.js'

describe('GET /health', () => {
  it('returns ok status and the running version (#37)', async () => {
    const res = await app.request('/health')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { status: string; version: string }
    expect(body.status).toBe('ok')
    expect(typeof body.version).toBe('string')
    expect(body.version.length).toBeGreaterThan(0)
  })
})
