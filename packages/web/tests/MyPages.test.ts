import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import PersonasPage from '../src/pages/PersonasPage.vue'
import SkillsPage from '../src/pages/SkillsPage.vue'
import PersonaNewPage from '../src/pages/PersonaNewPage.vue'
import SkillNewPage from '../src/pages/SkillNewPage.vue'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/personas', component: PersonasPage },
    { path: '/personas/new', component: PersonaNewPage },
    { path: '/skills', component: SkillsPage },
    { path: '/skills/new', component: SkillNewPage },
    { path: '/my-personas', redirect: '/personas?filter=mine' },
    { path: '/my-agents', redirect: '/personas?filter=mine' },
    { path: '/my-personas/new', redirect: '/personas/new' },
    { path: '/my-agents/new', redirect: '/personas/new' },
    { path: '/my-skills', redirect: '/skills?filter=mine' },
    { path: '/my-skills/new', redirect: '/skills/new' },
    { path: '/explore', redirect: '/' },
    { path: '/:username/:agentSlug', component: { template: '<div />' } },
    { path: '/:username/:agentSlug/edit', component: { template: '<div />' } },
    { path: '/skills/:username/:skillSlug', component: { template: '<div />' } },
  ],
})

beforeEach(async () => {
  await router.push('/')
  await router.isReady()
  vi.unstubAllGlobals()
})

describe('Legacy route redirects', () => {
  it('redirects /my-personas to /personas?filter=mine', async () => {
    await router.push('/my-personas')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/personas?filter=mine')
  })

  it('redirects /my-agents to /personas?filter=mine', async () => {
    await router.push('/my-agents')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/personas?filter=mine')
  })

  it('redirects /my-personas/new to /personas/new', async () => {
    await router.push('/my-personas/new')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/personas/new')
  })

  it('redirects /my-agents/new to /personas/new', async () => {
    await router.push('/my-agents/new')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/personas/new')
  })

  it('redirects /my-skills to /skills?filter=mine', async () => {
    await router.push('/my-skills')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/skills?filter=mine')
  })

  it('redirects /my-skills/new to /skills/new', async () => {
    await router.push('/my-skills/new')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/skills/new')
  })

  it('redirects /explore to /', async () => {
    await router.push('/explore')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  it('redirects are declared before catch-all routes', async () => {
    // Ensure legacy routes take precedence over /:username catch-all
    await router.push('/my-personas')
    await flushPromises()
    expect(router.currentRoute.value.path).not.toBe('/my-personas')
  })
})