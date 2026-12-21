import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import PersonasPage from '../src/pages/PersonasPage.vue'
import PersonaNewPage from '../src/pages/PersonaNewPage.vue'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/personas', component: PersonasPage },
    { path: '/personas/new', component: PersonaNewPage },
    { path: '/my-personas', component: { template: '<div />' } },
    { path: '/:username/:personaSlug/edit', component: { template: '<div />' } },
    { path: '/:username/:personaSlug', component: { template: '<div />' } },
  ],
})

beforeEach(async () => {
  await router.push('/personas')
  await router.isReady()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => [
        {
          id: 'agent-1',
          slug: 'research-assistant',
          ownerId: 'demo-user-alice',
          username: 'alice',
          name: 'Research Assistant',
          description: 'Helps you research topics.',
          tags: ['research'],
          visibility: 'public',
          licence: 'MIT',
          latestVersion: '1.0.0',
          forkCount: 2,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    })),
  )
})

describe('PersonasPage', () => {
  it('offers a retry when the API request fails', async () => {
    let attempts = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      attempts++
      if (attempts === 1) {
        return { ok: false, status: 500, json: async () => ({ code: 'ERROR', message: 'boom' }) }
      }
      return { ok: true, json: async () => [] }
    }))
    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toContain('Could not reach the API')

    await wrapper.find('[data-action="retry"]').trigger('click')
    await flushPromises()
    expect(attempts).toBeGreaterThanOrEqual(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('renders agents returned by the API', async () => {
    const wrapper = mount(PersonasPage, {
      global: { plugins: [router] },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Research Assistant')
    expect(wrapper.text()).toContain('@alice')
  })

  it('filters to my agents including private ones', async () => {
    const rob = {
      id: 'agent-2', slug: 'rob', ownerId: 'local-user', username: 'localdev',
      name: 'Rob', description: 'Private advisor.', tags: [], visibility: 'private',
      forkCount: 0, createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
    }
    const fetches: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      fetches.push(String(url))
      const mine = String(url).includes('scope=mine')
      return {
        ok: true,
        json: async () => mine ? [rob] : [{
          id: 'agent-1', slug: 'research-assistant', ownerId: 'demo-user-alice', username: 'alice',
          name: 'Research Assistant', description: 'Helps you research topics.', tags: ['research'],
          visibility: 'public', licence: 'MIT', latestVersion: '1.0.0', forkCount: 2,
          createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
        }],
      }
    }))
    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()
    expect(wrapper.text()).toContain('Research Assistant')
    expect(wrapper.text()).not.toContain('Rob')

    await wrapper.find('[data-filter="mine"]').trigger('click')
    await flushPromises()
    expect(fetches.some((u) => u.includes('scope=mine'))).toBe(true)
    expect(router.currentRoute.value.query['filter']).toBe('mine')
    expect(wrapper.text()).toContain('Rob')
    expect(wrapper.text()).toContain('Private')
    expect(wrapper.text()).not.toContain('Research Assistant')
  })

  it('shows all agents by default and filters to mine by creator', async () => {
    const shared = {
      id: 'agent-1', slug: 'research-assistant', username: 'alice',
      name: 'Research Assistant', description: 'Helps you research topics.', tags: [],
      licence: 'MIT', forkCount: 2,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    }
    const rob = {
      id: 'agent-2', slug: 'rob', username: 'localdev',
      name: 'Rob', description: 'Advisor.', tags: [],
      forkCount: 0, createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
    }
    const fetches: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      fetches.push(String(url))
      return {
        ok: true,
        json: async () => (String(url).includes('scope=mine') ? [rob] : [shared, rob]),
      }
    }))
    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()
    // Router state may carry ?filter=mine from an earlier test; reset to All.
    await wrapper.find('[data-filter="all"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Research Assistant')
    expect(wrapper.text()).toContain('Rob')

    await wrapper.find('[data-filter="mine"]').trigger('click')
    await flushPromises()
    expect(fetches.some((u) => u.includes('scope=mine'))).toBe(true)
    expect(wrapper.text()).toContain('Rob')
    expect(wrapper.text()).not.toContain('Research Assistant')
  })

  it('shows how many skills an agent has', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [{
        id: 'agent-9', slug: 'rob', ownerId: 'local-user', username: 'localdev',
        name: 'Rob', description: 'Advisor.', tags: [], visibility: 'public',
        requiredSkills: [{ username: 'alice', slug: 'web-research' }, { username: 'alice', slug: 'code-review' }],
        forkCount: 0, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      }],
    })))
    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()
    expect(wrapper.text()).toContain('2 skills')
  })

  it('copies agent instructions that tell an agent to use this persona via MCP', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()
    const button = wrapper.find('[data-copy-instructions]')
    expect(button.exists()).toBe(true)
    await button.trigger('click')
    await wrapper.find('[data-copy-kind="mcp"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledTimes(1)
    const text = String(writeText.mock.calls[0]![0])
    expect(text).toContain('get_persona_record')
    expect(text).toContain('research-assistant')
    expect(text).toContain('/llms.txt')
    expect(text).toContain('/mcp')
    expect(text).toContain('persona/export?format=markdown')
    expect(text).toContain('audit-logged')
    // Already-connected agents should skip setup instead of reconnecting
    expect(text).toContain('already have access')
    expect(text).toContain('skip the setup')
    expect(text).toContain('another connection')
    // Setup routes through llms.txt / MCP, which installs the bootstrap skill first
    expect(text).toContain('using-agent-persona-hub')
    expect(text).toContain('agentpersonahub')
    expect(text).not.toContain('agenthub')

    // OpenCode MCP-connect choice copies dynamic MCP setup instructions
    await button.trigger('click')
    await wrapper.find('[data-copy-kind="opencode-mcp"]').trigger('click')
    await flushPromises()
    const ocMcpText = String(writeText.mock.calls.at(-1)![0])
    expect(ocMcpText).toContain('opencode mcp add agent-persona-hub --url')
    expect(ocMcpText).toContain('"servers"')
    expect(ocMcpText).toContain('get_persona_record')
    expect(ocMcpText).toContain('agentpersonahub/using-agent-persona-hub')
    expect(ocMcpText).not.toContain('agenthub')

    // OpenCode dropdown choice copies the OpenCode install instructions instead
    await button.trigger('click')
    await wrapper.find('[data-copy-kind="opencode"]').trigger('click')
    await flushPromises()
    const ocText = String(writeText.mock.calls.at(-1)![0])
    expect(ocText).toContain('~/.config/opencode/personas/')
    expect(ocText).toContain('adapters/opencode/research-assistant.md')

    // Kilo choice copies Kilo install instructions
    await button.trigger('click')
    await wrapper.find('[data-copy-kind="kilo"]').trigger('click')
    await flushPromises()
    const kiloText = String(writeText.mock.calls.at(-1)![0])
    expect(kiloText).toContain('~/.config/kilo/agent/')
    expect(kiloText).toContain('adapters/kilo/research-assistant.md')

    // OpenClaw choice copies workspace instructions (and protects USER.md etc.)
    await button.trigger('click')
    await wrapper.find('[data-copy-kind="openclaw"]').trigger('click')
    await flushPromises()
    const clawText = String(writeText.mock.calls.at(-1)![0])
    expect(clawText).toContain('SOUL.md')
    expect(clawText).toContain('USER.md')
  })

  it('shows an empty state when the API returns no agents', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => [] })),
    )
    const wrapper = mount(PersonasPage, {
      global: { plugins: [router] },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('No personas found.')
  })

  it('exposes create and import entry points on the Personas page', async () => {
    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()

    const create = wrapper.find('[data-testid="new-persona"]')
    expect(create.exists()).toBe(true)
    expect(create.attributes('href')).toBe('/personas/new')

    await wrapper.find('[data-testid="toggle-import"]').trigger('click')
    const dialog = wrapper.find('dialog#import-persona-panel')
    expect(dialog.exists()).toBe(true)
    expect(dialog.classes()).toContain('bg-background')
    expect(dialog.classes()).toContain('text-foreground')
  })

  it('shows management actions on Mine and supports export/delete with confirmation', async () => {
    const mine = {
      id: 'agent-2', slug: 'rob', ownerId: 'local-user', username: 'localdev',
      name: 'Rob', description: 'Private advisor.', tags: ['product'],
      revision: 3, createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-03T00:00:00.000Z',
    }
    const calls: Array<{ url: string; method: string; body?: string }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, opts?: { method?: string; body?: string }) => {
      const path = String(url)
      calls.push({ url: path, method: opts?.method ?? 'GET', body: opts?.body })
      if (opts?.method === 'DELETE') return { ok: true, json: async () => ({}) }
      if (path.includes('scope=mine')) return { ok: true, json: async () => [mine] }
      return { ok: true, json: async () => [] }
    }))

    const createObjectURL = vi.fn(() => 'blob:test')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
    const click = vi.fn()
    const originalCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = originalCreateElement(tagName)
      if (tagName.toLowerCase() === 'a') {
        ;(el as HTMLAnchorElement).click = click as never
      }
      return el
    })

    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()
    await wrapper.find('[data-filter="mine"]').trigger('click')
    await flushPromises()

    const row = wrapper.find('[data-item-row]')
    expect(row.exists()).toBe(true)
    expect(row.text()).toContain('Edit persona')
    expect(row.find('a[href="/localdev/rob/edit"]').exists()).toBe(true)

    await row.find('[data-action="more-menu"]').trigger('click')
    await row.find('[data-action="export-markdown"]').trigger('click')
    await row.find('[data-action="more-menu"]').trigger('click')
    await row.find('[data-action="export-bundle"]').trigger('click')
    expect(createObjectURL).toHaveBeenCalledTimes(2)
    expect(click).toHaveBeenCalledTimes(2)

    await row.find('[data-action="more-menu"]').trigger('click')
    await row.find('[data-action="delete-item"]').trigger('click')
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    await row.find('[data-action="confirm-delete"]').trigger('click')
    await flushPromises()
    expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/personas/agent-2'))).toBe(true)
  })

  it('imports a persona from pasted markdown on the Personas page', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, opts?: { method?: string; body?: string }) => {
      const path = String(url)
      calls.push({ url: path, method: opts?.method ?? 'GET', body: opts?.body })
      if (opts?.method === 'POST') return { ok: true, json: async () => ({ id: 'imported' }) }
      if (path.includes('scope=mine')) return { ok: true, json: async () => [] }
      return { ok: true, json: async () => [] }
    }))
    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()
    await wrapper.find('[data-filter="mine"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="toggle-import"]').trigger('click')
    await wrapper.find('textarea[aria-label="Persona bundle text"]').setValue('---\nname: Imported\n---\n# Imported')
    await wrapper.findAll('button').find((b) => b.text().includes('Import persona') && b.attributes('type') === 'button' && !b.attributes('data-testid'))!.trigger('click')
    await flushPromises()
    const post = calls.find((c) => c.method === 'POST' && c.url.includes('/personas/import'))
    expect(post).toBeTruthy()
    expect(post!.body).toContain('persona.md')
  })

  it('sorts personas in the Mine view', async () => {
    const mine = [
      {
        id: 'a1', slug: 'alpha', ownerId: 'local-user', username: 'localdev',
        name: 'Alpha', description: 'Older.', tags: [],
        revision: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'a2', slug: 'zeta', ownerId: 'local-user', username: 'localdev',
        name: 'Zeta', description: 'Newer.', tags: [],
        revision: 2, createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-03T00:00:00.000Z',
      },
    ]
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (String(url).includes('scope=mine') ? mine : []),
    })))
    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()
    await wrapper.find('[data-filter="mine"]').trigger('click')
    await flushPromises()

    let rows = wrapper.findAll('[data-item-row]')
    expect(rows[0]!.text()).toContain('Zeta')
    await wrapper.find('[data-testid="manage-sort"]').setValue('name')
    rows = wrapper.findAll('[data-item-row]')
    expect(rows[0]!.text()).toContain('Alpha')
  })

  it('offers create and import in the Mine empty state', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => [] })))
    const wrapper = mount(PersonasPage, { global: { plugins: [router] } })
    await flushPromises()
    await wrapper.find('[data-filter="mine"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('No personas yet')
    expect(wrapper.find('[data-action="empty-create"]').attributes('href')).toBe('/personas/new')
    await wrapper.find('[data-action="empty-import"]').trigger('click')
    expect(wrapper.find('dialog#import-persona-panel').exists()).toBe(true)
  })
})
