<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { api } from '@/api/client.js'
import PersonaEditorForm from '@/components/PersonaEditorForm.vue'
import type { AgentEditorPayload } from '@/lib/persona.js'
import type { PersonaRecord } from '@agenthub/shared'

const route = useRoute()
const router = useRouter()

const agent = ref<PersonaRecord | null>(null)
const error = ref('')
const username = String(route.params['username'])
const slug = String(route.params['personaSlug'])

const profilePath = computed(() => `/${username}/${slug}`)

onMounted(async () => {
  try {
    agent.value = await api.get<PersonaRecord>(`/personas/${username}/${slug}`)
  } catch {
    error.value = 'Persona not found.'
  }
})

async function saveAll(payload: AgentEditorPayload): Promise<void> {
  if (!agent.value) return
  await api.put(`/personas/${agent.value.id}`, payload)
  await router.push(profilePath.value)
}

async function saveSection(_sectionId: string, payload: AgentEditorPayload): Promise<void> {
  if (!agent.value) return
  await api.put(`/personas/${agent.value.id}`, payload)
}
</script>

<template>
  <div class="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-10">
    <RouterLink :to="profilePath" class="text-sm text-muted-foreground hover:text-foreground">
      ← Back to profile
    </RouterLink>

    <p v-if="error" class="mt-6 text-destructive">{{ error }}</p>
    <p v-else-if="!agent" class="mt-6 text-muted-foreground">Loading…</p>

    <template v-else-if="agent">
      <h1 class="mt-4 text-2xl font-bold tracking-tight">Edit persona</h1>
      <p class="mt-1 text-muted-foreground">
        {{ agent.name }} · Only the fields you fill in are saved — empty sections are omitted.
        Tip: for AI-assisted refinement, copy the current <code>persona.md</code> from the
        profile's Source view into your AI assistant, then paste the refined text back here.
      </p>

      <div class="mt-6">
        <PersonaEditorForm
          :title="`Edit ${agent.name}`"
          :initial-agent="agent"
          submit-label="Save and view profile"
          :on-submit="saveAll"
          :on-save-section="saveSection"
          @cancel="router.push(profilePath)"
        />
      </div>
    </template>
  </div>
</template>
