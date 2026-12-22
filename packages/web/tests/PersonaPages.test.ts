import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import PersonaDetailPage from '../src/pages/PersonaDetailPage.vue'
import SkillDetailPage from '../src/pages/SkillDetailPage.vue'
import PersonasPage from '../src/pages/PersonasPage.vue'
import PersonaNewPage from '../src/pages/PersonaNewPage.vue'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/my-personas', redirect: '/personas?filter=mine' },
    { path: '/personas', component: PersonasPage },
    { path: '/personas/new', component: PersonaNewPage },
    { path: '/:username/:personaSlug/:revisionRef', component: PersonaDetailPage },
    { path: '/:username/:personaSlug', component: PersonaDetailPage },
    { path: '/skills/:username/:skillSlug/:revisionRef', component: SkillDetailPage },
    { path: '/skills/:username/:skillSlug', component: SkillDetailPage },
  ],
})

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = String(url)
    if (path.includes('/versions')) return { ok: true, json: async () => [] }
    if (path.includes('/personas?scope=mine')) return { ok: true, json: async () => [] }
    return {
      ok: true,
      json: async () => ({
        id: 'agent-1', slug: 'rob', ownerId: 'demo-user-alice', username: 'alice',
        name: 'Rob', description: 'Product advisor',
        persona: {
          name: 'Rob',
          audience: { primary: 'Product managers', relationship: 'advisor' },
          expertise: { primary: ['Product strategy'] },
          personalityProfile: { traits: ['Calm'] },
        },
        tags: ['product'], visibility: 'public', licence: 'MIT', latestVersion: '1.0.0',
        forkCount: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    }
  }))
})

describe('PersonaDetailPage persona', () => {
  it('renders audience, expertise and personality as separate sections', async () => {
    router.push('/alice/rob')
    await router.isReady()
    const wrapper = mount(PersonaDetailPage, { global: { plugins: [router] } })
    await flushPromises()
    const text = wrapper.text()
    expect(text).toContain('Audience')
    expect(text).toContain('Product managers')
    expect(text).toContain('Product strategy')
    expect(text).toContain('Calm')
    // Header meta + section navigation
    expect(text).toContain('@alice')
    expect(text).not.toContain('Private')
    expect(text).toContain('MIT')
    expect(wrapper.find('a[href="#persona-audience"]').exists()).toBe(true)
    // No ownership gate: Edit Persona is offered to any caller
    expect(text).toContain('Edit Persona')
    // Use via MCP is the blue primary action; Download is the secondary file action
    const install = wrapper.find('[data-action="use-via-mcp"]')
    expect(install.exists()).toBe(true)
    await install.trigger('click')
    expect(wrapper.find('[data-install-kind="opencode"]').exists()).toBe(true)
    expect(wrapper.find('[data-install-kind="kilo"]').exists()).toBe(true)
    expect(wrapper.find('[data-install-kind="openclaw"]').exists()).toBe(true)
    expect(wrapper.find('[data-install-kind="generic"]').exists()).toBe(true)
    // File downloads live behind the Download dropdown
    const exportToggle = wrapper.findAll('button').find((b) => b.text().includes('Download'))
    expect(exportToggle).toBeTruthy()
    await exportToggle!.trigger('click')
    expect(wrapper.text()).toContain('Export persona.md')
    expect(wrapper.text()).toContain('Export complete bundle')
    expect(wrapper.text()).toContain('Universal bundle (.zip)')
    expect(wrapper.text()).toContain('OpenCode bundle (.zip)')
    expect(wrapper.text()).toContain('OpenClaw bundle (.zip)')
    expect(wrapper.text()).toContain('Kilo Code bundle (.zip)')
  })

  it('shows the portable source in the Source tab', async () => {
    router.push('/alice/rob')
    await router.isReady()
    const wrapper = mount(PersonaDetailPage, { global: { plugins: [router] } })
    await flushPromises()
    await wrapper.find('[data-view="source"]').trigger('click')
    const text = wrapper.text()
    expect(text).toContain('slug: rob')
    expect(text).toContain('manifest.json')
    // Copy buttons were removed from the Source view; downloads remain
    expect(text).not.toContain('Copy persona.md')
    expect(text).not.toContain('Copy OpenCode install instructions')
    expect(text).not.toContain('Copy Kilo install instructions')
    expect(text).toContain('Download persona.md')
    // File inspector (tree grouped by folder); no version selector (publishing was removed)
    expect(wrapper.findAll('button').some((b) => b.text().trim() === 'rob.md')).toBe(true)
    expect(text).toContain('adapters/opencode/')
    expect(text).toContain('adapters/openclaw/')
    expect(text).toContain('persona/')
    expect(wrapper.find('[data-testid="export-version"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="export-state"]').text()).toContain('Exporting current revision')
    expect(wrapper.find('[data-action="copy-opencode-install"]').exists()).toBe(false)
    expect(wrapper.find('[data-action="copy-openclaw-install"]').exists()).toBe(false)
    expect(wrapper.find('[data-action="copy-kilo-install"]').exists()).toBe(false)
    // Switching to Source updates the URL (?view=source), Profile clears it
    await flushPromises()
    expect(router.currentRoute.value.query['view']).toBe('source')
  })

  it('offers Edit Persona linking to the editor', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = String(url)
      if (path.includes('/versions')) return { ok: true, json: async () => [] }
      return {
        ok: true,
        json: async () => ({
          id: 'agent-1', slug: 'rob', ownerId: 'local-user', username: 'localdev',
          name: 'Rob', description: 'Product advisor',
          persona: { name: 'Rob', audience: { primary: 'PMs' } },
          tags: [], visibility: 'private', forkCount: 0,
          createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      }
    }))
    router.push('/localdev/rob')
    await router.isReady()
    const wrapper = mount(PersonaDetailPage, { global: { plugins: [router] } })
    await flushPromises()
    const edit = wrapper.findAll('a').find((a) => a.text().includes('Edit Persona'))
    expect(edit).toBeTruthy()
    expect(edit!.attributes('href')).toBe('/localdev/rob/edit')
    expect(wrapper.text()).not.toContain('Private')
  })
})

