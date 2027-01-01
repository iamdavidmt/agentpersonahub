import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import SkillDetailPage from '../src/pages/SkillDetailPage.vue'
import type { Skill } from '@agenthub/shared'

const SKILL: Skill = {
  id: 'skill-1',
  slug: 'code-review',
  username: 'alice',
  name: 'Code Review',
  description: 'Reviews pull requests for correctness and clarity.',
  instructions: 'Check edge cases and tests.',
  tags: ['review'],
  scope: 'global',
  revision: 2,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
}

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/skills', component: { template: '<div />' } },
      { path: '/skills/:username/:skillSlug', component: SkillDetailPage },
      { path: '/skills/:username/:skillSlug/edit', component: { template: '<div />' } },
      { path: '/skills/:username/:skillSlug/:revisionRef', component: SkillDetailPage },
      { path: '/:username', component: { template: '<div />' } },
    ],
  })
}

describe('SkillDetailPage management actions', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows an Edit Skill link to the skill edit page', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = String(url)
      if (path.includes('/revisions')) return { ok: true, json: async () => [] }
      if (path.includes('/workspaces')) return { ok: true, json: async () => [] }
      return { ok: true, json: async () => SKILL }
    }))

    const router = makeRouter()
    await router.push('/skills/alice/code-review')
    await router.isReady()
    const wrapper = mount(SkillDetailPage, { global: { plugins: [router] } })
    await flushPromises()

    const editLink = wrapper.find('[data-action="edit-skill"]')
    expect(editLink.exists()).toBe(true)
    expect(editLink.attributes('href')).toBe('/skills/alice/code-review/edit')
  })

  it('confirms and deletes the skill via More menu, then redirects to /skills?filter=mine', async () => {
    const calls: Array<{ url: string; method: string }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url)
      const method = init?.method ?? 'GET'
      calls.push({ url: path, method })
      if (method === 'DELETE') return { ok: true, json: async () => ({ message: 'Skill deleted.' }) }
      if (path.includes('/revisions')) return { ok: true, json: async () => [] }
      if (path.includes('/workspaces')) return { ok: true, json: async () => [] }
      return { ok: true, json: async () => SKILL }
    }))

    const router = makeRouter()
    await router.push('/skills/alice/code-review')
    await router.isReady()
    const wrapper = mount(SkillDetailPage, { global: { plugins: [router] } })
    await flushPromises()

    await wrapper.find('[data-action="more-menu"]').trigger('click')
    await wrapper.find('[data-action="delete-item"]').trigger('click')

    // Cancelling should not send DELETE
    await wrapper.find('[data-action="cancel-delete"]').trigger('click')
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)

    // Confirming should send DELETE /skills/skill-1 and navigate to /skills?filter=mine
    await wrapper.find('[data-action="delete-item"]').trigger('click')
    await wrapper.find('[data-action="confirm-delete"]').trigger('click')
    await flushPromises()

    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/skills/skill-1'))).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/skills?filter=mine')
  })

  it('displays an alert without hiding the skill when delete fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url)
      if (init?.method === 'DELETE') {
        return { ok: false, status: 500, json: async () => ({ code: 'ERROR', message: 'boom' }) }
      }
      if (path.includes('/revisions')) return { ok: true, json: async () => [] }
      if (path.includes('/workspaces')) return { ok: true, json: async () => [] }
      return { ok: true, json: async () => SKILL }
    }))

    const router = makeRouter()
    await router.push('/skills/alice/code-review')
    await router.isReady()
    const wrapper = mount(SkillDetailPage, { global: { plugins: [router] } })
    await flushPromises()

    await wrapper.find('[data-action="more-menu"]').trigger('click')
    await wrapper.find('[data-action="delete-item"]').trigger('click')
    await wrapper.find('[data-action="confirm-delete"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').text()).toContain('Could not delete this skill')
    expect(wrapper.find('h1').text()).toBe('Code Review')
  })
})
