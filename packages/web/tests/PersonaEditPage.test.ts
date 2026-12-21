import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import PersonaEditPage from '../src/pages/PersonaEditPage.vue'

const AGENT = {
  id: 'agent-1', slug: 'rob', ownerId: 'local-user', username: 'localdev',
  name: 'Rob', description: 'Product advisor',
  persona: {
    name: 'Rob',
    role: { title: 'Advisor' },
    audience: { primary: 'PMs', relationship: 'advisor' },
  },
  requiredSkills: [{ username: 'alice', slug: 'web-research' }],
  recommendedSkills: [{ username: 'alice', slug: 'code-review' }],
  tags: ['product'], visibility: 'private', forkCount: 0,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}

describe('PersonaEditPage (dedicated persona editor)', () => {
  it('loads the agent and saves a single section, then the whole persona', async () => {
    const puts: Array<{ url: string; body: string }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, opts?: { method?: string; body?: string }) => {
      if (!opts?.method && String(url).endsWith('/skills')) {
        return {
          ok: true,
          json: async () => [{
            id: 's9', slug: 'summarize', username: 'alice', name: 'Summarize',
            description: 'Summarizes text', tags: [],
            createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
          }],
        }
      }
      if (opts?.method === 'PUT' || opts?.body) {
        puts.push({ url: String(url), body: opts.body ?? '' })
        return { ok: true, json: async () => AGENT }
      }
      return { ok: true, json: async () => AGENT }
    }))
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/:username/:personaSlug/edit', component: PersonaEditPage },
        { path: '/:username/:personaSlug', component: { template: '<div>profile</div>' } },
      ],
    })
    router.push('/localdev/rob/edit')
    await router.isReady()
    const wrapper = mount(PersonaEditPage, { global: { plugins: [router] } })
    await flushPromises()

    const audience = wrapper.find('[data-persona-field="audience.primary"]')
    expect(audience.exists()).toBe(true)
    await audience.setValue('Founders')

    // Unified skills list: legacy required+recommended tiers merge into chips
    const chips = wrapper.findAll('[data-skill-chip]')
    expect(chips).toHaveLength(2)
    expect(chips[0]!.text()).toContain('alice/web-research')
    expect(chips[1]!.text()).toContain('alice/code-review')

    // Autocomplete: typing filters registry skills, clicking adds a chip
    const skillInput = wrapper.find('[data-skill-input]')
    await skillInput.setValue('summ')
    await flushPromises()
    const suggestion = wrapper.find('[data-skill-suggestion]')
    expect(suggestion.exists()).toBe(true)
    expect(suggestion.text()).toContain('Summarize')
    await suggestion.trigger('click')
    expect(wrapper.findAll('[data-skill-chip]')).toHaveLength(3)

    await wrapper.find('[data-save-section="audience"]').trigger('click')
    await flushPromises()
    expect(puts).toHaveLength(1)
    expect(puts[0]!.url).toContain('/personas/agent-1')
    let body = JSON.parse(puts[0]!.body) as {
      persona?: { audience?: { primary?: string } }
      skills?: Array<{ slug: string; username?: string; name?: string }>
    }
    expect(body.persona?.audience?.primary).toBe('Founders')
    expect(body.skills).toEqual([
      { username: 'alice', slug: 'web-research' },
      { username: 'alice', slug: 'code-review' },
      { username: 'alice', slug: 'summarize', name: 'Summarize' },
    ])

    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(puts).toHaveLength(2)
    body = JSON.parse(puts[1]!.body) as { persona?: { audience?: { primary?: string } } }
    expect(body.persona?.audience?.primary).toBe('Founders')
  })

  it('allows editing any agent (no ownership gate)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ ...AGENT, username: 'alice', slug: 'rob' }),
    })))
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:username/:personaSlug/edit', component: PersonaEditPage }],
    })
    router.push('/alice/rob/edit')
    await router.isReady()
    const wrapper = mount(PersonaEditPage, { global: { plugins: [router] } })
    await flushPromises()
    expect(wrapper.find('[data-persona-field="audience.primary"]').exists()).toBe(true)
  })
})
