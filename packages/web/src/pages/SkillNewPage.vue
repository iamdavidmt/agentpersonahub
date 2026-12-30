<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter, RouterLink } from 'vue-router'
import { api, currentWorkspaceId, setWorkspaceId } from '@/api/client.js'
import SkillEditorForm, { type SkillEditorPayload } from '@/components/SkillEditorForm.vue'
import { fetchWorkspaces } from '@/lib/workspace.js'
import type { Skill, Workspace } from '@agenthub/shared'

const router = useRouter()
const workspaces = ref<Workspace[]>([])
// Default destination: the active workspace, else the global library.
const destination = ref(currentWorkspaceId())
const githubUrl = ref('')
const importing = ref(false)
const importError = ref('')
const zipInputRef = ref<HTMLInputElement | null>(null)

function onDestinationChange(): void {
  setWorkspaceId(destination.value)
}

onMounted(async () => {
  workspaces.value = await fetchWorkspaces()
  if (destination.value && !workspaces.value.some((w) => w.id === destination.value)) {
    destination.value = ''
  }
})

async function create(payload: SkillEditorPayload): Promise<void> {
  await api.post('/skills', {
    ...payload,
    scope: destination.value ? 'workspace' : 'global',
    workspaceId: destination.value || undefined,
  })
  await router.push('/skills?filter=mine')
}

async function importZip(event: Event): Promise<void> {
  importError.value = ''
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  importing.value = true
  try {
    const params = new URLSearchParams()
    params.set('scope', destination.value ? 'workspace' : 'global')
    if (destination.value) params.set('workspaceId', destination.value)
    const buf = await file.arrayBuffer()
    const created = await api.postBinary<Skill>(`/skills/import?${params.toString()}`, buf, 'application/zip')
    await router.push(`/skills/${created.username}/${created.slug}`)
  } catch (err) {
    importError.value = err instanceof Error ? err.message : 'Could not import ZIP package.'
  } finally {
    importing.value = false
    input.value = ''
  }
}

async function importFromGitHub(): Promise<void> {
  if (!githubUrl.value.trim()) return
  importError.value = ''
  importing.value = true
  try {
    const created = await api.post<Skill>('/skills/import/github', {
      url: githubUrl.value.trim(),
      scope: destination.value ? 'workspace' : 'global',
      workspaceId: destination.value || undefined,
    })
    await router.push(`/skills/${created.username}/${created.slug}`)
  } catch (err) {
    importError.value = err instanceof Error ? err.message : 'Could not import from GitHub.'
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-10">
    <RouterLink to="/skills?filter=mine" class="text-sm text-muted-foreground hover:text-foreground">
      ← Back to Skills
    </RouterLink>
    <h1 class="mt-4 text-2xl font-bold tracking-tight">New skill</h1>
    <p class="mt-1 text-muted-foreground">
      A reusable skill personas can read with <code>get_skill</code> and follow.
      It is stamped with your username as creator and recorded in the audit log.
    </p>
    <label class="mt-4 block max-w-sm">
      <span class="text-xs font-medium text-muted-foreground">Destination</span>
      <select
        v-model="destination"
        data-testid="skill-destination"
        aria-label="Save skill to"
        class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        @change="onDestinationChange"
      >
        <option value="">Global library</option>
        <option v-for="ws in workspaces" :key="ws.id" :value="ws.id">{{ ws.name }}</option>
      </select>
      <span class="mt-1 block text-xs text-muted-foreground">
        {{ destination ? 'This skill will belong to the selected workspace only.' : 'This skill will be available everywhere.' }}
      </span>
    </label>

    <section class="mt-6 rounded-lg border border-border bg-muted/20 p-4" data-testid="skill-import-panel">
      <h2 class="text-sm font-semibold">Import existing skill package</h2>
      <p class="mt-1 text-xs text-muted-foreground">
        Upload a <code>.zip</code> skill package (containing <code>SKILL.md</code>) or snapshot-import from a public GitHub repository URL.
      </p>
      <p v-if="importError" data-testid="skill-import-error" class="mt-2 text-xs text-destructive">{{ importError }}</p>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-action="import-zip"
          :disabled="importing"
          class="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
          @click="zipInputRef?.click()"
        >
          {{ importing ? 'Importing…' : 'Upload .zip package' }}
        </button>
        <input ref="zipInputRef" type="file" accept=".zip,application/zip" data-testid="skill-zip-upload" class="hidden" @change="importZip" />
        <form class="flex flex-1 min-w-[240px] items-center gap-2" @submit.prevent="importFromGitHub">
          <input
            v-model="githubUrl"
            data-testid="github-import-url"
            placeholder="https://github.com/owner/repo/tree/main/skills/my-skill"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs"
          />
          <button
            type="submit"
            data-action="import-github"
            :disabled="importing || !githubUrl.trim()"
            class="shrink-0 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
          >
            Import GitHub
          </button>
        </form>
      </div>
    </section>

    <div class="mt-6">
      <SkillEditorForm
        title="Create skill"
        submit-label="Create skill"
        :on-submit="create"
        @cancel="router.push('/skills?filter=mine')"
      />
    </div>
  </div>
</template>
