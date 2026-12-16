<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter, RouterLink } from 'vue-router'
import { api, currentWorkspaceId, setWorkspaceId } from '@/api/client.js'
import SkillEditorForm, { type SkillEditorPayload } from '@/components/SkillEditorForm.vue'
import { fetchWorkspaces } from '@/lib/workspace.js'
import type { Workspace } from '@agenthub/shared'

const router = useRouter()
const workspaces = ref<Workspace[]>([])
// Default destination: the active workspace, else the global library.
const destination = ref(currentWorkspaceId())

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
</script>

<template>
  <div class="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8 py-10">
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
