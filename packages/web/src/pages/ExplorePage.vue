<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { api } from '@/api/client.js'
import PersonaCard from '@/components/PersonaCard.vue'
import SkillCard from '@/components/SkillCard.vue'
import type { Agent, Skill } from '@agenthub/shared'

const agents = ref<Agent[]>([])
const skills = ref<Skill[]>([])
const error = ref('')

onMounted(async () => {
  try {
    agents.value = await api.get<Agent[]>('/agents')
    skills.value = await api.get<Skill[]>('/skills')
  } catch {
    error.value = 'Could not reach the API. Is `pnpm dev` running?'
  }
})
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
    <h1 class="text-3xl font-bold tracking-tight">Explore</h1>
    <p class="mt-2 text-muted-foreground">Browse the personas and skills in this registry.</p>
    <p v-if="error" class="mt-6 text-destructive">{{ error }}</p>

    <template v-else>
      <h2 class="mt-10 text-xl font-semibold">Personas</h2>
      <div class="mt-3 border-t border-border">
        <PersonaCard v-for="agent in agents" :key="agent.id" :agent="agent" />
      </div>

      <h2 class="mt-12 text-xl font-semibold">Skills</h2>
      <div class="mt-3 border-t border-border">
        <SkillCard v-for="skill in skills" :key="skill.id" :skill="skill" />
      </div>
    </template>
  </div>
</template>
