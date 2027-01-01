import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { router } from '../src/router/index.js'
import AppNav from '../src/components/AppNav.vue'

describe('legacy routes redirect to new homes', () => {
  it('redirects /agents, /my-agents, /my-agents/new', async () => {
    await router.push('/agents')
    expect(router.currentRoute.value.path).toBe('/personas')

    await router.push('/my-agents')
    expect(router.currentRoute.value.path).toBe('/personas')
    expect(router.currentRoute.value.query['filter']).toBe('mine')

    await router.push('/my-agents/new')
    expect(router.currentRoute.value.path).toBe('/personas/new')
  })

  it('redirects /my-personas, /my-personas/new', async () => {
    await router.push('/my-personas')
    expect(router.currentRoute.value.path).toBe('/personas')
    expect(router.currentRoute.value.query['filter']).toBe('mine')

    await router.push('/my-personas/new')
    expect(router.currentRoute.value.path).toBe('/personas/new')
  })

  it('redirects /my-skills, /my-skills/new', async () => {
    await router.push('/my-skills')
    expect(router.currentRoute.value.path).toBe('/skills')
    expect(router.currentRoute.value.query['filter']).toBe('mine')

    await router.push('/my-skills/new')
    expect(router.currentRoute.value.path).toBe('/skills/new')
  })

  it('redirects /explore to /', async () => {
    await router.push('/explore')
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('legacy routes take precedence over catch-all /:username', async () => {
    await router.push('/my-personas')
    await router.push('/my-skills')
    await router.push('/explore')
    expect(router.currentRoute.value.path).not.toBe('/my-personas')
    expect(router.currentRoute.value.path).not.toBe('/my-skills')
    expect(router.currentRoute.value.path).not.toBe('/explore')
  })

  it('populates username and personaSlug params on persona detail, revision, and edit routes', () => {
    const detail = router.resolve('/alice/code-reviewer')
    expect(detail.params['username']).toBe('alice')
    expect(detail.params['personaSlug']).toBe('code-reviewer')

    const rev = router.resolve('/alice/code-reviewer/2')
    expect(rev.params['username']).toBe('alice')
    expect(rev.params['personaSlug']).toBe('code-reviewer')
    expect(rev.params['revisionRef']).toBe('2')

    const edit = router.resolve('/alice/code-reviewer/edit')
    expect(edit.params['username']).toBe('alice')
    expect(edit.params['personaSlug']).toBe('code-reviewer')
  })
})

describe('AppNav links reflect new structure', () => {
  it('shows Personas, Skills, Workspaces, Integrate, Audit log', () => {
    const wrapper = mount(AppNav, { global: { plugins: [router] } })
    expect(wrapper.text()).toContain('Agent Persona Hub')
    const links = wrapper.findAll('a')
    const byText = (text: string) => links.find((a) => a.text().trim() === text)

    expect(byText('Personas')?.attributes('href')).toBe('/personas')
    expect(byText('Skills')?.attributes('href')).toBe('/skills')
    expect(byText('Workspaces')?.attributes('href')).toBe('/workspaces')
    expect(byText('Integrate')?.attributes('href')).toBe('/integrate')
    expect(byText('Audit log')?.attributes('href')).toBe('/audit')

    // Old links removed
    expect(byText('Explore')).toBeUndefined()
    expect(byText('My Personas')).toBeUndefined()
    expect(byText('My Skills')).toBeUndefined()
  })
})