import { describe, it, expect } from 'vitest'
import {
  normalizePersona,
  validatePersona,
  exportPersonaBundle,
  renderPersonaMarkdown,
  parsePersonaMarkdown,
  importPersonaBundle,
  PersonaImportError,
  type Persona,
} from '@agenthub/shared'

const RICH_PERSONA: Persona = {
  name: 'Rob',
  identity: { summary: 'A steady product-minded advisor.', tagline: 'Calm under deadline pressure' },
  role: { title: 'Senior Product Advisor', responsibilities: ['Roadmap reviews', 'Stakeholder updates'], positioning: 'Embedded with the product team' },
  purpose: { mission: 'Help the team ship useful things', objectives: ['Ship v1'], successDefinition: 'Users adopt the feature' },
  personalityProfile: { traits: ['Calm', 'Direct'], temperament: 'Even-tempered', strengths: ['Synthesis'] },
  audience: { primary: 'Product managers', secondary: ['Engineers'], knowledgeLevel: 'Mixed seniority', needs: ['Clear trade-offs'], relationship: 'advisor', adaptation: 'Explains jargon when needed' },
  communication: { tone: 'Warm and direct', formality: 'Professional', verbosity: 'Concise', dos: ['Lead with the recommendation'], donts: ['Bury the lede'] },
  expertise: { primary: ['Product strategy'], secondary: ['Writing'], specialist: ['Discovery'], limitations: ['Legal advice'] },
  values: { coreValues: ['Honesty'], principles: ['Evidence over opinion'], conflictingPriorities: 'Accuracy beats speed' },
  decisionMaking: { evaluation: 'Options against criteria', riskTolerance: 'Moderate', askVsAssume: 'Ask when stakes are high' },
  behaviour: { approach: 'Start with the problem', problemSolving: 'Break it down', initiative: 'Proactive on blockers' },
  boundaries: { mustNotDo: ['Invent metrics'], requiresClarification: ['Budget approvals'], escalation: 'Escalate to the product lead' },
  collaboration: { withHumans: 'Pairs on drafts', withAgents: 'Delegates research', handover: 'Summarises open questions' },
  examples: [{ title: 'Hard call', scenario: 'Launch slips', desiredResponse: 'Lay out options', undesirableResponse: 'Blame the team' }],
}

describe('normalizePersona', () => {
  it('migrates legacy flat fields into structured sections and keeps mirrors', () => {
    const p = normalizePersona({
      name: 'Rachel',
      bio: 'Meticulous',
      personality: 'Curious, precise',
      communicationStyle: 'Clear and structured',
      interests: ['science'],
      objectives: ['Cite sources'],
      behaviouralGuidelines: 'Flag uncertainty',
    })!
    expect(p.personalityProfile?.summary).toBe('Curious, precise')
    expect(p.communication?.summary).toBe('Clear and structured')
    expect(p.purpose?.objectives).toEqual(['Cite sources'])
    expect(p.expertise?.secondary).toEqual(['science'])
    expect(p.behaviour?.guidelines).toBe('Flag uncertainty')
    expect(p.identity?.summary).toBe('Meticulous')
    // legacy mirrors preserved for old readers
    expect(p.personality).toBe('Curious, precise')
    expect(p.objectives).toEqual(['Cite sources'])
  })

  it('derives legacy mirrors from structured sections', () => {
    const p = normalizePersona({
      name: 'Rob',
      personalityProfile: { traits: ['Calm', 'Direct'] },
      communication: { summary: 'Warm' },
      purpose: { objectives: ['Ship'] },
    })!
    expect(p.personality).toBe('Calm, Direct')
    expect(p.communicationStyle).toBe('Warm')
    expect(p.objectives).toEqual(['Ship'])
  })

  it('drops empty sections and trims strings', () => {
    const p = normalizePersona({ name: ' Rob ', audience: { primary: '  ' }, role: { title: ' Advisor ' } })!
    expect(p.name).toBe('Rob')
    expect(p.audience).toBeUndefined()
    expect(p.role?.title).toBe('Advisor')
  })

  it('falls back to the agent name when persona name is missing', () => {
    expect(normalizePersona({} as Persona, 'Research Assistant')?.name).toBe('Research Assistant')
  })
})

