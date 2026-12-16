import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import WorkspacesPage from '../src/pages/WorkspacesPage.vue'
import WorkspaceDetailPage from '../src/pages/WorkspaceDetailPage.vue'
import PersonaNewPage from '../src/pages/PersonaNewPage.vue'
import AppNav from '../src/components/AppNav.vue'
import { currentWorkspaceId, setWorkspaceId } from '../src/api/client.js'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/workspaces', component: WorkspacesPage },
    { path: '/workspaces/:id', component: WorkspaceDetailPage },
    { path: '/my-personas/new', component: PersonaNewPage },
    { path: '/my-personas', component: { template: '<div />' } },
    { path: '/', component: { template: '<div />' } },
    { path: '/explore', component: { template: '<div />' } },
    { path: '/personas', component: { template: '<div />' } },
    { path: '/skills', component: { template: '<div />' } },
    { path: '/my-personas', component: { template: '<div />' } },
    { path: '/my-skills', component: { template: '<div />' } },
    { path: '/integrate', component: { template: '<div />' } },
    { path: '/audit', component: { template: '<div />' } },
  ],
})

beforeEach(() => {
  vi.unstubAllGlobals()
  try { localStorage.clear() } catch { /* ignore */ }
})

const WORKSPACES = [
  {
    id: 'ws-acme', name: 'Acme Marketing', description: 'Marketing for Acme',
    instructions: 'Use British English.', username: 'alice',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    agentCount: 1, skillCount: 0,
  },
]

function stubFetch(handler: (url: string, opts?: { method?: string; body?: string }) => unknown) {
  const calls: Array<{ url: string; method: string; body?: string; headers?: Record<string, string> }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, opts?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    calls.push({ url: String(url), method: opts?.method ?? 'GET', body: opts?.body, headers: opts?.headers })
    const data = await handler(String(url), opts)
    return { ok: true, json: async () => data }
  }))
  return calls
}

async function mountPage(path: string, component: unknown) {
  await router.push(path)
  await router.isReady()
  const wrapper = mount(component as never, { global: { plugins: [router] } })
  await flushPromises()
  await flushPromises()
  return wrapper
}

describe('WorkspacesPage', () => {
  it('lists workspaces returned by the API', async () => {
    stubFetch((url) => (url.includes('/workspaces') ? WORKSPACES : []))
    const wrapper = await mountPage('/workspaces', WorkspacesPage)
    expect(wrapper.text()).toContain('Acme Marketing')
    expect(wrapper.text()).toContain('Marketing for Acme')
  })

  it('opens the create workspace modal from the header button', async () => {
    stubFetch((url) => (url.includes('/workspaces') ? WORKSPACES : []))
    const wrapper = await mountPage('/workspaces', WorkspacesPage)
    expect(wrapper.find('dialog').exists()).toBe(false)
    await wrapper.find('[data-testid="new-workspace"]').trigger('click')
    await flushPromises()
    const dialog = wrapper.find('dialog')
    expect(dialog.exists()).toBe(true)
    expect(dialog.attributes('aria-label')).toBe('Create a workspace')
    expect(dialog.find('[data-testid="workspace-name"]').exists()).toBe(true)
  })

  it('closes the modal on cancel without submitting and retains entered values', async () => {
    const calls = stubFetch((url) => (url.includes('/workspaces') ? WORKSPACES : []))
    const wrapper = await mountPage('/workspaces', WorkspacesPage)
    await wrapper.find('[data-testid="new-workspace"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="workspace-name"]').setValue('Draft Workspace')
    await wrapper.find('[data-action="cancel-create-workspace"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(calls.some((c) => c.method === 'POST')).toBe(false)

    // Reopen: values are retained (consistent with other app dialogs like import).
    await wrapper.find('[data-testid="new-workspace"]').trigger('click')
    await flushPromises()
    expect((wrapper.find('[data-testid="workspace-name"]').element as HTMLInputElement).value).toBe('Draft Workspace')
  })

  it('creates a workspace from the modal, closes it, resets fields, and activates the new workspace', async () => {
    let workspaces = [...WORKSPACES]
    const calls = stubFetch((url, opts) => {
      if (url.includes('/workspaces') && opts?.method === 'POST') {
        const body = JSON.parse(opts.body ?? '{}') as { name?: string; description?: string; instructions?: string }
        const created = { id: 'ws-new', name: body.name ?? 'New', description: body.description, instructions: body.instructions, username: 'alice', createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z', agentCount: 0, skillCount: 0 }
        workspaces = [...workspaces, created]
        return created
      }
      return url.includes('/workspaces') ? workspaces : []
    })
    const wrapper = await mountPage('/workspaces', WorkspacesPage)
    await wrapper.find('[data-testid="new-workspace"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="workspace-name"]').setValue('Smith Consulting')
    await wrapper.find('[data-testid="workspace-description"]').setValue('Consulting')
    await wrapper.find('[data-testid="workspace-instructions"]').setValue('Be crisp.')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    await flushPromises()

    const posts = calls.filter((c) => c.method === 'POST' && c.url.includes('/workspaces'))
    expect(posts).toHaveLength(1)
    expect(posts[0]?.body).toContain('Smith Consulting')

    // Success closes modal, resets fields, activates new workspace, and refreshes list.
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(currentWorkspaceId()).toBe('ws-new')
    expect(wrapper.text()).toContain('Smith Consulting')
    const newRow = wrapper.findAll('[data-item-id]').find((r) => r.attributes('data-item-id') === 'ws-new')
    expect(newRow?.text()).toContain('Active')

    // Reopen: fields reset after success.
    await wrapper.find('[data-testid="new-workspace"]').trigger('click')
    await flushPromises()
    expect((wrapper.find('[data-testid="workspace-name"]').element as HTMLInputElement).value).toBe('')
  })

  it('shows an inline error on create failure, keeps values, and does not duplicate submit', async () => {
    const calls: Call[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, opts?: { method?: string; body?: string; headers?: Record<string, string> }) => {
      const path = String(url)
      calls.push({ url: path, method: opts?.method ?? 'GET', body: opts?.body, headers: opts?.headers })
      if (path.includes('/workspaces') && opts?.method === 'POST') {
        return { ok: false, status: 500, json: async () => ({ error: 'boom' }) }
      }
      return { ok: true, json: async () => (path.includes('/workspaces') ? WORKSPACES : []) }
    }))

    const wrapper = await mountPage('/workspaces', WorkspacesPage)
    await wrapper.find('[data-testid="new-workspace"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="workspace-name"]').setValue('Broken Workspace')

    const form = wrapper.find('form')
    await form.trigger('submit')
    await flushPromises()

    // Inline error shown, modal stays open, values kept.
    const alert = wrapper.find('dialog [role="alert"]')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('Could not create the workspace.')
    expect(wrapper.find('dialog').exists()).toBe(true)
    expect((wrapper.find('[data-testid="workspace-name"]').element as HTMLInputElement).value).toBe('Broken Workspace')

    // Busy state is not stuck.
    const submit = wrapper.find('[data-testid="create-workspace-submit"]')
    expect((submit.element as HTMLButtonElement).disabled).toBe(false)
    expect(submit.text()).toContain('Create workspace')

    // Only the one submit was sent (no duplicate).
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })
})

