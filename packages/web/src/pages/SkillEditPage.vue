<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { api } from '@/api/client.js'
import SkillEditorForm, { type SkillEditorPayload } from '@/components/SkillEditorForm.vue'
import type { Skill } from '@agenthub/shared'

const route = useRoute()
const router = useRouter()
const skill = ref<Skill | null>(null)
const error = ref('')
const username = String(route.params['username'])
const slug = String(route.params['skillSlug'])
const detailPath = `/skills/${username}/${slug}`

onMounted(async () => {
  try {
    skill.value = await api.get<Skill>(`/skills/${username}/${slug}`)
  } catch {
    error.value = 'Skill not found.'
  }
})

async function save(payload: SkillEditorPayload): Promise<void> {
  if (!skill.value) return
  await api.put(`/skills/${skill.value.id}`, payload)
  await router.push(detailPath)
}
</script>

<template>
  <div class="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8 py-10">
    <RouterLink :to="detailPath" class="text-sm text-muted-foreground hover:text-foreground">
      ← Back to skill
    </RouterLink>

    <p v-if="error" class="mt-6 text-destructive">{{ error }}</p>
    <p v-else-if="!skill" class="mt-6 text-muted-foreground">Loading…</p>

    <template v-else>
      <h1 class="mt-4 text-2xl font-bold tracking-tight">Edit skill</h1>
      <p class="mt-1 text-muted-foreground">
        {{ skill.name }} · Changes are audit-logged under your username.
      </p>
      <div class="mt-6">
        <SkillEditorForm
          :title="`Edit ${skill.name}`"
          :initial-skill="skill"
          submit-label="Save skill"
          :on-submit="save"
          @cancel="router.push(detailPath)"
        />
      </div>
    </template>
  </div>
</template>
