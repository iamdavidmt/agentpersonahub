import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import AppFooter from '../src/components/AppFooter.vue'

async function mountFooter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/integrate', component: { template: '<div />' } },
      { path: '/audit', component: { template: '<div />' } },
    ],
  })
  router.push('/')
  await router.isReady()
  return mount(AppFooter, { global: { plugins: [router] } })
}

function mockVersionFetch(deployment: string, version = '1.2.3') {
  return vi.fn(async (url: string) => {
    expect(String(url)).toContain('/version')
    return {
      ok: true,
      status: 200,
      json: async () => ({ version, deployment }),
    } as Response
  })
}

describe('AppFooter version display (#37)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows the running version from GET /version', async () => {
    vi.stubGlobal('fetch', mockVersionFetch('single'))
    const wrapper = await mountFooter()
    await flushPromises()

    const version = wrapper.find('[data-testid="app-version"]')
    expect(version.exists()).toBe(true)
    expect(version.text()).toBe('v1.2.3')
    expect(wrapper.find('[data-testid="update-instructions-link"]').exists()).toBe(true)
  })

  it('update dialog pairs bg-background with text-foreground so its text is not UA black (#45)', async () => {
    vi.stubGlobal('fetch', mockVersionFetch('single'))
    const wrapper = await mountFooter()
    await flushPromises()

    await wrapper.find('[data-testid="update-instructions-link"]').trigger('click')
    await flushPromises()

    // A native <dialog> otherwise inherits the UA CanvasText colour (black,
    // even in dark mode), making the heading/commands black on dark navy.
    const dialog = wrapper.find('dialog')
    expect(dialog.exists()).toBe(true)
    expect(dialog.classes()).toContain('bg-background')
    expect(dialog.classes()).toContain('text-foreground')
  })

  it('update dialog shows single-container pull + recreate commands (not docker restart)', async () => {
    vi.stubGlobal('fetch', mockVersionFetch('single'))
    const wrapper = await mountFooter()
    await flushPromises()

    await wrapper.find('[data-testid="update-instructions-link"]').trigger('click')
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('docker pull ghcr.io/iamdavidmt/agentpersonahub:latest')
    expect(text).toContain('docker stop agent-persona-hub')
    expect(text).toContain('docker run -d --name agent-persona-hub')
    expect(text).toContain('-v persona-data:/data')
    // Recreating is what applies the new image; restart alone would not.
    expect(text).not.toContain('docker restart')
    expect(text).not.toContain('docker compose pull')
  })

  it('update dialog shows from-source compose commands for compose deployments', async () => {
    vi.stubGlobal('fetch', mockVersionFetch('compose'))
    const wrapper = await mountFooter()
    await flushPromises()

    await wrapper.find('[data-testid="update-instructions-link"]').trigger('click')
    await flushPromises()

    const text = wrapper.text()
    // The split api/web/caddy images are no longer published (#40), so the
    // compose stack updates by rebuilding from source, not compose pull.
    expect(text).toContain('git pull')
    expect(text).toContain('docker compose up -d --build')
    expect(text).not.toContain('docker compose pull')
    expect(text).not.toContain('docker stop agent-persona-hub')
  })

  it('update dialog shows host-dev commands for host deployments', async () => {
    vi.stubGlobal('fetch', mockVersionFetch('host'))
    const wrapper = await mountFooter()
    await flushPromises()

    await wrapper.find('[data-testid="update-instructions-link"]').trigger('click')
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('git pull')
    expect(text).toContain('pnpm dev')
    expect(text).not.toContain('docker compose pull')
    expect(text).not.toContain('docker stop agent-persona-hub')
  })

  it('links to the full update docs on GitHub', async () => {
    vi.stubGlobal('fetch', mockVersionFetch('single'))
    const wrapper = await mountFooter()
    await flushPromises()

    await wrapper.find('[data-testid="update-instructions-link"]').trigger('click')
    await flushPromises()

    const link = wrapper.find('[data-testid="update-docs-link"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toContain('github.com/iamdavidmt/agentpersonahub')
    expect(link.attributes('href')).toContain('#updating')
  })

  it('renders no version/links when the version fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('network down')
    }))
    const wrapper = await mountFooter()
    await flushPromises()

    expect(wrapper.find('[data-testid="app-version"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="update-instructions-link"]').exists()).toBe(false)
    // Footer itself still renders (brand + nav links).
    expect(wrapper.text()).toContain('Agent Persona Hub')
    expect(wrapper.text()).toContain('Integrate via MCP')
  })

  it('displays sha build versions without a v prefix', async () => {
    vi.stubGlobal('fetch', mockVersionFetch('compose', 'sha-0123456'))
    const wrapper = await mountFooter()
    await flushPromises()

    expect(wrapper.find('[data-testid="app-version"]').text()).toBe('sha-0123456')
  })
})