describe('PersonaDetailPage skills', () => {
  it('lists the unified skills (legacy tiers merged) with install instructions and a copy button', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/versions')) return { ok: true, json: async () => [] }
      return {
        ok: true,
        json: async () => ({
          id: 'agent-1', slug: 'rob', ownerId: 'demo-user-alice', username: 'alice',
          name: 'Rob', description: 'Product advisor',
          persona: { name: 'Rob', audience: { primary: 'PMs' } },
          requiredSkills: [
            { username: 'alice', slug: 'web-research', name: 'Web Research', version: '1.0.0' },
          ],
          recommendedSkills: [
            { username: 'alice', slug: 'code-review', name: 'Code Review' },
          ],
          optionalSkills: [
            { slug: 'summarize', name: 'Summarize' },
          ],
          tags: [], visibility: 'public', licence: 'MIT', latestVersion: '1.0.0',
          forkCount: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      }
    }))
    router.push('/alice/rob')
    await router.isReady()
    const wrapper = mount(PersonaDetailPage, { global: { plugins: [router] } })
    await flushPromises()
    const text = wrapper.text()
    expect(text).toContain('Skills this persona uses')
    expect(text).not.toContain('Required skills')
    expect(text).not.toContain('Recommended skills')
    expect(text).not.toContain('Optional skills')
    expect(text).toContain('Web Research')
    expect(text).toContain('Install instructions')
    expect(text).toContain('get_skill')
    expect(wrapper.find('[data-action="copy-required-skill"]').exists()).toBe(true)
    expect(wrapper.find('a[href="#persona-skills"]').exists()).toBe(true)
    expect(text).toContain('Code Review')
    expect(text).toContain('Summarize')
    const skillLink = wrapper.findAll('a').find((a) => a.attributes('href') === '/skills/alice/web-research')
    expect(skillLink).toBeTruthy()
  })
})

