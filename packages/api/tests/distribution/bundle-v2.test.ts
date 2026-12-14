import { describe, it, expect } from 'vitest'
import {
  exportPersonaBundle,
  parseManifestYaml,
  renderManifestYaml,
  validatePersonaManifest,
  importPersonaBundle,
  zipPersonaBundle,
  opencodeAdapter,
  kiloAdapter,
  openclawAdapter,
  type Persona,
} from '@agenthub/shared'

const RICH: Persona = {
  name: 'Rob',
  identity: { summary: 'A steady product-minded advisor.', tagline: 'Calm under deadline pressure' },
  role: { title: 'Senior Product Advisor', responsibilities: ['Roadmap reviews'] },
  purpose: { mission: 'Help the team ship useful things' },
  personalityProfile: { traits: ['Calm', 'Direct'], temperament: 'Even-tempered' },
  audience: { primary: 'Product managers', relationship: 'advisor' },
  communication: { tone: 'Warm and direct', dos: ['Lead with the recommendation'] },
  expertise: { primary: ['Product strategy'] },
  values: { coreValues: ['Honesty'], principles: ['Evidence over opinion'] },
  decisionMaking: { riskTolerance: 'Moderate' },
  behaviour: { approach: 'Start with the problem' },
  boundaries: { mustNotDo: ['Invent metrics'] },
  collaboration: { withHumans: 'Pairs on drafts' },
  examples: [{ title: 'Hard call', scenario: 'Launch slips', desiredResponse: 'Lay out options' }],
}