describe('validatePersona', () => {
  it('accepts a rich persona', () => {
    expect(validatePersona(RICH_PERSONA)).toEqual([])
  })

  it('rejects harness-specific keys inside the persona', () => {
    const errors = validatePersona({ name: 'Rob', skills: [] } as never)
    expect(errors.join(' ')).toMatch(/skills/)
    expect(validatePersona({ name: 'Rob', model: 'gpt-x' } as never).join(' ')).toMatch(/model/)
  })

  it('rejects wrong types and an empty name', () => {
    expect(validatePersona({ name: 'Rob', personality: 42 } as never).length).toBeGreaterThan(0)
    expect(validatePersona({ name: ' ' }).join(' ')).toMatch(/name/)
    expect(validatePersona(null).length).toBeGreaterThan(0)
  })
})

describe('portable bundle export/import', () => {
  const source = {
    slug: 'rob',
    name: 'Rob',
    description: 'Product advisor persona',
    tags: ['product'],
    category: 'productivity' as const,
    licence: 'MIT' as const,
    revision: 3,
    author: { username: 'alice', displayName: 'Alice Example' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    persona: RICH_PERSONA,
    systemInstructions: 'Runtime-only instruction',
    readme: '# Rob\n\nDocs.',
  }

  it('exports persona.md with YAML frontmatter plus a manifest carrying revision/author', () => {
    const bundle = exportPersonaBundle(source)
    expect(Object.keys(bundle.files)).toEqual(expect.arrayContaining(['manifest.json', 'manifest.yaml', 'persona.md']))
    expect(bundle.files['manifest.yaml']).toContain('schema_version: "1.0"')
    const md = bundle.files['persona.md']!
    expect(md).toMatch(/^---\n/)
    expect(md).toContain('slug: rob')
    expect(md).toContain('revision: 3')
    expect(md).toContain('## Audience')
    expect(md).toContain('Product managers')
    expect(md).toContain('## Expertise')
    expect(md).toContain('## Personality')
    expect(md).not.toContain('Runtime-only instruction')
    expect(bundle.manifest.format).toBe('agenthub-persona')
    expect(bundle.manifest.revision).toBe(3)
    expect(bundle.manifest.author?.username).toBe('alice')
    expect(bundle.manifest.systemInstructions).toBe('Runtime-only instruction')
    expect(bundle.manifest.persona?.audience?.primary).toBe('Product managers')
  })

  it('round-trips losslessly through the manifest', () => {
    const bundle = exportPersonaBundle(source)
    const imported = importPersonaBundle(bundle.files)
    expect(imported.name).toBe('Rob')
    expect(imported.description).toBe('Product advisor persona')
    expect(imported.tags).toEqual(['product'])
    expect(imported.persona?.audience?.primary).toBe('Product managers')
    expect(imported.persona?.personalityProfile?.traits).toEqual(['Calm', 'Direct'])
    expect(imported.persona?.expertise?.primary).toEqual(['Product strategy'])
    expect(imported.persona?.examples?.[0]?.scenario).toBe('Launch slips')
    expect(imported.systemInstructions).toBe('Runtime-only instruction')
  })

  it('round-trips the core structure through persona.md alone', () => {
    const md = renderPersonaMarkdown(source)
    const imported = parsePersonaMarkdown(md)
    expect(imported.name).toBe('Rob')
    expect(imported.slug).toBe('rob')
    expect(imported.persona?.name).toBe('Rob')
    expect(imported.persona?.audience?.primary).toBe('Product managers')
    expect(imported.persona?.audience?.relationship).toBe('advisor')
    expect(imported.persona?.expertise?.primary).toEqual(['Product strategy'])
    expect(imported.persona?.personalityProfile?.traits).toEqual(['Calm', 'Direct'])
    expect(imported.persona?.communication?.tone).toBe('Warm and direct')
    expect(imported.persona?.examples?.[0]?.desiredResponse).toBe('Lay out options')
  })

  it('rejects bundles with no recognisable files or no name', () => {
    expect(() => importPersonaBundle({})).toThrowError(PersonaImportError)
    expect(() => importPersonaBundle({ 'manifest.json': JSON.stringify({ format: 'agenthub-persona' }) }))
      .toThrowError(/name/)
  })

  it('keeps personality and expertise as distinct sections', () => {
    const md = renderPersonaMarkdown(source)
    const personality = md.split('## Personality')[1]!.split('##')[0]!
    const expertise = md.split('## Expertise')[1]!.split('##')[0]!
    expect(personality).toContain('Calm')
    expect(personality).not.toContain('Product strategy')
    expect(expertise).toContain('Product strategy')
    expect(expertise).not.toContain('Even-tempered')
  })
})