describe('PersonaDetailPage revisions', () => {
  const baseAgent = {
    id: 'agent-1', slug: 'rob', username: 'alice', name: 'Rob',
    persona: { name: 'Rob', audience: { primary: 'PMs' } },
    tags: [], licence: 'MIT',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
  }

  function stubRevisionedAgent(): void {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = String(url)
      if (path.includes('/revisions')) {
        return {
          ok: true,
          json: async () => [
            { revision: 1, createdAt: '2026-01-01T00:00:00.000Z', username: 'alice' },
            { revision: 2, createdAt: '2026-01-02T00:00:00.000Z', username: 'alice' },
          ],
        }
      }
      if (path.includes('/alice/rob/1')) {
        return { ok: true, json: async () => ({ ...baseAgent, description: 'first version', revision: 1 }) }
      }
      return { ok: true, json: async () => ({ ...baseAgent, description: 'second version', revision: 2 }) }
    }))
  }

  it('references revisions via URL with a picker, latest link and older-snapshot banner', async () => {
    stubRevisionedAgent()
    await router.push('/alice/rob/1')
    await router.isReady()
    const wrapper = mount(PersonaDetailPage, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.text()).toContain('first version')
    expect(wrapper.text()).toContain('Revision 1')
    // Picker links: every revision plus /latest
    for (const href of ['/alice/rob/latest', '/alice/rob/1', '/alice/rob/2']) {
      expect(wrapper.find(`a[href="${href}"]`).exists(), href).toBe(true)
    }
    // Older snapshot banner points at the latest revision
    const notice = wrapper.find('[data-testid="revision-notice"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('Viewing revision 1')
    expect(notice.text()).toContain('Latest is revision 2')

    // Navigating to /latest reloads in place (same component instance)
    await router.push('/alice/rob/latest')
    await flushPromises()
    expect(wrapper.text()).toContain('second version')
    expect(wrapper.find('[data-testid="revision-notice"]').exists()).toBe(false)

    // Dropping the segment also means latest
    await router.push('/alice/rob/2')
    await flushPromises()
    expect(wrapper.text()).toContain('second version')
    expect(wrapper.find('[data-testid="revision-notice"]').exists()).toBe(false)
  })
})

describe('SkillDetailPage revisions', () => {
  it('references revisions via URL with a picker, latest link and banner', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = String(url)
      if (path.includes('/revisions')) {
        return {
          ok: true,
          json: async () => [
            { revision: 1, createdAt: '2026-01-01T00:00:00.000Z', username: 'alice' },
            { revision: 2, createdAt: '2026-01-02T00:00:00.000Z', username: 'alice' },
          ],
        }
      }
      const atFirst = path.includes('/alice/web-research/1')
      return {
        ok: true,
        json: async () => ({
          id: 'skill-1', slug: 'web-research', username: 'alice', name: 'Web Research',
          description: 'Research things',
          instructions: atFirst ? 'step one' : 'step two',
          revision: atFirst ? 1 : 2,
          tags: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
        }),
      }
    }))
    await router.push('/skills/alice/web-research/1')
    await router.isReady()
    const wrapper = mount(SkillDetailPage, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.text()).toContain('step one')
    expect(wrapper.text()).toContain('Revision 1')
    for (const href of ['/skills/alice/web-research/latest', '/skills/alice/web-research/1', '/skills/alice/web-research/2']) {
      expect(wrapper.find(`a[href="${href}"]`).exists(), href).toBe(true)
    }
    const notice = wrapper.find('[data-testid="revision-notice"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('Viewing revision 1')
    expect(notice.text()).toContain('Latest is revision 2')

    await router.push('/skills/alice/web-research/latest')
    await flushPromises()
    expect(wrapper.text()).toContain('step two')
    expect(wrapper.find('[data-testid="revision-notice"]').exists()).toBe(false)
  })
})