const SOURCE = {
  slug: 'rob',
  name: 'Rob',
  description: 'A calm, direct Senior Product Advisor.',
  tags: ['product', 'advisory'],
  category: 'productivity' as const,
  licence: 'MIT' as const,
  revision: 2,
  author: { username: 'localdev' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  persona: RICH,
  systemInstructions: 'RUNTIME SECRET INSTRUCTION',
  supportedRuntimes: ['any'],
  readme: '# Rob docs',
}

describe('canonical manifest.yaml', () => {
  it('exports a schema_version 1.0 manifest and round-trips through the parser', () => {
    const bundle = exportPersonaBundle(SOURCE, 'universal')
    const yaml = bundle.files['manifest.yaml']!
    expect(yaml).toContain('schema_version: "1.0"')
    expect(yaml).toContain('id: rob')
    expect(yaml).toContain('revision: 2')
    expect(yaml).toContain('license: MIT')
    expect(yaml).toContain('entrypoint: persona.md')
    const parsed = parseManifestYaml(yaml)
    expect(parsed.id).toBe('rob')
    expect(parsed.name).toBe('Rob')
    expect(parsed.revision).toBe(2)
    expect(parsed.license).toBe('MIT')
    expect(parsed.metadata.tags).toEqual(['product', 'advisory'])
    expect(parsed.persona.files).toContain('persona/audience.md')
    expect(renderManifestYaml(parsed)).toBe(yaml)
  })

  it('validates manifest schema rules', () => {
    const good = parseManifestYaml(exportPersonaBundle(SOURCE).files['manifest.yaml']!)
    expect(validatePersonaManifest(good)).toEqual([])
    expect(validatePersonaManifest({ ...good, schema_version: '2.0' }).join(' ')).toMatch(/schema_version/)
    expect(validatePersonaManifest({ ...good, id: 'Bad Slug!' }).join(' ')).toMatch(/id/)
    expect(validatePersonaManifest({ ...good, license: 'NOPE' }).join(' ')).toMatch(/license/)
    expect(validatePersonaManifest({ ...good, persona: { entrypoint: 'other.md', files: [] } }).join(' ')).toMatch(/entrypoint/)
    expect(validatePersonaManifest({ ...good, persona: { entrypoint: 'persona.md', files: ['../etc/passwd'] } }).join(' ')).toMatch(/files/)
    expect(validatePersonaManifest({ ...good, name: '' }).join(' ')).toMatch(/name/)
  })
})

describe('universal bundle v2', () => {
  it('contains canonical files, section fragments and both adapters', () => {
    const bundle = exportPersonaBundle(SOURCE, 'universal')
    const keys = Object.keys(bundle.files)
    expect(keys).toEqual(expect.arrayContaining([
      'manifest.yaml', 'manifest.json', 'persona.md',
      'persona/identity.md', 'persona/personality.md', 'persona/audience.md',
      'persona/communication.md', 'persona/principles.md', 'persona/behaviour.md',
      'persona/boundaries.md', 'persona/examples.md',
      'adapters/opencode/rob.md', 'adapters/kilo/rob.md',
      'adapters/openclaw/SOUL.md', 'adapters/openclaw/IDENTITY.md', 'adapters/openclaw/AGENTS.md',
    ]))
    expect(bundle.files['persona/audience.md']).toContain('Product managers')
    expect(bundle.files['persona/identity.md']).toContain('Senior Product Advisor')
    expect(bundle.files['persona/principles.md']).toContain('Evidence over opinion')
    // Canonical files never carry runtime configuration
    expect(bundle.files['persona.md']).not.toContain('RUNTIME SECRET INSTRUCTION')
    // Runtime extras are reported, not silently dropped
    expect(bundle.warnings.join(' ')).toMatch(/systemInstructions/)
    expect(bundle.warnings.join(' ')).toMatch(/supportedRuntimes/)
  })

  it('platform bundles contain only manifest + that adapter', () => {
    const oc = exportPersonaBundle(SOURCE, 'opencode')
    expect(Object.keys(oc.files).sort()).toEqual(['adapters/opencode/rob.md', 'manifest.yaml'])
    const kilo = exportPersonaBundle(SOURCE, 'kilo')
    expect(Object.keys(kilo.files).sort()).toEqual(['adapters/kilo/rob.md', 'manifest.yaml'])

    const claw = exportPersonaBundle(SOURCE, 'openclaw')
    expect(Object.keys(claw.files).sort()).toEqual([
      'adapters/openclaw/AGENTS.md', 'adapters/openclaw/IDENTITY.md', 'adapters/openclaw/SOUL.md', 'manifest.yaml',
    ])
  })

  it('imports from manifest.yaml + persona.md without manifest.json', () => {
    const bundle = exportPersonaBundle(SOURCE, 'universal')
    const files = { 'manifest.yaml': bundle.files['manifest.yaml']!, 'persona.md': bundle.files['persona.md']! }
    const imported = importPersonaBundle(files)
    expect(imported.name).toBe('Rob')
    expect(imported.slug).toBe('rob')
    expect(imported.licence).toBe('MIT')
    expect(imported.tags).toEqual(['product', 'advisory'])
    expect(imported.persona?.audience?.primary).toBe('Product managers')
  })

  it('imports from manifest.yaml + fragment files alone', () => {
    const bundle = exportPersonaBundle(SOURCE, 'universal')
    const files: Record<string, string> = { 'manifest.yaml': bundle.files['manifest.yaml']! }
    for (const [k, v] of Object.entries(bundle.files)) {
      if (k.startsWith('persona/')) files[k] = v
    }
    const imported = importPersonaBundle(files)
    expect(imported.name).toBe('Rob')
    expect(imported.persona?.audience?.primary).toBe('Product managers')
    expect(imported.persona?.personalityProfile?.traits).toEqual(['Calm', 'Direct'])
  })
})

describe('OpenCode adapter', () => {
  it('generates frontmatter with description only — no model/mode/tools/permissions', () => {
    const { files, warnings } = opencodeAdapter.generate(SOURCE)
    const content = files['adapters/opencode/rob.md']!
    expect(content).toMatch(/^---\ndescription:/)
    expect(content).not.toMatch(/\nmodel:/)
    expect(content).not.toMatch(/\nmode:/)
    expect(content).not.toMatch(/\npermissions:/)
    expect(content).not.toMatch(/\ntools:/)
    expect(content).toContain('Product managers')
    expect(content).toContain('Evidence over opinion')
    expect(content).not.toContain('RUNTIME SECRET INSTRUCTION')
    expect(warnings.join(' ')).toMatch(/systemInstructions/)
  })
})

describe('OpenClaw adapter', () => {
  it('generates SOUL/IDENTITY/AGENTS with the documented mappings', () => {
    const { files } = openclawAdapter.generate(SOURCE)
    const identity = files['adapters/openclaw/IDENTITY.md']!
    expect(identity).toContain('- Name: Rob')
    expect(identity).toContain('- Role: Senior Product Advisor')
    expect(identity).toMatch(/- Vibe:/)
    const soul = files['adapters/openclaw/SOUL.md']!
    expect(soul).toContain('Calm')
    expect(soul).toContain('Warm and direct')
    expect(soul).toContain('Evidence over opinion')
    expect(soul).toContain('Invent metrics')
    const agents = files['adapters/openclaw/AGENTS.md']!
    expect(agents).toContain('Help the team ship useful things')
    expect(agents).toContain('Product managers')
    expect(agents).toContain('Moderate')
    // Workspace files that must never be generated/overwritten
    expect(Object.keys(files)).not.toContain('USER.md')
    expect(Object.keys(files)).not.toContain('MEMORY.md')
    expect(Object.keys(files)).not.toContain('BOOTSTRAP.md')
    expect(files['adapters/openclaw/SOUL.md']).not.toContain('RUNTIME SECRET INSTRUCTION')
  })
})

describe('Kilo Code adapter', () => {
  it('generates a .kilo agent file with description-only frontmatter', () => {
    const { files, warnings } = kiloAdapter.generate(SOURCE)
    const content = files['adapters/kilo/rob.md']!
    expect(content).toMatch(/^---\ndescription:/)
    expect(content).not.toMatch(/\nmodel:/)
    expect(content).not.toMatch(/\nmode:/)
    expect(content).not.toMatch(/\npermission:/)
    expect(content).not.toMatch(/\ncolor:/)
    expect(content).toContain('Product managers')
    expect(content).toContain('Evidence over opinion')
    expect(content).not.toContain('RUNTIME SECRET INSTRUCTION')
    expect(warnings.join(' ')).toMatch(/systemInstructions/)
  })
})

describe('zip bundle', () => {
  it('produces a valid store-method zip with all entries', () => {
    const bundle = exportPersonaBundle(SOURCE, 'universal')
    const zip = zipPersonaBundle(bundle.files)
    expect(Buffer.from(zip.slice(0, 4)).toString('latin1')).toBe('PK\x03\x04')
    // Walk local file headers and collect names
    const names: string[] = []
    let offset = 0
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    while (offset < zip.length && view.getUint32(offset, true) === 0x04034b50) {
      const nameLen = view.getUint16(offset + 26, true)
      const extraLen = view.getUint16(offset + 28, true)
      const compressedSize = view.getUint32(offset + 18, true)
      names.push(new TextDecoder().decode(zip.slice(offset + 30, offset + 30 + nameLen)))
      offset += 30 + nameLen + extraLen + compressedSize
    }
    expect(names).toContain('manifest.yaml')
    expect(names).toContain('adapters/opencode/rob.md')
    expect(names).toContain('persona/audience.md')
    // End of central directory record present at the end
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50)
  })
})
