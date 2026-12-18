import { readFileSync } from 'node:fs'
import type { DeploymentMode } from '@agenthub/shared'

/**
 * Running app version + deployment mode (issue #37).
 *
 * Version source of truth is the `v*` release tag: the Docker publish
 * workflow computes the next SemVer tag on `main` pushes and bakes it
 * into the image as AGENTPERSONAHUB_VERSION (or `sha-<commit>` on PR
 * builds). Source/host builds have no build arg and fall back to this
 * package's version. The value is resolved per call so tests (and local
 * overrides) can stub the env.
 */
export const VERSION_ENV = 'AGENTPERSONAHUB_VERSION'
export const DEPLOYMENT_ENV = 'AGENTPERSONAHUB_DEPLOYMENT'

const FALLBACK_VERSION = '0.0.1'

function packageVersion(): string {
  // packages/api/package.json sits one level above both src/ (tsx dev) and
  // dist/ (built/deployed). Bundled Lambda output has no sibling
  // package.json — the fallback covers it.
  try {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    const parsed = JSON.parse(raw) as { version?: unknown }
    return typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version : FALLBACK_VERSION
  } catch {
    return FALLBACK_VERSION
  }
}

const PACKAGE_VERSION = packageVersion()

/** Normalize a raw version string: trim, strip a leading `v`, shorten SHAs. */
export function normalizeAppVersion(raw: string): string {
  const trimmed = raw.trim()
  const sha = trimmed.match(/^(?:sha-)?([0-9a-f]{40})$/i)
  if (sha) return `sha-${sha[1]!.slice(0, 7).toLowerCase()}`
  return trimmed.replace(/^v(?=\d)/, '')
}

export function resolveAppVersion(
  env: Record<string, string | undefined> = process.env,
  fallback: string = PACKAGE_VERSION,
): string {
  const raw = env[VERSION_ENV]?.trim()
  return raw ? normalizeAppVersion(raw) : normalizeAppVersion(fallback)
}

export function resolveDeployment(
  env: Record<string, string | undefined> = process.env,
): DeploymentMode {
  const raw = env[DEPLOYMENT_ENV]?.trim().toLowerCase()
  return raw === 'single' || raw === 'compose' ? raw : 'host'
}
