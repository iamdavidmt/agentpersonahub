import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import MyPersonasPage from '../src/pages/MyPersonasPage.vue'
import SkillsPage from '../src/pages/SkillsPage.vue'
import PersonaNewPage from '../src/pages/PersonaNewPage.vue'
import SkillNewPage from '../src/pages/SkillNewPage.vue'
import SkillEditPage from '../src/pages/SkillEditPage.vue'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/my-personas', component: MyPersonasPage },
    { path: '/my-personas/new', component: PersonaNewPage },
    { path: '/skills', component: SkillsPage },
    { path: '/skills/new', component: SkillNewPage },
    { path: '/skills/:username/:skillSlug/edit', component: SkillEditPage },
    { path: '/:username/:agentSlug', component: { template: '<div />' } },
    { path: '/:username/:agentSlug/edit', component: { template: '<div />' } },
    { path: '/skills/:username/:skillSlug', component: { template: '<div />' } },
  ],
})

interface Call { url: string; method: string; body?: string }

const AGENTS = [
  {
    id: 'a1', slug: 'zeta', ownerId: 'local-user', username: 'localdev',
    name: 'Zeta', description: 'Newest private draft', tags: ['product'],
    visibility: 'private', revision: 2, forkCount: 0,
    requiredSkills: [{ username: 'alice', slug: 'web-research' }],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-03T00:00:00.000Z',
  },
  {
    id: 'a2', slug: 'alpha', ownerId: 'local-user', username: 'localdev',
    name: 'Alpha', description: 'Published helper', tags: ['research'],
    visibility: 'public', licence: 'MIT', latestVersion: '1.2.0', revision: 1, forkCount: 3,
    createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
  },
]

const SKILLS = [
  {
    id: 's1', slug: 'zeta-skill', ownerId: 'local-user', username: 'localdev',
    name: 'Zeta Skill', description: 'Newest draft skill', instructions: 'Do zeta things.',
    tags: ['draft'], visibility: 'private', revision: 3, forkCount: 0, category: 'other',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-03T00:00:00.000Z',
  },
  {
    id: 's2', slug: 'alpha-skill', ownerId: 'local-user', username: 'localdev',
    name: 'Alpha Skill', description: 'Published skill', instructions: 'Do alpha things.',
    tags: ['stable'], visibility: 'public', licence: 'Apache-2.0', latestVersion: '2.0.0',
    revision: 1, forkCount: 5, category: 'reasoning',
    createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
  },
]

function stubFetch(mine: unknown[], calls: Call[]): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string, opts?: { method?: string; body?: string }) => {
    const path = String(url)
    calls.push({ url: path, method: opts?.method ?? 'GET', body: opts?.body })
    if (opts?.method && opts.method !== 'GET') return { ok: true, json: async () => ({}) }
    if (path.includes('scope=mine')) return { ok: true, json: async () => mine }
    return { ok: true, json: async () => mine }
  }))
}

async function mountPage(path: string, component: unknown) {
  await router.push(path)
  await router.isReady()
  const wrapper = mount(component as never, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

function rowByText(wrapper: ReturnType<typeof mount>, text: string) {
  return wrapper.findAll('[data-item-row]').find((r) => r.text().includes(text))
}

beforeEach(() => { vi.unstubAllGlobals() })

describe('MyPersonasPage (redesigned)', () => {
  it('lists agents first: stats, status, links; create controls collapsed', async () => {
    const calls: Call[] = []
    stubFetch(AGENTS, calls)
    const wrapper = await mountPage('/my-personas', MyPersonasPage)

    // Header stats, not a bare title
    expect(wrapper.text()).toContain('2 personas')
    expect(wrapper.text()).toContain('created with your username')

    // List first: the big persona editor is NOT expanded on load
    expect(wrapper.find('[data-persona-field="audience.primary"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="new-persona"]').text()).toContain('New persona')

    // Rows: name links to profile, edit links to dedicated editor, status pills
    const zeta = rowByText(wrapper, 'Zeta')!
    expect(zeta.exists()).toBe(true)
    expect(zeta.find('a[href="/localdev/zeta"]').exists()).toBe(true)
    expect(zeta.find('a[href="/localdev/zeta/edit"]').exists()).toBe(true)
    expect(zeta.text()).not.toContain('Private draft')
    expect(rowByText(wrapper, 'Alpha')!.text()).not.toContain('Published v1.2.0')

    // No permanent licence selects / filled Publish buttons per row
    expect(wrapper.findAll('select[data-publish-licence]').length).toBe(0)

    // No publish flow remains (publishing was removed)
    expect(wrapper.find('[data-action="confirm-publish"]').exists()).toBe(false)

  })

  it('search and sort filter the list client-side', async () => {
    const calls: Call[] = []
    stubFetch(AGENTS, calls)
    const wrapper = await mountPage('/my-personas', MyPersonasPage)

    // Default sort: recently updated first (Zeta Jan 3 before Alpha Jan 2)
    let rows = wrapper.findAll('[data-item-row]')
    expect(rows[0]!.text()).toContain('Zeta')

    await wrapper.find('[data-testid="manage-search"]').setValue('alpha')
    rows = wrapper.findAll('[data-item-row]')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.text()).toContain('Alpha')

    await wrapper.find('[data-testid="manage-search"]').setValue('')
    await wrapper.find('[data-testid="manage-sort"]').setValue('name')
    rows = wrapper.findAll('[data-item-row]')
    expect(rows[0]!.text()).toContain('Alpha')
    expect(rows).toHaveLength(2)
  })

  it('delete needs an explicit confirmation step', async () => {
    const calls: Call[] = []
    stubFetch(AGENTS, calls)
    const wrapper = await mountPage('/my-personas', MyPersonasPage)
    const zeta = rowByText(wrapper, 'Zeta')!

    await zeta.find('[data-action="more-menu"]').trigger('click')
    expect(zeta.find('[data-action="export-markdown"]').exists()).toBe(true)
    await zeta.find('[data-action="delete-item"]').trigger('click')
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)

    // Regression: losing focus (the clicked button unmounts) must not close
    // the menu before the confirmation can be clicked.
    const menuWrap = zeta.findAll('div').find((d) => d.classes().includes('relative'))!
    await menuWrap.trigger('focusout')
    expect(zeta.find('[data-action="confirm-delete"]').exists()).toBe(true)

    await zeta.find('[data-action="confirm-delete"]').trigger('click')
    await flushPromises()
    expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/agents/a1'))).toBe(true)
  })

  it('shows a helpful empty state', async () => {
    const calls: Call[] = []
    stubFetch([], calls)
    const wrapper = await mountPage('/my-personas', MyPersonasPage)
    expect(wrapper.text()).toContain('No personas yet')
    expect(wrapper.text()).toContain('Create your first persona')
  })
})