describe('PersonaNewPage persona form', () => {
  it('offers persona sections, previews persona.md and submits a structured persona', async () => {
    const posts: Array<{ url: string; body: string }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, opts?: { body?: string }) => {
      const path = String(url)
      if (opts?.body) posts.push({ url: path, body: opts.body })
      if (path.includes('/personas?scope=mine')) return { ok: true, json: async () => [] }
      return { ok: true, json: async () => ({}) }
    }))
    router.push('/personas/new')
    await router.isReady()
    const wrapper = mount(PersonaNewPage, { global: { plugins: [router] } })
    await flushPromises()

    // Wide layout, no confusing section-jump chips, labelled essentials fields
    expect(wrapper.classes()).toContain('max-w-5xl')
    expect(wrapper.findAll('button').some((b) => b.text().trim() === 'Essentials')).toBe(false)
    expect(wrapper.find('input[aria-label="Persona name"]').exists()).toBe(true)
    expect(wrapper.find('input[aria-label="Add a skill"]').exists()).toBe(true)

    expect(wrapper.text()).toContain('Audience')
    expect(wrapper.text()).toContain('Expertise')

    const inputs = wrapper.findAll('input')
    const nameInput = inputs.find((i) => i.attributes('placeholder')?.includes('Name'))
    await nameInput!.setValue('Rob')
    const descInput = inputs.find((i) => i.attributes('placeholder')?.includes('Short description'))
    await descInput!.setValue('Product advisor')

    // Audience primary audience field (labelled via data attribute)
    const audience = wrapper.find('[data-persona-field="audience.primary"]')
    expect(audience.exists()).toBe(true)
    await audience.setValue('Product managers')

    await wrapper.find('[data-action="preview-persona"]').trigger('click')
    expect(wrapper.text()).toContain('## Audience')
    expect(wrapper.text()).toContain('Product managers')

    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    const create = posts.find((p) => p.url.endsWith('/personas'))
    expect(create).toBeTruthy()
    const body = JSON.parse(create!.body) as { persona?: { audience?: { primary?: string } } }
    expect(body.persona?.audience?.primary).toBe('Product managers')
  })
})

describe('PersonaDetailPage flat-field fallback and empty state', () => {
  it('renders Profile sections and additional attributes when persona fields live at top level', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = String(url)
      if (path.includes('/revisions')) return { ok: true, json: async () => [] }
      if (path.includes('/workspaces')) return { ok: true, json: async () => [] }
      return {
        ok: true,
        json: async () => ({
          id: '00000000-0000-4000-8000-000000000001',
          slug: 'alex-lead',
          username: 'alex',
          name: 'alex-lead',
          description: 'Tech lead for an example project',
          role: 'Tech Lead',
          purpose: 'Empower developers and teams.',
          identity: 'I am Alex, a tech lead.',
          personality: 'Experienced, pragmatic, and approachable.',
          audience: 'Developers and engineering teams.',
          expertise: 'TypeScript 5.9, AWS SDK (DynamoDB, S3), Vue 3',
          experience_years: 20,
          technologies: ['TypeScript 5.9', 'Vue 3'],
          focus_areas: ['Code quality and TypeScript strictness'],
          workflow_guidelines: {
            review_prs: 'Review diffs and run tests before merging',
          },
          tags: [],
          revision: 1,
          createdAt: '2026-12-17T13:18:35.755Z',
          updatedAt: '2026-12-17T13:18:35.755Z',
        }),
      }
    }))

    await router.push('/alex/alex-lead')
    await router.isReady()
    const wrapper = mount(PersonaDetailPage, { global: { plugins: [router] } })
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('Overview')
    expect(text).toContain('Tech Lead')
    expect(text).toContain('I am Alex, a tech lead.')
    expect(text).toContain('Empower developers and teams.')
    expect(text).toContain('Experienced, pragmatic, and approachable.')
    expect(text).toContain('Developers and engineering teams.')
    expect(text).toContain('AWS SDK (DynamoDB, S3)')
    expect(text).toContain('Additional details')
    expect(text).toContain('Experience years')
    expect(text).toContain('20')
    expect(text).toContain('Workflow guidelines')
    expect(text).toContain('Review diffs and run tests before merging')
    expect(text).toContain('Code quality and TypeScript strictness')

    await wrapper.find('[data-view="source"]').trigger('click')
    expect(wrapper.text()).toContain('## Role')
    expect(wrapper.text()).toContain('Tech Lead')
  })

  it('shows a helpful empty state when an agent has no profile sections', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = String(url)
      if (path.includes('/revisions')) return { ok: true, json: async () => [] }
      if (path.includes('/workspaces')) return { ok: true, json: async () => [] }
      return {
        ok: true,
        json: async () => ({
          id: 'bare-1',
          slug: 'bare-agent',
          username: 'alice',
          name: 'Bare Persona',
          description: 'Just a description',
          tags: [],
          createdAt: '2026-12-17T00:00:00.000Z',
          updatedAt: '2026-12-17T00:00:00.000Z',
        }),
      }
    }))

    await router.push('/alice/bare-agent')
    await router.isReady()
    const wrapper = mount(PersonaDetailPage, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.find('[data-testid="profile-empty"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('No profile sections')
  })
})
