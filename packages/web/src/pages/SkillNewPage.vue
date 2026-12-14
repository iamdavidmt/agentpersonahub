<script setup lang="ts">
import { useRouter, RouterLink } from 'vue-router'
import { api } from '@/api/client.js'
import SkillEditorForm, { type SkillEditorPayload } from '@/components/SkillEditorForm.vue'

const router = useRouter()

async function create(payload: SkillEditorPayload): Promise<void> {
  await api.post('/skills', payload)
  await router.push('/my-skills')
}
</script>

<template>
  <div class="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8 py-10">
    <RouterLink to="/my-skills" class="text-sm text-muted-foreground hover:text-foreground">
      ← Back to My Skills
    </RouterLink>
    <h1 class="mt-4 text-2xl font-bold tracking-tight">New skill</h1>
    <p class="mt-1 text-muted-foreground">
      A reusable skill personas can read with <code>get_skill</code> and follow.
      It is stamped with your username as creator and recorded in the audit log.
    </p>
    <div class="mt-6">
      <SkillEditorForm
        title="Create skill"
        submit-label="Create skill"
        :on-submit="create"
        @cancel="router.push('/my-skills')"
      />
    </div>
  </div>
</template>
