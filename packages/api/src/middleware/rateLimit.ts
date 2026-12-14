import type { Context, Next } from 'hono'

/**
 * Per-caller fixed-window rate limiting (in-memory).
 *
 * Two buckets: a general API bucket and a stricter bucket for persona
 * distribution reads (MCP endpoint + persona export), which are the
 * bulk-read surfaces. Keyed by the caller's self-declared username when
 * present (identityMiddleware runs first in app.ts), else by client IP.
 *
 * Storage is in-memory per process: correct for the single-instance local
 * and Lambda-per-concurrency model we run today, but limits are per
 * instance — a shared Dynamo counter would be needed for strict global
 * limits across many instances (see docs/persona-spec.md §7).
 * Tunable via RATE_LIMIT_WINDOW_MS / RATE_LIMIT_MAX /
 * RATE_LIMIT_DISTRIBUTION_MAX.
 */

export interface RateLimitOptions {
  windowMs: number
  max: number
  distributionMax: number
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function rateLimitOptionsFromEnv(): RateLimitOptions {
  return {
    windowMs: envInt('RATE_LIMIT_WINDOW_MS', 60_000),
    max: envInt('RATE_LIMIT_MAX', 600),
    distributionMax: envInt('RATE_LIMIT_DISTRIBUTION_MAX', 120),
  }
}

function clientKey(c: Context): string {
  const username = (c.get('username') as string | undefined) ?? c.req.header('x-username')?.trim()
  if (username) return `username:${username}`
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
  if (forwarded) return `ip:${forwarded}`
  const realIp = c.req.header('x-real-ip')?.trim()
  return `ip:${realIp ?? 'unknown'}`
}

export function isDistributionPath(path: string): boolean {
  return path === '/mcp' || path.includes('/persona/export')
}

export function createRateLimitMiddleware(opts: RateLimitOptions = rateLimitOptionsFromEnv()) {
  const buckets = new Map<string, { count: number; resetAt: number }>()

  return async (c: Context, next: Next): Promise<void | Response> => {
    if (c.req.path === '/health') {
      await next()
      return
    }
    const distribution = isDistributionPath(c.req.path)
    const limit = distribution ? opts.distributionMax : opts.max
    const key = `${distribution ? 'dist' : 'api'}:${clientKey(c)}`
    const now = Date.now()

    if (buckets.size > 1000) {
      for (const [k, v] of buckets) {
        if (now >= v.resetAt) buckets.delete(k)
      }
    }

    let bucket = buckets.get(key)
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + opts.windowMs }
      buckets.set(key, bucket)
    }
    bucket.count++

    if (bucket.count > limit) {
      c.header('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))))
      return c.json(
        { code: 'RATE_LIMITED', message: 'Too many requests. Please retry after the window resets.' },
        429,
      )
    }
    await next()
  }
}
