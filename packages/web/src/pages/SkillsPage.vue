<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { api, currentWorkspaceId } from '@/api/client.js'
import SkillCard from '@/components/SkillCard.vue'
import { fetchWorkspaces, workspaceNameMap } from '@/lib/workspace.js'
import type { Skill, Workspace } from '@agenthub/shared'

type ScopeKindFilter = 'available' | 'global' | 'workspace'

const SCOPE_FILTERS: Array<{ id: ScopeKindFilter; label: string }> = [
  { id: 'available', label: 'All available' },
  { id: 'global', label: 'Global' },
  { id: 'workspace', label: 'This workspace' },
]

const skills = ref<Skill[]>([])
const search = ref('')
const loading = ref(true)
const error = ref('')
const scopeKind = ref<ScopeKindFilter>('available')
const workspaces = ref<Workspace[]>([])
const workspaceNames = computed(() => workspaceNameMap(workspaces.value))
const activeWorkspaceId = currentWorkspaceId()

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (scopeKind.value !== 'available') params.set('scopeKind', scopeKind.value)
    if (search.value) params.set('search', search.value)
    const qs = params.toString()
    skills.value = await api.get<Skill[]>(qs ? `/skills?${qs}` : '/skills')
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

onMounted(async () => {
  await Promise.all([load(), fetchWorkspaces().then((ws) => { workspaces.value = ws })])
})
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
    <h1 class="text-3xl font-bold tracking-tight">Skills</h1>
    <p class="mt-2 text-muted-foreground">Browse reusable skills.</p>

    <div class="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label="Filter by scope">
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
        No active workspace — pick one in the nav to see its skills.
      </span>
      <span v-if="activeWorkspaceId" class="text-sm text-muted-foreground">
        Global skills can be cloned into your active workspace from their page.
      </span>
    </div>

    <form class="mt-4 flex gap-2" @submit.prevent="load">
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
      <SkillCard v-for="skill in skills" :key="skill.id" :skill="skill" :workspace-name="skill.workspaceId ? workspaceNames.get(skill.workspaceId) : undefined" />
    </div>
  </div>
</template>
