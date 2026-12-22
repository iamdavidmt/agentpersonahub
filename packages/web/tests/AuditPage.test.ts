import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import AuditPage from '../src/pages/AuditPage.vue'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/audit', component: AuditPage },
    { path: '/:username/:personaSlug', component: { template: '<div />' } },
  ],
})

beforeEach(() => { vi.unstubAllGlobals() })

describe('AuditPage', () => {
  it('lists audit entries with actor, action and item link', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [{
        id: 'e1', username: 'ada', action: 'persona.create', entityType: 'persona',
        entityId: 'a1', entitySlug: 'ada-agent', entityUsername: 'ada',
        createdAt: '2026-01-03T10:00:00.000Z',
      }],
    })))
    await router.push('/audit')
    await router.isReady()
    const wrapper = mount(AuditPage, { global: { plugins: [router] } })
    await flushPromises()

    const rows = wrapper.findAll('[data-audit-row]')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.text()).toContain('@ada')
    expect(rows[0]!.text()).toContain('created persona')
    expect(rows[0]!.find('a[href="/ada/ada-agent"]').exists()).toBe(true)
  })

  it('filters by username via the API', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url))
      return { ok: true, json: async () => [] }
    }))
    await router.push('/audit')
    await router.isReady()
    const wrapper = mount(AuditPage, { global: { plugins: [router] } })
    await flushPromises()

    await wrapper.find('[data-testid="audit-username-filter"]').setValue('ada')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(urls.some((u) => u.includes('/audit') && u.includes('username=ada'))).toBe(true)
    expect(wrapper.text()).toContain('No audit entries yet')
  })
})