describe('Skills page management (Mine filter)', () => {
  it('lists skills first with status and links; New skill is a page link', async () => {
    const calls: Call[] = []
    stubFetch(SKILLS, calls)
    const wrapper = await mountPage('/skills?filter=mine', SkillsPage)

    expect(wrapper.text()).toContain('2 skills')
    const zeta = rowByText(wrapper, 'Zeta Skill')!
    expect(zeta.find('a[href="/skills/localdev/zeta-skill"]').exists()).toBe(true)
    expect(zeta.text()).not.toContain('Private')
    expect(rowByText(wrapper, 'Alpha Skill')!.text()).not.toContain('Published v2.0.0')
    // Creation lives on its own page, not a modal on this page
    expect(wrapper.findAll('input').some((i) => i.attributes('placeholder') === 'Short description')).toBe(false)
    expect(wrapper.find('a[data-testid="new-skill"]').attributes('href')).toBe('/skills/new')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.findAll('select[data-publish-licence]').length).toBe(0)
  })

  it('exposes creation entry point from the Skills page', async () => {
    const calls: Call[] = []
    stubFetch(SKILLS, calls)
    const wrapper = await mountPage('/skills', SkillsPage)
    const link = wrapper.find('a[data-testid="new-skill"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('/skills/new')
  })

  it('creates a skill from the New skill page', async () => {
    const calls: Call[] = []
    stubFetch(SKILLS, calls)
    const wrapper = await mountPage('/skills/new', SkillNewPage)

    const name = wrapper.findAll('input').find((i) => i.attributes('placeholder') === 'Name')!
    const desc = wrapper.findAll('input').find((i) => i.attributes('placeholder') === 'Short description')!
    await name.setValue('Brand New')
    await desc.setValue('Fresh skill')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    const post = calls.find((c) => c.method === 'POST' && c.url.includes('/skills'))
    expect(post).toBeTruthy()
    expect(JSON.parse(post!.body!) as { name: string }).toMatchObject({ name: 'Brand New' })
    expect(router.currentRoute.value.fullPath).toBe('/skills?filter=mine')
  })

  it('edits a skill on its edit page (PUT, prefilled)', async () => {
    const calls: Call[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, opts?: { method?: string; body?: string }) => {
      const path = String(url)
      calls.push({ url: path, method: opts?.method ?? 'GET', body: opts?.body })
      if (opts?.method === 'PUT') return { ok: true, json: async () => ({}) }
      return { ok: true, json: async () => SKILLS[0] }
    }))
    const wrapper = await mountPage('/skills/localdev/zeta-skill/edit', SkillEditPage)

    const desc = wrapper.findAll('input').find((i) => i.attributes('placeholder') === 'Short description')!
    expect((desc.element as HTMLInputElement).value).toBe('Newest draft skill')
    await desc.setValue('Edited description')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    const put = calls.find((c) => c.method === 'PUT' && c.url.includes('/skills/s1'))
    expect(put).toBeTruthy()
    expect(JSON.parse(put!.body!) as { description: string }).toMatchObject({ description: 'Edited description' })
    expect(router.currentRoute.value.path).toBe('/skills/localdev/zeta-skill')
  })

  it('confirms delete (no publish flow remains)', async () => {
    const calls: Call[] = []
    stubFetch(SKILLS, calls)
    const wrapper = await mountPage('/skills?filter=mine', SkillsPage)
    const zeta = rowByText(wrapper, 'Zeta Skill')!

    expect(zeta.find('[data-action="publish-toggle"]').exists()).toBe(false)
    expect(wrapper.find('select[data-publish-licence]').exists()).toBe(false)

    await zeta.find('[data-action="more-menu"]').trigger('click')
    await zeta.find('[data-action="delete-item"]').trigger('click')
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    const menuWrap = zeta.findAll('div').find((d) => d.classes().includes('relative'))!
    await menuWrap.trigger('focusout')
    expect(zeta.find('[data-action="confirm-delete"]').exists()).toBe(true)
    await zeta.find('[data-action="confirm-delete"]').trigger('click')
    await flushPromises()
    expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/skills/s1'))).toBe(true)
  })

  it('search filters skills and empty state offers creation', async () => {
    const calls: Call[] = []
    stubFetch(SKILLS, calls)
    const wrapper = await mountPage('/skills?filter=mine', SkillsPage)
    await wrapper.find('[data-testid="manage-search"]').setValue('alpha')
    const rows = wrapper.findAll('[data-item-row]')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.text()).toContain('Alpha Skill')
  })

  it('shows a helpful empty state', async () => {
    const calls: Call[] = []
    stubFetch([], calls)
    const wrapper = await mountPage('/skills?filter=mine', SkillsPage)
    expect(wrapper.text()).toContain('No skills yet')
    expect(wrapper.text()).toContain('Create your first skill')
    // Regression: the CTA is an inline <a>; without inline-block its mt-4
    // margin collapses and the button background overlaps the text above.
    expect(wrapper.find('[data-action="empty-create"]').classes()).toContain('inline-block')
  })
})

