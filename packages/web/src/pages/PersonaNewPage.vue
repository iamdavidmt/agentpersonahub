<script setup lang="ts">
import { useRouter, RouterLink } from 'vue-router'
import { api } from '@/api/client.js'
import PersonaEditorForm from '@/components/PersonaEditorForm.vue'
import type { AgentEditorPayload } from '@/lib/persona.js'

const router = useRouter()

async function create(payload: AgentEditorPayload): Promise<void> {
  await api.post('/agents', payload)
  await router.push('/my-personas')
}
</script>

<template>
  <div class="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-10">
    <RouterLink to="/my-personas" class="text-sm text-muted-foreground hover:text-foreground">
      ← Back to My Personas
    </RouterLink>
    <h1 class="mt-4 text-2xl font-bold tracking-tight">New persona</h1>
    <p class="mt-1 text-muted-foreground">
      A persona is who it serves and how it behaves — skills and tools attach
      separately. Created under your username and recorded in the audit log.
    </p>
    <div class="mt-6">
      <PersonaEditorForm
        title="Create a new persona"
        submit-label="Create persona"
        :on-submit="create"
        @cancel="router.push('/my-personas')"
      />
    </div>
  </div>
</template>
