import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import SkillEditorForm from '../src/components/SkillEditorForm.vue'
import SkillDetailPage from '../src/pages/SkillDetailPage.vue'
import type { Skill } from '@agenthub/shared'

type Payload = { files: Array<{ path: string; content: string }> }

const SKILL: Skill = {
  id: 'skill-1',
  slug: 'bundled',
  username: 'alice',
  name: 'Bundled skill',
  description: 'Has supporting files',
  instructions: 'See references/guide.md',
  tags: [],
  files: [
    { path: 'references/guide.md', content: '# Guide' },
    { path: 'scripts/check.sh', content: 'echo ok' },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

describe('SkillEditorForm supporting documents', () => {
  it('adds references and scripts with sensible defaults and submits them', async () => {
    const onSubmit = vi.fn(async () => {})
    const wrapper = mount(SkillEditorForm, { props: { title: 'Create skill', onSubmit } })

    await wrapper.find('[data-action="add-reference"]').trigger('click')
    await wrapper.find('[data-action="add-script"]').trigger('click')
    const paths = wrapper.findAll('[data-skill-file-path]')
    expect(paths).toHaveLength(2)
    expect((paths[0]!.element as HTMLInputElement).value).toBe('references/new-file.md')
    expect((paths[1]!.element as HTMLInputElement).value).toBe('scripts/new-script.sh')

    await paths[0]!.setValue('references/guide.md')
    await wrapper.findAll('[data-skill-file-content]')[0]!.setValue('# Guide')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()

    expect(onSubmit).toHaveBeenCalledTimes(1)
    const payload = onSubmit.mock.calls[0]![0] as Payload
    expect(payload.files).toEqual([
      { path: 'references/guide.md', content: '# Guide' },
      { path: 'scripts/new-script.sh', content: '' },
    ])
    expect(wrapper.find('[data-testid="skill-files-help"]').text()).toContain('256 KB')
  })

  it('loads existing files into the form and removes them', async () => {
    const onSubmit = vi.fn(async () => {})
    const wrapper = mount(SkillEditorForm, {
      props: { title: 'Edit skill', initialSkill: SKILL, onSubmit },
    })
    expect(wrapper.findAll('[data-skill-file-path]')).toHaveLength(2)

    await wrapper.find('[data-action="remove-file-0"]').trigger('click')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    const payload = onSubmit.mock.calls[0]![0] as Payload
    expect(payload.files).toEqual([{ path: 'scripts/check.sh', content: 'echo ok' }])
  })

  it('shows invalid-path and server validation messages', async () => {
    const onSubmit = vi.fn(async () => {})
    const wrapper = mount(SkillEditorForm, { props: { title: 'Create skill', onSubmit } })

    await wrapper.find('[data-action="add-reference"]').trigger('click')
    await wrapper.find('[data-skill-file-path]').setValue('README.md')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(wrapper.find('[data-testid="skill-form-error"]').text()).toContain('Invalid file path')
    expect(onSubmit).not.toHaveBeenCalled()

    await wrapper.find('[data-skill-file-path]').setValue('references/guide.md')
    onSubmit.mockImplementationOnce(async () => {
      throw new Error('File "references/guide.md" exceeds the 256 KB limit.')
    })
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(wrapper.find('[data-testid="skill-form-error"]').text()).toContain('exceeds the 256 KB limit')
  })
})

describe('SkillDetailPage supporting documents', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = String(url)
      if (path.includes('/revisions')) return { ok: true, json: async () => [] }
      if (path.includes('/workspaces')) return { ok: true, json: async () => [] }
      return { ok: true, json: async () => SKILL }
    }))
  })

  it('lists each supporting file with an inline download link', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/skills/:username/:skillSlug', component: SkillDetailPage },
        { path: '/skills/:username/:skillSlug/:revisionRef', component: SkillDetailPage },
      ],
    })
    router.push('/alice/bundled')
    await router.isReady()
    const wrapper = mount(SkillDetailPage, { global: { plugins: [router] } })
    await flushPromises()

    const section = wrapper.find('[data-testid="skill-files"]')
    expect(section.text()).toContain('references/guide.md')
    expect(section.text()).toContain('scripts/check.sh')
    const links = section.findAll('[data-action="download-file"]')
    expect(links).toHaveLength(2)
    expect(links[0]!.attributes('download')).toBe('guide.md')
    expect(links[0]!.attributes('href')).toContain('data:text/plain')
  })
})
