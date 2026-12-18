import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  parseSemverTag,
  pickLatestSemverTag,
  detectBump,
  bumpVersion,
  resolveNextRelease,
} from './next-release-tag.mjs'

describe('parseSemverTag', () => {
  it('parses stable and prerelease v-prefixed tags', () => {
    assert.deepEqual(parseSemverTag('v0.1.0'), {
      tag: 'v0.1.0',
      major: 0,
      minor: 1,
      patch: 0,
      prerelease: null,
    })
    assert.deepEqual(parseSemverTag('v1.2.3-rc.1'), {
      tag: 'v1.2.3-rc.1',
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: 'rc.1',
    })
    assert.equal(parseSemverTag('0.1.0'), null)
    assert.equal(parseSemverTag('v1.2'), null)
  })
})

describe('pickLatestSemverTag', () => {
  it('ranks stable tags above prereleases and compares numerically', () => {
    const latest = pickLatestSemverTag(['v0.1.0-rc.1', 'v0.1.0', 'v0.2.0', 'v0.10.0', 'v0.9.5'])
    assert.equal(latest?.tag, 'v0.10.0')

    const stableOverRc = pickLatestSemverTag(['v0.1.0-rc.1', 'v0.1.0'])
    assert.equal(stableOverRc?.tag, 'v0.1.0')
  })

  it('returns null when no semver tags exist', () => {
    assert.equal(pickLatestSemverTag(['notes', 'latest']), null)
  })
})

describe('detectBump', () => {
  it('returns patch for fix, chore, refactor, docs+test, and non-conventional commits', () => {
    assert.equal(
      detectBump([
        { subject: 'fix(web): restore sort', body: '' },
        { subject: 'chore(deps): bump eslint', body: 'update-type: version-update:semver-major' },
        { subject: 'docs+test: clarify wording', body: '' },
        { subject: 'Merge pull request #55 from user/branch', body: 'Fix header handling' },
      ]),
      'patch',
    )
  })

  it('returns minor when any commit or PR merge title is feat', () => {
    assert.equal(
      detectBump([
        { subject: 'fix: minor bug', body: '' },
        { subject: 'feat(web): add modal', body: '' },
      ]),
      'minor',
    )
    assert.equal(
      detectBump([
        { subject: 'Merge pull request #53 from user/branch', body: 'feat(web): remove nav links' },
      ]),
      'minor',
    )
  })

  it('returns major on !: header or BREAKING CHANGE footer', () => {
    assert.equal(
      detectBump([
        { subject: 'feat: add feature', body: '' },
        { subject: 'refactor(api)!: change response shape', body: '' },
      ]),
      'major',
    )
    assert.equal(
      detectBump([
        { subject: 'feat: new auth', body: 'Some details\n\nBREAKING CHANGE: drops legacy header' },
      ]),
      'major',
    )
    assert.equal(
      detectBump([
        { subject: 'Merge pull request #99 from user/branch', body: 'feat!: breaking change' },
      ]),
      'major',
    )
  })
})

describe('bumpVersion', () => {
  it('bumps from existing stable semver tags', () => {
    const base = parseSemverTag('v0.1.0')
    assert.equal(bumpVersion(base, 'patch'), 'v0.1.1')
    assert.equal(bumpVersion(base, 'minor'), 'v0.2.0')
    assert.equal(bumpVersion(base, 'major'), 'v1.0.0')
  })

  it('graduates prereleases and initializes when no tags exist', () => {
    assert.equal(bumpVersion(parseSemverTag('v0.2.0-rc.1'), 'patch'), 'v0.2.0')
    assert.equal(bumpVersion(parseSemverTag('v0.2.0-rc.1'), 'major'), 'v1.0.0')
    assert.equal(bumpVersion(null, 'patch'), 'v0.0.1')
    assert.equal(bumpVersion(null, 'minor'), 'v0.1.0')
    assert.equal(bumpVersion(null, 'major'), 'v1.0.0')
  })
})

describe('resolveNextRelease (git integration)', () => {
  it('computes next tag from reachable v* tags and reuses tag already on HEAD', () => {
    const dir = mkdtempSync(join(tmpdir(), 'next-release-tag-'))
    const git = (...args) =>
      execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()

    try {
      git('init')
      git('config', 'user.email', 'test@example.com')
      git('config', 'user.name', 'Test')

      git('commit', '--allow-empty', '-m', 'chore: init')
      git('tag', 'v0.1.0-rc.1')
      git('commit', '--allow-empty', '-m', 'fix: rc bug')
      git('tag', 'v0.1.0')

      // Re-run on tagged HEAD reuses existing tag
      assert.deepEqual(resolveNextRelease(dir), {
        tag: 'v0.1.0',
        version: '0.1.0',
        major_minor: '0.1',
      })

      // Patch commit -> v0.1.1
      git('commit', '--allow-empty', '-m', 'fix: bug')
      assert.deepEqual(resolveNextRelease(dir), {
        tag: 'v0.1.1',
        version: '0.1.1',
        major_minor: '0.1',
      })

      // Feat commit -> v0.2.0
      git('commit', '--allow-empty', '-m', 'feat(api): endpoint')
      assert.deepEqual(resolveNextRelease(dir), {
        tag: 'v0.2.0',
        version: '0.2.0',
        major_minor: '0.2',
      })

      // Breaking commit -> v1.0.0
      git('commit', '--allow-empty', '-m', 'feat!: breaking')
      assert.deepEqual(resolveNextRelease(dir), {
        tag: 'v1.0.0',
        version: '1.0.0',
        major_minor: '1.0',
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
