<script setup lang="ts">
import { ref } from 'vue'
import { validateSkillFiles, type Skill, type SkillFile } from '@agenthub/shared'
import SkillPackageExplorer from './SkillPackageExplorer.vue'

export interface SkillEditorPayload {
  name: string
  description: string
  instructions?: string | undefined
  tags: string[]
  files?: SkillFile[] | undefined
  scope?: 'global' | 'workspace' | undefined
  workspaceId?: string | undefined
}

const props = withDefaults(defineProps<{
  title: string
  initialSkill?: Skill | null
  submitLabel?: string
  onSubmit: (payload: SkillEditorPayload) => Promise<void>
}>(), {
  initialSkill: null,
  submitLabel: 'Save skill',
})

const emit = defineEmits<{ (e: 'cancel'): void }>()

const form = ref({
  name: props.initialSkill?.name ?? '',
  description: props.initialSkill?.description ?? '',
  instructions: props.initialSkill?.instructions ?? '',
  tags: props.initialSkill ? props.initialSkill.tags.join(', ') : '',
})

const files = ref<SkillFile[]>(
  (props.initialSkill?.files ?? []).map((f) => ({
    path: f.path,
    content: f.content,
    ...(f.encoding ? { encoding: f.encoding } : {}),
    ...(f.mimeType ? { mimeType: f.mimeType } : {}),
    ...(f.size !== undefined ? { size: f.size } : {}),
    ...(f.hash ? { hash: f.hash } : {}),
  })),
)

const saving = ref(false)
const localError = ref('')

async function submit(): Promise<void> {
  saving.value = true
  localError.value = ''
  try {
    const cleanedFiles = files.value
      .map((f) => ({
        path: f.path.trim(),
        content: f.content,
        ...(f.encoding ? { encoding: f.encoding } : {}),
        ...(f.mimeType ? { mimeType: f.mimeType } : {}),
      }))
      .filter((f) => f.path !== '')
    const errors = validateSkillFiles(cleanedFiles)
    if (errors.length) {
      localError.value = errors.map((e) => e.message).join(' ')
      return
    }
    await props.onSubmit({
      name: form.value.name,
      description: form.value.description,
      instructions: form.value.instructions || undefined,
      tags: form.value.tags.split(',').map((t) => t.trim()).filter(Boolean),
      files: cleanedFiles,
    })
  } catch (err) {
    // The API returns a specific validation message for bad file paths;
    // show it instead of replacing it with a generic failure.
    const detail = err instanceof Error && err.message ? `: ${err.message}` : ''
    localError.value = `${props.initialSkill ? 'Could not save this skill' : 'Could not create the skill'}${detail}`
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <form class="space-y-3 rounded-lg border border-border bg-background p-5" @submit.prevent="submit">
    <div class="flex items-center justify-between">
      <h2 class="font-semibold">{{ title }}</h2>
      <button
        type="button"
        data-action="close-form"
        class="text-sm text-muted-foreground hover:text-foreground"
        @click="emit('cancel')"
      >
        Cancel
      </button>
    </div>
    <p v-if="localError" data-testid="skill-form-error" class="text-sm text-destructive">{{ localError }}</p>
    <label class="block">
      <span class="text-xs font-medium text-muted-foreground">Name</span>
      <input v-model="form.name" required placeholder="Name" aria-label="Skill name" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
    </label>
    <label class="block">
      <span class="text-xs font-medium text-muted-foreground">Description</span>
      <input v-model="form.description" required placeholder="Short description" aria-label="Skill description" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
    </label>
    <label class="block">
      <span class="text-xs font-medium text-muted-foreground">Instructions (SKILL.md body)</span>
      <textarea v-model="form.instructions" placeholder="Instructions (optional)" aria-label="Skill instructions" rows="4" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
    </label>
    <label class="block">
      <span class="text-xs font-medium text-muted-foreground">Tags</span>
      <input v-model="form.tags" placeholder="Tags, comma separated" aria-label="Skill tags" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
    </label>

    <SkillPackageExplorer
      :files="files"
      :editable="true"
      :skill-name="form.name"
      :instructions="form.instructions"
      @update:files="files = $event"
    />

    <div class="flex gap-2 pt-1">
      <button type="submit" :disabled="saving" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
        {{ saving ? 'Saving…' : submitLabel }}
      </button>
    </div>
  </form>
</template>
