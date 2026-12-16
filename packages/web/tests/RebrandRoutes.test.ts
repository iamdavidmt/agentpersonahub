import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { router } from '../src/router/index.js'
import AppNav from '../src/components/AppNav.vue'

describe('legacy agent routes redirect to persona routes', () => {
  it('redirects legacy agent routes and keeps /personas/new on Personas', async () => {
    await router.push('/agents')
    expect(router.currentRoute.value.path).toBe('/personas')

    await router.push('/my-agents')
    expect(router.currentRoute.value.path).toBe('/my-personas')

    await router.push('/my-agents/new')
    expect(router.currentRoute.value.path).toBe('/my-personas/new')

    await router.push('/personas/new')
    expect(router.currentRoute.value.path).toBe('/personas/new')
  })
})

describe('AppNav persona terminology', () => {
  it('links to Personas and My Personas, not Agents', () => {
    const wrapper = mount(AppNav, { global: { plugins: [router] } })
    const links = wrapper.findAll('a')
    const byText = (text: string) => links.find((a) => a.text().trim() === text)

    expect(byText('Personas')?.attributes('href')).toBe('/personas')
    expect(byText('My Personas')?.attributes('href')).toBe('/my-personas')
    // Nav item/legacy redirects remain for now (#245 follow-up owns retirement/removal decisions).
    expect(byText('Agents')).toBeUndefined()
    expect(byText('My Agents')).toBeUndefined()
  })
})
