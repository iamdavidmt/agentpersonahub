import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import SkillPackageExplorer from '@/components/SkillPackageExplorer.vue'
import type { SkillFile } from '@agenthub/shared'

describe('SkillPackageExplorer', () => {
  it('renders hierarchical tree with SKILL.md entrypoint, nested dirs, and binary badge', async () => {
    const files: SkillFile[] = [
      { path: 'assets/images/logo.png', content: 'iVBORw0KGgo=', encoding: 'base64', mimeType: 'image/png', size: 8 },
      { path: 'docs/v1/guide.md', content: '# V1 Guide', encoding: 'utf8' },
    ]
    const wrapper = mount(SkillPackageExplorer, {
      props: {
        files,
        editable: false,
        skillName: 'My Skill',
        instructions: 'Follow docs/v1/guide.md',
      },
    })

    expect(wrapper.find('[role="tree"]').exists()).toBe(true)
    expect(wrapper.find('[data-tree-item="SKILL.md"]').attributes('role')).toBe('treeitem')
    expect(wrapper.find('[data-tree-item="SKILL.md"]').exists()).toBe(true)
    expect(wrapper.find('[data-tree-item="assets/images/logo.png"]').text()).toContain('BIN')
    expect(wrapper.find('[data-tree-item="docs/v1/guide.md"]').exists()).toBe(true)

    // Viewer constrains wide content inside the container
    expect(wrapper.html()).toContain('overflow-hidden')
    expect(wrapper.html()).toContain('min-w-0')

    // Select text file
    await wrapper.find('[data-tree-item="docs/v1/guide.md"]').trigger('click')
    expect(wrapper.text()).toContain('# V1 Guide')
    expect(wrapper.text()).toContain('Markdown')
    expect(wrapper.find('pre').classes()).toContain('overflow-auto')

    // Select binary file: renders safe preview/download without corrupt text editor
    await wrapper.find('[data-tree-item="assets/images/logo.png"]').trigger('click')
    expect(wrapper.find('img').exists()).toBe(true)
    expect(wrapper.find('[data-action="download-selected-file"]').attributes('href')).toContain('data:image/png;base64,')
  })

  it('allows adding custom nested relative paths and surfaces validation errors', async () => {
    const files: SkillFile[] = []
    const wrapper = mount(SkillPackageExplorer, {
      props: {
        files,
        editable: true,
        'onUpdate:files': (next: SkillFile[]) => wrapper.setProps({ files: next }),
      },
    })

    await wrapper.find('[data-testid="new-file-path-input"]').setValue('templates/sub/prompt.txt')
    await wrapper.find('[data-action="add-custom-file"]').trigger('click')
    expect(wrapper.find('[data-tree-item="templates/sub/prompt.txt"]').exists()).toBe(true)

    await wrapper.find('[data-testid="new-file-path-input"]').setValue('../escape.txt')
    await wrapper.find('[data-action="add-custom-file"]').trigger('click')
    expect(wrapper.find('[data-testid="explorer-validation-errors"]').text()).toContain('Invalid file path')
  })
})
