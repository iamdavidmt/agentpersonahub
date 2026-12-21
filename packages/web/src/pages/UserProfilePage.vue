<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { api } from '@/api/client.js'
import PersonaCard from '@/components/PersonaCard.vue'
import SkillCard from '@/components/SkillCard.vue'
import type { PersonaRecord, Skill } from '@agenthub/shared'

const route = useRoute()
const username = String(route.params['username'])
const agents = ref<PersonaRecord[]>([])
const skills = ref<Skill[]>([])
const error = ref('')

onMounted(async () => {
  try {
    agents.value = await api.get<PersonaRecord[]>(`/personas?username=${encodeURIComponent(username)}`)
    skills.value = await api.get<Skill[]>(`/skills?username=${encodeURIComponent(username)}`)
  } catch {
    error.value = 'Could not load this creator’s items.'
  }
})
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
    <p v-if="error" class="text-destructive">{{ error }}</p>
    <template v-else>
      <h1 class="text-3xl font-bold tracking-tight">@{{ username }}</h1>
      <p class="mt-1 text-muted-foreground">
        Items created with the username “{{ username }}”.
      </p>

      <h2 class="mt-10 text-xl font-semibold">Personas</h2>
      <div class="mt-3 border-t border-border">
        <PersonaCard v-for="agent in agents" :key="agent.id" :agent="agent" />
      </div>
      <p v-if="agents.length === 0" class="mt-2 text-sm text-muted-foreground">None yet.</p>

      <h2 class="mt-10 text-xl font-semibold">Skills</h2>
      <div class="mt-3 border-t border-border">
        <SkillCard v-for="skill in skills" :key="skill.id" :skill="skill" />
      </div>
      <p v-if="skills.length === 0" class="mt-2 text-sm text-muted-foreground">None yet.</p>
    </template>
  </div>
</template>