describe('WorkspaceDetailPage', () => {
  it('shows the overview with instructions, personas, skills and counts', async () => {
    stubFetch((url) => {
      if (url.includes('/overview')) {
        return {
          workspace: WORKSPACES[0],
          agents: [{
            id: 'a1', slug: 'acme-writer', username: 'alice', name: 'Acme Writer',
            description: 'Writes for Acme', tags: [], scope: 'workspace', workspaceId: 'ws-acme',
            createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
          }],
          skills: [],
          counts: { agents: 1, skills: 0 },
        }
      }
      if (url.includes('/workspaces')) return WORKSPACES[0]
      return []
    })
    const wrapper = await mountPage('/workspaces/ws-acme', WorkspaceDetailPage)
    expect(wrapper.text()).toContain('Acme Marketing')
    expect(wrapper.text()).toContain('Use British English.')
    expect(wrapper.text()).toContain('Acme Writer')
    expect(wrapper.text()).toContain('1 persona')
    expect(wrapper.text()).toContain('0 skills')
    // Visiting a workspace establishes it as the active context.
    expect(currentWorkspaceId()).toBe('ws-acme')
  })
})

describe('workspace selector and create destination', () => {
  it('stores the selected workspace and sends it as a header', async () => {
    setWorkspaceId('ws-acme')
    expect(currentWorkspaceId()).toBe('ws-acme')
    setWorkspaceId('')
    expect(currentWorkspaceId()).toBe('')
  })

  it('the nav offers a workspace selector with the global library', async () => {
    stubFetch((url) => (url.includes('/workspaces') ? WORKSPACES : []))
    const wrapper = await mountPage('/', AppNav)
    const select = wrapper.find('[data-testid="workspace-selector"]')
    expect(select.exists()).toBe(true)
    expect(select.text()).toContain('Global library')
    expect(select.text()).toContain('Acme Marketing')
  })

  it('the persona create form defaults its destination to the active workspace', async () => {
    setWorkspaceId('ws-acme')
    const calls = stubFetch((url, opts) => {
      if (url.includes('/workspaces')) return WORKSPACES
      if (url.includes('/skills')) return []
      if (url.includes('/agents') && opts?.method === 'POST') return { id: 'a9' }
      return []
    })
    const wrapper = await mountPage('/my-personas/new', PersonaNewPage)
    const destination = wrapper.find('[data-testid="persona-destination"]')
    expect(destination.exists()).toBe(true)
    expect(wrapper.text()).toContain('Destination')
    expect((destination.element as HTMLSelectElement).value).toBe('ws-acme')

    await wrapper.find('[aria-label="Persona name"]').setValue('Acme Persona')
    await wrapper.find('[aria-label="Short description"]').setValue('For Acme')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    await flushPromises()
    const post = calls.find((c) => c.url.includes('/agents') && c.method === 'POST')
    expect(post?.body).toContain('"workspaceId":"ws-acme"')
    expect(post?.headers?.['X-Workspace-Id']).toBe('ws-acme')
  })
})
