import { describe, it, expect } from 'vitest'
import {
  canonicalSkillFiles,
  exportSkillBundle,
  importSkillBundle,
  isAllowedSkillFilePath,
  normalizeSkillFilePath,
  parseSkillFrontmatter,
  SkillImportError,
  validateSkillFiles,
  validateSkillFrontmatter,
  zipStore,
} from '@agenthub/shared'

describe('skill package model + validation (Phase 1)', () => {
  it('accepts arbitrary nested safe relative paths and normalizes leading ./', () => {
    expect(normalizeSkillFilePath(' ./assets/images/logo.png ')).toBe('assets/images/logo.png')
    expect(isAllowedSkillFilePath('README.md')).toBe(true)
    expect(isAllowedSkillFilePath('assets/images/logo.png')).toBe(true)
    expect(isAllowedSkillFilePath('templates/v1/prompt.txt')).toBe(true)
    expect(isAllowedSkillFilePath('./docs/guide.md')).toBe(true)
  })

  it('rejects traversal, absolute paths, backslashes, null bytes, drive letters, and reserved entrypoints', () => {
    for (const bad of [
      '',
      '   ',
      '/etc/passwd',
      '../secret.txt',
      'references/../../secret.txt',
      'scripts\\run.sh',
      'C:\\temp\\file.txt',
      'C:file.txt',
      'a//b.txt',
      'a/./b.txt',
      'dir/',
      'a\0b.txt',
      'SKILL.md',
      'skill.md',
      'manifest.json',
    ]) {
      expect(isAllowedSkillFilePath(bad), `expected "${bad}" to be rejected`).toBe(false)
    }
  })

  it('rejects duplicate normalized paths', () => {
    const errors = validateSkillFiles([
      { path: 'docs/guide.md', content: 'one' },
      { path: './docs/guide.md', content: 'two' },
    ])
    expect(errors.some((e) => e.message.includes('Duplicate file path'))).toBe(true)
  })

  it('enriches text and binary files with metadata (mimeType, size, hash, encoding)', () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const base64 = Buffer.from(pngBytes).toString('base64')
    const files = canonicalSkillFiles([
      { path: 'assets/logo.png', content: base64, encoding: 'base64' },
      { path: 'references/guide.md', content: '# Hello' },
    ])!
    expect(files).toHaveLength(2)
    expect(files[0]).toMatchObject({
      path: 'assets/logo.png',
      encoding: 'base64',
      mimeType: 'image/png',
      size: pngBytes.length,
    })
    expect(files[0]!.hash).toMatch(/^crc32:[0-9a-f]{8}$/)
    expect(files[1]).toMatchObject({
      path: 'references/guide.md',
      encoding: 'utf8',
      mimeType: 'text/markdown; charset=utf-8',
      size: 7,
    })
  })

  it('rejects invalid base64 content when encoding is base64', () => {
    const errors = validateSkillFiles([
      { path: 'assets/bin.dat', content: 'not!valid!base64', encoding: 'base64' },
    ])
    expect(errors.some((e) => e.message.includes('invalid base64'))).toBe(true)
  })

  it('enforces configurable file count, per-file size, and total size limits', () => {
    expect(
      validateSkillFiles(
        [
          { path: 'a.txt', content: '1' },
          { path: 'b.txt', content: '2' },
        ],
        { maxFiles: 1 },
      )[0]?.message,
    ).toContain('at most 1 package files')

    expect(
      validateSkillFiles([{ path: 'a.txt', content: '123456' }], { maxFileBytes: 4 })[0]?.message,
    ).toContain('exceeds the 4 byte limit')

    expect(
      validateSkillFiles(
        [
          { path: 'a.txt', content: '123' },
          { path: 'b.txt', content: '456' },
        ],
        { maxTotalBytes: 5 },
      )[0]?.message,
    ).toContain('Total package file size exceeds the 5 byte limit')
  })

  it('validates SKILL.md frontmatter and preserves optional/unknown fields', () => {
    const md = [
      '---',
      'name: "agent-skill"',
      'description: "Performs analysis"',
      'license: "Apache-2.0"',
      'compatibility: "Requires python3"',
      'allowed-tools: "Bash(python3:*) Read"',
      'metadata:',
      '  author: "alice"',
      '  version: "1.2"',
      '---',
      '',
      'Follow the steps.',
    ].join('\n')

    const parsed = parseSkillFrontmatter(md)
    expect(validateSkillFrontmatter(parsed.data)).toEqual([])
    expect(parsed.data['allowed-tools']).toBe('Bash(python3:*) Read')
    expect(parsed.data['metadata']).toEqual({ author: 'alice', version: '1.2' })

    const missingErrors = validateSkillFrontmatter({ name: '' })
    expect(missingErrors).toHaveLength(2)

    const imported = importSkillBundle({ 'SKILL.md': md })
    expect(imported.name).toBe('agent-skill')
    expect(imported.licence).toBe('Apache-2.0')
    expect(imported.compatibilityNotes).toBe('Requires python3')
    expect(imported.frontmatter).toEqual({
      'allowed-tools': 'Bash(python3:*) Read',
      metadata: { author: 'alice', version: '1.2' },
    })

    const reExported = exportSkillBundle(imported)
    expect(reExported.files['SKILL.md']).toContain('allowed-tools: "Bash(python3:*) Read"')
    expect(reExported.files['SKILL.md']).toContain('author: "alice"')
  })

  it('round-trips nested and binary files through exportSkillBundle, importSkillBundle, and zipStore', () => {
    const rawBin = new Uint8Array([0, 1, 2, 255, 254, 137, 80, 78, 71])
    const base64 = Buffer.from(rawBin).toString('base64')
    const bundle = exportSkillBundle({
      name: 'Media Skill',
      description: 'Includes binary assets',
      instructions: 'See assets/sub/icon.png',
      files: [
        { path: 'assets/sub/icon.png', content: base64, encoding: 'base64' },
        { path: 'docs/nested/readme.md', content: '# Nested' },
      ],
    })

    expect(bundle.manifest.formatVersion).toBe(2)
    expect(bundle.binaryFiles['assets/sub/icon.png']).toEqual(rawBin)

    const zipBytes = zipStore(bundle.binaryFiles)
    expect(zipBytes.length).toBeGreaterThan(50)

    const importedFromJson = importSkillBundle(bundle.files)
    expect(importedFromJson.files).toHaveLength(2)
    expect(importedFromJson.files![0]).toMatchObject({
      path: 'assets/sub/icon.png',
      content: base64,
      encoding: 'base64',
      size: rawBin.length,
    })

    const importedFromBin = importSkillBundle(bundle.binaryFiles)
    expect(importedFromBin.files![0]).toMatchObject({
      path: 'assets/sub/icon.png',
      content: base64,
      encoding: 'base64',
    })
    expect(importedFromBin.files![1]).toMatchObject({
      path: 'docs/nested/readme.md',
      content: '# Nested',
      encoding: 'utf8',
    })
  })

  it('throws SkillImportError on unsafe paths during import', () => {
    expect(() =>
      importSkillBundle({
        'SKILL.md': '---\nname: "x"\ndescription: "y"\n---\n',
        '../escape.txt': 'bad',
      }),
    ).toThrow(SkillImportError)
  })
})
