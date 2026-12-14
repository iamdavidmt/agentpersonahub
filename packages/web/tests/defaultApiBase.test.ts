import { describe, it, expect, vi, afterEach } from 'vitest'
import { defaultApiBase } from '../src/lib/persona'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('defaultApiBase', () => {
  it('absolutises a relative VITE_API_URL (Docker/Caddy same-origin mode) against the page origin', () => {
    vi.stubEnv('VITE_API_URL', '/api')
    expect(defaultApiBase()).toBe(`${window.location.origin}/api`)
  })

  it('absolutises a relative VITE_API_URL without a leading slash', () => {
    vi.stubEnv('VITE_API_URL', 'api')
    expect(defaultApiBase()).toBe(`${window.location.origin}/api`)
  })

  it('uses an absolute VITE_API_URL as-is, without a trailing slash', () => {
    vi.stubEnv('VITE_API_URL', 'http://localhost:3001/')
    expect(defaultApiBase()).toBe('http://localhost:3001')
  })

  it('falls back to the page hostname on :3001 when VITE_API_URL is unset/empty (host dev)', () => {
    vi.stubEnv('VITE_API_URL', '')
    expect(defaultApiBase()).toBe(`${window.location.protocol}//${window.location.hostname}:3001`)
  })
})
