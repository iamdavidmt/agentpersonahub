import { describe, it, expect, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import IntegratePage from '../src/pages/IntegratePage.vue'

describe('IntegratePage', () => {
  it('shows MCP connection setup, capabilities and identity guidance', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/integrate', component: IntegratePage }],
    })
    router.push('/integrate')
    await router.isReady()
    const wrapper = mount(IntegratePage, { global: { plugins: [router] } })

    expect(wrapper.find('[data-testid="custom-host-input"]').exists()).toBe(true)
    expect(wrapper.find('[data-action="check-connection"]').exists()).toBe(true)
    const text = wrapper.text()
    expect(text).toContain('personas://catalog')
    expect(text).toContain('load_persona')
    expect(text).toContain('get_persona_record')
    expect(text).toContain('io.modelcontextprotocol/skills')
    expect(text).toContain('skills/list')
    expect(text).toContain('Identity')
    expect(text).toContain('X-Username')
  })

  it('has a single copy button that copies llms.txt instructions for the chosen host', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/integrate', component: IntegratePage }],
    })
    router.push('/integrate')
    await router.isReady()
    const wrapper = mount(IntegratePage, { global: { plugins: [router] } })

    // No per-URL copy buttons any more
    expect(wrapper.findAll('[data-copy]').length).toBe(0)

    await wrapper.find('[data-testid="custom-host-input"]').setValue('192.168.1.42:3001')
    await wrapper.find('[data-action="copy-instructions"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledTimes(1)
    const copied = String(writeText.mock.calls[0]![0])
    expect(copied).toContain('http://192.168.1.42:3001/llms.txt')
    expect(copied).toContain('follow its instructions')
    // The copied setup tells the agent to install the bootstrap skill on connect
    expect(copied).toContain('get_skill')
    expect(copied).toContain('agentpersonahub/using-agent-persona-hub')
    expect(copied).not.toContain('agenthub')
    // ...but accounts for instances with no skills yet (#35)
    expect(copied).toContain('not found')
    expect(copied).toContain('automatically discover and apply relevant skills')
  })
})
