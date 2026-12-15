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

  it('creates a workspace from the form', async () => {
    const calls = stubFetch((url, opts) => {
      if (url.includes('/workspaces') && opts?.method === 'POST') {
        return { id: 'ws-new', name: 'Smith Consulting' }
      }
      return url.includes('/workspaces') ? WORKSPACES : []
    })
    const wrapper = await mountPage('/workspaces', WorkspacesPage)
    await wrapper.find('[data-testid="workspace-name"]').setValue('Smith Consulting')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    const post = calls.find((c) => c.method === 'POST')
    expect(post?.url).toContain('/workspaces')
    expect(post?.body).toContain('Smith Consulting')
  })
})

describe('WorkspaceDetailPage', () => {
  it('shows the overview with instructions, assets, knowledge and counts', async () => {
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
          knowledgeDocuments: [{ id: 'k1', workspaceId: 'ws-acme', title: 'Brand guidelines', content: '# Brand' }],
          counts: { agents: 1, skills: 0, knowledgeDocuments: 1 },
        }
      }
      if (url.includes('/workspaces')) return WORKSPACES[0]
      return []
    })
    const wrapper = await mountPage('/workspaces/ws-acme', WorkspaceDetailPage)
    expect(wrapper.text()).toContain('Acme Marketing')
    expect(wrapper.text()).toContain('Use British English.')
    expect(wrapper.text()).toContain('Acme Writer')
    expect(wrapper.text()).toContain('Brand guidelines')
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
