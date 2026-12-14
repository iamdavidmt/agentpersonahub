<script setup lang="ts">
import { ref, onMounted, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '@/api/client.js'
import PersonaCard from '@/components/PersonaCard.vue'
import type { Agent } from '@agenthub/shared'

type PersonaFilter = 'all' | 'mine'

const FILTERS: Array<{ id: PersonaFilter; label: string; hint: string }> = [
  { id: 'all', label: 'All personas', hint: 'Every persona in this registry.' },
  { id: 'mine', label: 'Mine', hint: 'Items created with your username.' },
]

const route = useRoute()
const router = useRouter()
const agents = ref<Agent[]>([])
const search = ref('')
const loading = ref(true)
const error = ref('')
const filter = ref<PersonaFilter>(route.query['filter'] === 'mine' ? 'mine' : 'all')

const activeHint = computed(() => FILTERS.find((f) => f.id === filter.value)?.hint ?? '')

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const qs = search.value ? `search=${encodeURIComponent(search.value)}` : ''
    if (filter.value === 'mine') {
      const mineQs = qs ? `scope=mine&${qs}` : 'scope=mine'
      agents.value = await api.get<Agent[]>(`/agents?${mineQs}`)
    } else {
      agents.value = await api.get<Agent[]>(qs ? `/agents?${qs}` : '/agents')
    }
  } catch {
    error.value = 'Could not reach the API. Is `pnpm dev` running?'
  } finally {
    loading.value = false
  }
}

watch(() => route.query['filter'], (v) => {
  const next: PersonaFilter = v === 'mine' ? 'mine' : 'all'
  if (next !== filter.value) {
    filter.value = next
    void load()
  }
})

async function setFilter(next: PersonaFilter): Promise<void> {
  filter.value = next
  await router.replace({
    path: '/personas',
    query: { ...route.query, filter: next === 'all' ? undefined : next },
  }).catch(() => undefined)
  await load()
}

onMounted(load)
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
    <h1 class="text-3xl font-bold tracking-tight">Personas</h1>
    <p class="mt-2 text-muted-foreground">{{ activeHint }}</p>

    <div class="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label="Filter personas">
      <button
        v-for="option in FILTERS"
        :key="option.id"
        type="button"
        :data-filter="option.id"
        :aria-pressed="filter === option.id"
        class="rounded-md px-3 py-1.5 text-sm font-medium"
        :class="filter === option.id
          ? 'bg-primary text-primary-foreground'
          : 'border border-border hover:bg-muted'"
        @click="setFilter(option.id)"
      >
        {{ option.label }}
      </button>
    </div>

    <form class="mt-4 flex gap-2" @submit.prevent="load">
      <input
        v-model="search"
        type="search"
        placeholder="Search personas…"
        class="w-full max-w-md rounded-md border border-input bg-background px-3 py-2 text-sm"
      />
      <button type="submit" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
        Search
      </button>
    </form>

    <p v-if="loading" class="mt-8 text-muted-foreground">Loading personas…</p>
    <p v-else-if="error" class="mt-8 text-destructive">{{ error }}</p>
    <p v-else-if="agents.length === 0" class="mt-8 text-muted-foreground">No personas found.</p>
    <div v-else class="mt-6 border-t border-border">
      <PersonaCard v-for="agent in agents" :key="agent.id" :agent="agent" />
    </div>
  </div>
</template>
