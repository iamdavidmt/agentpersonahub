import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const SEMVER_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/
const CONVENTIONAL_HEADER_RE = /^([a-zA-Z0-9_+-]+)(?:\([^)]+\))?(!)?:\s*.+$/
const BREAKING_FOOTER_RE = /^BREAKING[ -]CHANGE:\s/m

/** Parse a `vX.Y.Z[-pre]` tag into numeric semver parts, or `null` if invalid. */
export function parseSemverTag(tag) {
  const match = tag.trim().match(SEMVER_TAG_RE)
  if (!match) return null
  return {
    tag: tag.trim(),
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  }
}

function comparePrerelease(a, b) {
  const partsA = a.split('.')
  const partsB = b.split('.')
  const len = Math.max(partsA.length, partsB.length)
  for (let i = 0; i < len; i++) {
    const segA = partsA[i]
    const segB = partsB[i]
    if (segA === undefined) return -1
    if (segB === undefined) return 1
    const numA = /^\d+$/.test(segA) ? Number(segA) : null
    const numB = /^\d+$/.test(segB) ? Number(segB) : null
    if (numA !== null && numB !== null && numA !== numB) return numA - numB
    if (numA !== null && numB === null) return -1
    if (numA === null && numB !== null) return 1
    if (segA !== segB) return segA < segB ? -1 : 1
  }
  return 0
}

/** Compare two parsed semver tags according to SemVer 2.0.0 precedence. */
export function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  if (a.patch !== b.patch) return a.patch - b.patch
  if (a.prerelease === b.prerelease) return 0
  if (a.prerelease === null) return 1
  if (b.prerelease === null) return -1
  return comparePrerelease(a.prerelease, b.prerelease)
}

/** Pick the highest SemVer `v*` tag from a list of tag names, or `null`. */
export function pickLatestSemverTag(tags) {
  const parsed = tags.map(parseSemverTag).filter(Boolean)
  if (parsed.length === 0) return null
  parsed.sort(compareSemver)
  return parsed[parsed.length - 1]
}

/** Determine `'major' | 'minor' | 'patch'` from Conventional Commits since the last tag. */
export function detectBump(commits) {
  let bump = 'patch'

  for (const { subject, body } of commits) {
    if (BREAKING_FOOTER_RE.test(body)) return 'major'

    const headers = [subject]
    if (subject.startsWith('Merge pull request #')) {
      const prTitle = body.split(/\r?\n/).find((line) => line.trim().length > 0)
      if (prTitle) headers.push(prTitle.trim())
    }

    for (const header of headers) {
      const match = header.match(CONVENTIONAL_HEADER_RE)
      if (!match) continue
      if (match[2] === '!') return 'major'
      if (match[1].toLowerCase() === 'feat') bump = 'minor'
    }
  }

  return bump
}

/** Apply a `'major' | 'minor' | 'patch'` bump to the previous parsed tag (or `null`). */
export function bumpVersion(latest, bump) {
  if (!latest) {
    if (bump === 'major') return 'v1.0.0'
    if (bump === 'minor') return 'v0.1.0'
    return 'v0.0.1'
  }
  if (latest.prerelease !== null) {
    if (bump === 'major') return `v${latest.major + 1}.0.0`
    return `v${latest.major}.${latest.minor}.${latest.patch}`
  }
  if (bump === 'major') return `v${latest.major + 1}.0.0`
  if (bump === 'minor') return `v${latest.major}.${latest.minor + 1}.0`
  return `v${latest.major}.${latest.minor}.${latest.patch + 1}`
}

function formatOutputs(parsed) {
  return {
    tag: parsed.tag,
    version: `${parsed.major}.${parsed.minor}.${parsed.patch}`,
    major_minor: `${parsed.major}.${parsed.minor}`,
  }
}

function runGit(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

/** Compute the release tag outputs for `HEAD` in the given repository directory. */
export function resolveNextRelease(cwd = process.cwd()) {
  const headTags = runGit(cwd, ['tag', '--points-at', 'HEAD', 'v*'])
    .split(/\r?\n/)
    .filter(Boolean)
  const existingOnHead = pickLatestSemverTag(headTags)
  if (existingOnHead) return formatOutputs(existingOnHead)

  const reachableTags = runGit(cwd, ['tag', '--merged', 'HEAD', '--list', 'v*'])
    .split(/\r?\n/)
    .filter(Boolean)
  const latest = pickLatestSemverTag(reachableTags)

  const range = latest ? `${latest.tag}..HEAD` : 'HEAD'
  const rawLog = runGit(cwd, ['log', range, '-z', '--format=%s%x1f%b'])
  const commits = rawLog
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const sep = entry.indexOf('\x1f')
      return sep === -1
        ? { subject: entry.trim(), body: '' }
        : { subject: entry.slice(0, sep).trim(), body: entry.slice(sep + 1).trim() }
    })

  const nextTag = bumpVersion(latest, detectBump(commits))
  return formatOutputs(parseSemverTag(nextTag))
}

function main() {
  const outputs = resolveNextRelease(process.cwd())
  const lines = [
    `tag=${outputs.tag}`,
    `version=${outputs.version}`,
    `major_minor=${outputs.major_minor}`,
  ]
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8')
  }
  console.log(lines.join('\n'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
