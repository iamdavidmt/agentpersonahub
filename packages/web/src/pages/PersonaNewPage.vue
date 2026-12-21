<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter, RouterLink } from 'vue-router'
import { api, currentWorkspaceId, setWorkspaceId } from '@/api/client.js'
import PersonaEditorForm from '@/components/PersonaEditorForm.vue'
import { fetchWorkspaces } from '@/lib/workspace.js'
import type { AgentEditorPayload } from '@/lib/persona.js'
import type { Workspace } from '@agenthub/shared'

const router = useRouter()
const workspaces = ref<Workspace[]>([])
// Default destination: the active workspace, else the global library.
const destination = ref(currentWorkspaceId())

function onDestinationChange(): void {
  // Keep the session context in step with the deliberate destination.
  setWorkspaceId(destination.value)
}

onMounted(async () => {
  workspaces.value = await fetchWorkspaces()
  if (destination.value && !workspaces.value.some((w) => w.id === destination.value)) {
    destination.value = ''
  }
})

async function create(payload: AgentEditorPayload): Promise<void> {
  await api.post('/personas', {
    ...payload,
    scope: destination.value ? 'workspace' : 'global',
    workspaceId: destination.value || undefined,
  })
  await router.push('/personas?filter=mine')
}
</script>

<template>
  <div class="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-10">
    <RouterLink to="/personas?filter=mine" class="text-sm text-muted-foreground hover:text-foreground">
      ← Back to Personas
    </RouterLink>
    <h1 class="mt-4 text-2xl font-bold tracking-tight">New persona</h1>
    <p class="mt-1 text-muted-foreground">
      A persona is who it serves and how it behaves — skills and tools attach
      separately. Created under your username and recorded in the audit log.
    </p>
    <label class="mt-4 block max-w-sm">
      <span class="text-xs font-medium text-muted-foreground">Destination</span>
      <select
        v-model="destination"
        data-testid="persona-destination"
        aria-label="Save persona to"
        class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        @change="onDestinationChange"
      >
        <option value="">Global library</option>
        <option v-for="ws in workspaces" :key="ws.id" :value="ws.id">{{ ws.name }}</option>
      </select>
      <span class="mt-1 block text-xs text-muted-foreground">
        {{ destination ? 'This persona will belong to the selected workspace only.' : 'This persona will be available everywhere.' }}
      </span>
    </label>
    <div class="mt-6">
      <PersonaEditorForm
        title="Create a new persona"
        submit-label="Create persona"
        :on-submit="create"
        @cancel="router.push('/personas?filter=mine')"
      />
    </div>
  </div>
</template>
