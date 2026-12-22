import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import HomePage from '../src/pages/HomePage.vue'
import type { PersonaRecord } from '@agenthub/shared'

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/', component: HomePage }],
})

function stubFetch(impl: () => Promise<{ ok: boolean; json: () => Promise<unknown> }>): void {
  vi.stubGlobal('fetch', vi.fn(impl))
}

function stubAgents(payload: unknown): void {
  stubFetch(async () => ({ ok: true, json: async () => payload }))
}

const agentFixture = (overrides: Partial<PersonaRecord>): PersonaRecord => ({
  id: 'x',
  slug: 'x',
  username: 'ada',
  name: 'X',
  description: 'desc',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
}) as PersonaRecord

beforeEach(() => {
  // Default: empty registry, so the older static tests never hit the network.
  stubAgents([])
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('HomePage', () => {
  it('renders the platform headline', () => {
    const wrapper = mount(HomePage, {
      global: {
        plugins: [router],
      },
    })
    expect(wrapper.text()).toContain('Your private home for AI personas and skills.')
  })

  it('builds explicit MCP and llms.txt URLs from a custom host', async () => {
    const wrapper = mount(HomePage, {
      global: {
        plugins: [router],
      },
    })
    const input = wrapper.find('[data-testid="custom-host-input"]')
    expect(input.exists()).toBe(true)

    await input.setValue('192.168.1.42:3001')
    expect(wrapper.text()).toContain('http://192.168.1.42:3001/mcp')
    expect(wrapper.find('a[href="http://192.168.1.42:3001/llms.txt"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('"url": "http://192.168.1.42:3001/mcp"')

    await input.setValue('https://api.example.com/')
    expect(wrapper.text()).toContain('https://api.example.com/mcp')
    expect(wrapper.text()).not.toContain('example.com//mcp')
    expect(wrapper.find('a[href="https://api.example.com/llms.txt"]').exists()).toBe(true)
  })

  it('renders explore and get started links', () => {
    const wrapper = mount(HomePage, {
      global: {
        plugins: [router],
      },
    })
    expect(wrapper.text()).toContain('Browse personas')
    expect(wrapper.text()).toContain('Get Started')
  })

  it('get started links to the on-page connect instructions, with detail', () => {
    const wrapper = mount(HomePage, {
      global: {
        plugins: [router],
      },
    })

    // Get Started stays on the home page, anchored at the MCP connect section
    const getStarted = wrapper.findAll('a').find((a) => a.text().includes('Get Started'))
    expect(getStarted?.attributes('href')).toBe('/#connect')

    const section = wrapper.find('#connect')
    expect(section.exists()).toBe(true)
    const text = section.text()
    // The detailed steps: host, copy llms.txt instructions, skill install, verify
    expect(text).toContain('get_skill')
    expect(text).toContain('agentpersonahub/using-agent-persona-hub')
    expect(text).not.toContain('agenthub')
    // A fresh instance may have no skills yet; that must not dead-end the agent (#35)
    expect(text).toContain('no skills or personas yet')
    expect(text).toContain('not found')
    expect(text).toContain('Check connection')
    expect(text).toContain('X-Username')
    // ...and a route onward to the full integration guide
    expect(section.find('a[href="/integrate"]').exists()).toBe(true)
  })
})

describe('HomePage persona showcase', () => {
  const ada = agentFixture({
    id: '1',
    slug: 'ada-the-analyst',
    username: 'ada',
    name: 'Ada Analyst',
    description: 'Turns messy data into decisions.',
    licence: 'MIT',
    revision: 4,
    persona: {
      name: 'Ada',
      identity: { summary: 'Curious data analyst.' },
      audience: { primary: 'Founders' },
      role: { title: 'Data Analyst' },
      expertise: { primary: ['SQL', 'Storytelling'] },
    },
  })
  const marco = agentFixture({
    id: '2',
    slug: 'chef-bot',
    username: 'marco',
    name: 'Chef Marco',
    description: 'Cooking help.',
    revision: 2,
    persona: {
      name: 'Marco',
      bio: 'Home-chef mentor.',
      role: { title: 'Chef' },
      expertise: { primary: ['Knife skills'] },
    },
  })
  const plain = agentFixture({
    id: '3',
    slug: 'plain-helper',
    username: 'ada',
    name: 'Plain Helper',
    description: 'No persona payload.',
    revision: 1,
  })

  function mountHome() {
    return mount(HomePage, { global: { plugins: [router] } })
  }

  it('shows real registry personas (persona-carriers preferred) linked to their profiles', async () => {
    stubAgents([ada, marco, plain])
    const wrapper = mountHome()
    await flushPromises()

    const cards = wrapper.findAll('[data-testid="showcase-persona"]')
    // Both persona-carrying agents are shown; the persona-less one is not,
    // because the pool prefers agents that actually carry a persona.
    expect(cards).toHaveLength(2)
    const hrefs = cards.map((c) => c.attributes('href')).sort()
    expect(hrefs).toEqual(['/ada/ada-the-analyst', '/marco/chef-bot'])

    const text = cards.map((c) => c.text()).join('\n')
    expect(text).toContain('Ada')
    expect(text).toContain('Curious data analyst.')
    expect(text).toContain('Data Analyst')
    expect(text).toContain('Founders')
    expect(text).toContain('rev 4')
    expect(text).toContain('Marco')
    expect(text).toContain('Home-chef mentor.')
    // No phantom persona and no removed version/visibility concepts.
    expect(text).not.toContain('Rob')
    expect(text).not.toContain('1.0.0')
    expect(text).not.toContain('Senior Product Advisor')
    expect(wrapper.find('[data-testid="persona-showcase-empty"]').exists()).toBe(false)
  })

  it('caps the showcase at three random personas, all linked to real agents', async () => {
    const many = Array.from({ length: 5 }, (_, i) =>
      agentFixture({
        id: `id-${i}`,
        slug: `agent-${i}`,
        username: `user${i}`,
        name: `Persona ${i}`,
        revision: i + 1,
        persona: { name: `Persona ${i}`, identity: { summary: `Summary ${i}` } },
      }),
    )
    stubAgents(many)
    const wrapper = mountHome()
    await flushPromises()

    const cards = wrapper.findAll('[data-testid="showcase-persona"]')
    expect(cards).toHaveLength(3)
    const hrefs = cards.map((c) => c.attributes('href'))
    expect(new Set(hrefs).size).toBe(3)
    for (const href of hrefs) {
      expect(many.some((a) => `/${a.username}/${a.slug}` === href)).toBe(true)
    }
  })

  it('shows a create-first-agent invite when the registry is empty', async () => {
    stubAgents([])
    const wrapper = mountHome()
    await flushPromises()

    expect(wrapper.findAll('[data-testid="showcase-persona"]')).toHaveLength(0)
    const empty = wrapper.find('[data-testid="persona-showcase-empty"]')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain('No personas yet')
    expect(empty.text()).toContain('Create your first persona')
    expect(empty.find('a[href="/personas/new"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Senior Product Advisor')
  })

  it('degrades gracefully when the registry cannot be reached', async () => {
    stubFetch(async () => ({ ok: false, json: async () => ({ code: 'UNKNOWN', message: 'boom' }) }))
    const wrapper = mountHome()
    await flushPromises()

    expect(wrapper.findAll('[data-testid="showcase-persona"]')).toHaveLength(0)
    const failure = wrapper.find('[data-testid="persona-showcase-error"]')
    expect(failure.exists()).toBe(true)
    expect(failure.text()).toContain('Could not load personas from the registry')
  })

  it('shows a loading state while the registry responds', () => {
    stubFetch(() => new Promise(() => undefined))
    const wrapper = mountHome()
    expect(wrapper.find('[data-testid="persona-showcase-loading"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Senior Product Advisor')
  })
})