describe('Skills page browsing (All filter)', () => {
  it('renders API search results without re-filtering them client-side', async () => {
    const match = {
      id: 's-instructions', slug: 'instructions-match', ownerId: 'local-user', username: 'localdev',
      name: 'Instructions Match', description: 'No query words here.', instructions: 'Use special handling.',
      tags: ['other'], visibility: 'public', revision: 1, forkCount: 0, category: 'other',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-03T00:00:00.000Z',
    }
    const fetches: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, opts?: { method?: string; body?: string }) => {
      fetches.push(String(url))
      if (opts?.method && opts.method !== 'GET') return { ok: true, json: async () => ({}) }
      return { ok: true, json: async () => (String(url).includes('search=special') ? [match] : []) }
    }))
    const wrapper = await mountPage('/skills', SkillsPage)

    await wrapper.find('input[type="search"]').setValue('special')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()

    expect(fetches.some((u) => u.includes('search=special'))).toBe(true)
    expect(wrapper.text()).toContain('Instructions Match')
  })

  it('shows a single error message in the All view', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ code: 'ERROR', message: 'boom' }),
    })))
    const wrapper = await mountPage('/skills', SkillsPage)
    await flushPromises()
    expect(wrapper.text().match(/Could not reach the API\. Is `pnpm dev` running\?/g)).toHaveLength(1)
  })
})

describe('create flows live on their own pages (not modals)', () => {
  it('new persona links to /my-personas/new; no dialog on My Personas', async () => {
    const calls: Call[] = []
    stubFetch(AGENTS, calls)
    const wrapper = await mountPage('/my-personas', MyPersonasPage)
    const link = wrapper.find('a[data-testid="new-persona"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('/my-personas/new')
    expect(wrapper.find('dialog#create-agent-panel').exists()).toBe(false)
  })

  it('new skill links to /skills/new; no dialog on Skills page', async () => {
    const calls: Call[] = []
    stubFetch(SKILLS, calls)
    const wrapper = await mountPage('/skills?filter=mine', SkillsPage)
    const link = wrapper.find('a[data-testid="new-skill"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('/skills/new')
    expect(wrapper.find('dialog').exists()).toBe(false)
  })

  it('import persona also opens in a dialog', async () => {
    const calls: Call[] = []
    stubFetch(AGENTS, calls)
    const wrapper = await mountPage('/my-personas', MyPersonasPage)
    await wrapper.find('[data-testid="toggle-import"]').trigger('click')
    const dialog = wrapper.find('dialog#import-persona-panel')
    expect(dialog.exists()).toBe(true)
    // Same native-dialog colour pairing as the update dialog (#45): without
    // text-foreground the dialog text inherits UA CanvasText (black).
    expect(dialog.classes()).toContain('bg-background')
    expect(dialog.classes()).toContain('text-foreground')
  })
})
