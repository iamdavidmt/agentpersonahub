<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { api } from '@/api/client.js'
import SkillCard from '@/components/SkillCard.vue'
import type { Skill } from '@agenthub/shared'

const skills = ref<Skill[]>([])
const search = ref('')
const loading = ref(true)
const error = ref('')

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const qs = search.value ? `?search=${encodeURIComponent(search.value)}` : ''
    skills.value = await api.get<Skill[]>(`/skills${qs}`)
  } catch {
    error.value = 'Could not reach the API. Is `pnpm dev` running?'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
    <h1 class="text-3xl font-bold tracking-tight">Skills</h1>
    <p class="mt-2 text-muted-foreground">Browse reusable skills.</p>

    <form class="mt-6 flex gap-2" @submit.prevent="load">
      <input
        v-model="search"
        type="search"
        placeholder="Search skills…"
        class="w-full max-w-md rounded-md border border-input bg-background px-3 py-2 text-sm"
      />
      <button type="submit" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
        Search
      </button>
    </form>

    <p v-if="loading" class="mt-8 text-muted-foreground">Loading skills…</p>
    <p v-else-if="error" class="mt-8 text-destructive">{{ error }}</p>
    <p v-else-if="skills.length === 0" class="mt-8 text-muted-foreground">No skills found.</p>
    <div v-else class="mt-6 border-t border-border">
      <SkillCard v-for="skill in skills" :key="skill.id" :skill="skill" />
    </div>
  </div>
</template>
