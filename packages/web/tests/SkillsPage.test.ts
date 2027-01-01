import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import SkillsPage from '../src/pages/SkillsPage.vue'
import type { Skill } from '@agenthub/shared'

const SKILL_MINE: Skill = {
  id: 'skill-mine',
  slug: 'my-skill',
  username: 'localdev',
  name: 'My Skill',
  description: 'A skill owned by the current user.',
  tags: ['local'],
  scope: 'global',
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
}

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/skills', component: SkillsPage },
      { path: '/skills/new', component: { template: '<div />' } },
      { path: '/skills/:username/:skillSlug', component: { template: '<div />' } },
      { path: '/skills/:username/:skillSlug/edit', component: { template: '<div />' } },
    ],
  })
}

describe('SkillsPage', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it('allows editing and deleting a skill in Mine view', async () => {
    let deleted = false
    const calls: Array<{ url: string; method: string }> = []

    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url)
      const method = init?.method ?? 'GET'
      calls.push({ url: path, method })
      if (method === 'DELETE') {
        deleted = true
        return { ok: true, json: async () => ({ message: 'Skill deleted.' }) }
      }
      if (path.includes('/workspaces')) return { ok: true, json: async () => [] }
      return { ok: true, json: async () => (deleted ? [] : [SKILL_MINE]) }
    }))

    const router = makeRouter()
    await router.push('/skills?filter=mine')
    await router.isReady()
    const wrapper = mount(SkillsPage, { global: { plugins: [router] } })
    await flushPromises()

    const row = wrapper.find('[data-item-id="skill-mine"]')
    expect(row.exists()).toBe(true)
    expect(row.find('[data-action="edit-item"]').attributes('href')).toBe('/skills/localdev/my-skill/edit')

    await row.find('[data-action="more-menu"]').trigger('click')
    await row.find('[data-action="delete-item"]').trigger('click')
    await row.find('[data-action="cancel-delete"]').trigger('click')
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)

    await row.find('[data-action="delete-item"]').trigger('click')
    await row.find('[data-action="confirm-delete"]').trigger('click')
    await flushPromises()

    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/skills/skill-mine'))).toBe(true)
    expect(wrapper.find('[data-item-id="skill-mine"]').exists()).toBe(false)
  })
})
