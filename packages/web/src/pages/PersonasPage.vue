<script setup lang="ts">
import { ref, onMounted, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, currentWorkspaceId } from '@/api/client.js'
import PersonaCard from '@/components/PersonaCard.vue'
import { fetchWorkspaces, workspaceNameMap } from '@/lib/workspace.js'
import type { Agent, Workspace } from '@agenthub/shared'

type PersonaFilter = 'all' | 'mine'
type ScopeKindFilter = 'available' | 'global' | 'workspace'

const FILTERS: Array<{ id: PersonaFilter; label: string; hint: string }> = [
  { id: 'all', label: 'All personas', hint: 'Every persona in this registry.' },
  { id: 'mine', label: 'Mine', hint: 'Items created with your username.' },
]

const SCOPE_FILTERS: Array<{ id: ScopeKindFilter; label: string }> = [
  { id: 'available', label: 'All available' },
  { id: 'global', label: 'Global' },
  { id: 'workspace', label: 'This workspace' },
]

const route = useRoute()
const router = useRouter()
const agents = ref<Agent[]>([])
const search = ref('')
const loading = ref(true)
const error = ref('')
const filter = ref<PersonaFilter>(route.query['filter'] === 'mine' ? 'mine' : 'all')
const scopeKind = ref<ScopeKindFilter>('available')
const workspaces = ref<Workspace[]>([])
const workspaceNames = computed(() => workspaceNameMap(workspaces.value))
const activeWorkspaceId = currentWorkspaceId()

const activeHint = computed(() => FILTERS.find((f) => f.id === filter.value)?.hint ?? '')

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (filter.value === 'mine') params.set('scope', 'mine')
    if (scopeKind.value !== 'available') params.set('scopeKind', scopeKind.value)
    if (search.value) params.set('search', search.value)
    const qs = params.toString()
    agents.value = await api.get<Agent[]>(qs ? `/agents?${qs}` : '/agents')
  } catch {
    error.value = 'Could not reach the API. Is `pnpm dev` running?'
  } finally {
    loading.value = false
  }
}

async function setScopeKind(next: ScopeKindFilter): Promise<void> {
  scopeKind.value = next
  await load()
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

onMounted(async () => {
  await Promise.all([load(), fetchWorkspaces().then((ws) => { workspaces.value = ws })])
})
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

    <div class="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Filter by scope">
      <button
        v-for="option in SCOPE_FILTERS"
        :key="option.id"
        type="button"
        :data-scope-kind="option.id"
        :aria-pressed="scopeKind === option.id"
        class="rounded-md px-3 py-1.5 text-sm font-medium"
        :class="scopeKind === option.id
          ? 'bg-primary text-primary-foreground'
          : 'border border-border hover:bg-muted'"
        @click="setScopeKind(option.id)"
      >
        {{ option.label }}
      </button>
      <span v-if="scopeKind === 'workspace' && !activeWorkspaceId" class="text-sm text-muted-foreground">
        No active workspace — pick one in the nav to see its personas.
      </span>
      <span v-if="activeWorkspaceId" class="text-sm text-muted-foreground">
        Global personas can be cloned into your active workspace from their profile.
      </span>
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
      <PersonaCard v-for="agent in agents" :key="agent.id" :agent="agent" :workspace-name="agent.workspaceId ? workspaceNames.get(agent.workspaceId) : undefined" />
    </div>
  </div>
</template>
