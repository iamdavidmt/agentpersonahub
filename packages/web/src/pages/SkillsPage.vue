<script setup lang="ts">
import { ref, onMounted, computed, watch, nextTick } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { api, currentWorkspaceId } from '@/api/client.js'
import SkillCard from '@/components/SkillCard.vue'
import { fetchWorkspaces, scopeLabel, workspaceNameMap } from '@/lib/workspace.js'
import type { Skill, Workspace } from '@agenthub/shared'

type SkillFilter = 'all' | 'mine'
type ScopeKindFilter = 'available' | 'global' | 'workspace'
type SortMode = 'updated' | 'name' | 'created'

const FILTERS: Array<{ id: SkillFilter; label: string; hint: string }> = [
  { id: 'all', label: 'All skills', hint: 'Browse reusable skills.' },
  { id: 'mine', label: 'Mine', hint: 'Skills created with your username.' },
]

const SCOPE_FILTERS: Array<{ id: ScopeKindFilter; label: string }> = [
  { id: 'available', label: 'All available' },
  { id: 'global', label: 'Global' },
  { id: 'workspace', label: 'This workspace' },
]

const route = useRoute()
const router = useRouter()
const skills = ref<Skill[]>([])
const search = ref('')
const loading = ref(true)
const error = ref('')
const filter = ref<SkillFilter>(route.query['filter'] === 'mine' ? 'mine' : 'all')
const scopeKind = ref<ScopeKindFilter>('available')
const sortMode = ref<SortMode>('updated')
const workspaces = ref<Workspace[]>([])
const workspaceNames = computed(() => workspaceNameMap(workspaces.value))
const activeWorkspaceId = currentWorkspaceId()

const activeHint = computed(() => FILTERS.find((f) => f.id === filter.value)?.hint ?? '')
const mineMode = computed(() => filter.value === 'mine')

const openMenuId = ref<string | null>(null)
const confirmDeleteId = ref<string | null>(null)

const filteredSkills = computed(() => {
  let list = [...skills.value]
  const q = search.value.trim().toLowerCase()
  if (q) {
    list = list.filter((s) => [s.name, s.slug, s.description, ...s.tags].join(' ').toLowerCase().includes(q))
  }
  if (mineMode.value) {
    switch (sortMode.value) {
      case 'name':
        list.sort((a, b) => a.name.localeCompare(b.name))
        break
      case 'created':
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        break
      default:
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    }
  }
  return list
})

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (filter.value === 'mine') params.set('scope', 'mine')
    if (scopeKind.value !== 'available') params.set('scopeKind', scopeKind.value)
    if (!mineMode.value && search.value) params.set('search', search.value)
    const qs = params.toString()
    const data = await api.get<Skill[]>(qs ? `/skills?${qs}` : '/skills')
    skills.value = Array.isArray(data) ? data : []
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
  const next: SkillFilter = v === 'mine' ? 'mine' : 'all'
  if (next !== filter.value) {
    filter.value = next
    void load()
  }
})

async function setFilter(next: SkillFilter): Promise<void> {
  filter.value = next
  await router.replace({
    path: '/skills',
    query: { ...route.query, filter: next === 'all' ? undefined : next },
  }).catch(() => undefined)
  openMenuId.value = null
  confirmDeleteId.value = null
  await load()
}

function clearFilters(): void {
  search.value = ''
}

function toggleMenu(id: string): void {
  openMenuId.value = openMenuId.value === id ? null : id
  if (openMenuId.value === null) confirmDeleteId.value = null
}

function askDelete(id: string): void {
  confirmDeleteId.value = id
  // The button that had focus unmounts when the confirm step replaces it;
  // move focus to the confirm button so the menu does not lose it.
  void nextTick(() => {
    document.querySelector<HTMLElement>(`[data-item-id="${id}"] [data-action="confirm-delete"]`)?.focus()
  })
}

function onMenuFocusOut(event: FocusEvent): void {
  // While the delete confirmation is showing, keep the menu open even if a
  // focus change happens (the clicked button unmounts, dropping focus).
  if (confirmDeleteId.value) return
  const current = event.currentTarget as HTMLElement
  if (!current.contains(event.relatedTarget as Node | null)) {
    openMenuId.value = null
    confirmDeleteId.value = null
  }
}

async function remove(skill: Skill): Promise<void> {
  try {
    await api.delete(`/skills/${skill.id}`)
    confirmDeleteId.value = null
    openMenuId.value = null
    await load()
  } catch {
    error.value = 'Could not delete this skill.'
  }
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

onMounted(async () => {
  await Promise.all([load(), fetchWorkspaces().then((ws) => { workspaces.value = ws })])
})
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-3xl font-bold tracking-tight">Skills</h1>
        <p class="mt-2 text-muted-foreground">
          <template v-if="mineMode">
            <span v-if="skills.length">
              {{ skills.length }} skill{{ skills.length === 1 ? '' : 's' }} ·
              created with your username
            </span>
            <span v-else>{{ activeHint }}</span>
          </template>
          <template v-else>{{ activeHint }}</template>
        </p>
      </div>
      <RouterLink
        to="/skills/new"
        data-testid="new-skill"
        class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        + New skill
      </RouterLink>
    </div>

    <div class="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label="Filter skills">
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
        No active workspace — pick one in the nav to see its skills.
      </span>
      <span v-if="activeWorkspaceId" class="text-sm text-muted-foreground">
        Global skills can be cloned into your active workspace from their page.
      </span>
    </div>

    <div v-if="error" role="alert" class="mt-5 flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
      <span class="text-destructive">{{ error }}</span>
      <button type="button" data-action="retry" class="font-medium text-primary hover:underline" @click="load">Retry</button>
    </div>

    <form v-if="!mineMode" class="mt-4 flex gap-2" @submit.prevent="load">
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

    <template v-if="mineMode && !loading">
      <div v-if="skills.length" class="mt-4 flex flex-wrap items-center gap-2">
        <input
          v-model="search"
          data-testid="manage-search"
          type="search"
          placeholder="Search your skills…"
          aria-label="Search your skills"
          class="w-full max-w-xs rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <select
          v-model="sortMode"
          data-testid="manage-sort"
          aria-label="Sort skills"
          class="ml-auto rounded-md border border-input bg-background px-2 py-2 text-sm"
        >
          <option value="updated">Recently updated</option>
          <option value="created">Newest first</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>

      <div v-if="filteredSkills.length" class="mt-2 border-t border-border">
        <article
          v-for="skill in filteredSkills"
          :key="skill.id"
          data-item-row
          :data-item-id="skill.id"
          class="border-b border-border py-5"
        >
          <div class="flex flex-wrap items-start gap-3">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <RouterLink
                  v-if="skill.username"
                  :to="`/skills/${skill.username}/${skill.slug}`"
                  class="text-lg font-semibold tracking-tight hover:text-primary"
                >
                  {{ skill.name }}
                </RouterLink>
                <span v-else class="text-lg font-semibold tracking-tight">{{ skill.name }}</span>
              </div>
              <p class="mt-1 max-w-prose text-sm text-muted-foreground line-clamp-2">{{ skill.description }}</p>
              <p class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span data-testid="scope-label" class="rounded-full border border-border px-1.5 py-0.5 font-medium text-foreground">{{ scopeLabel(skill, workspaceNames) }}</span>
                <span v-if="skill.username">@{{ skill.username }}</span>
                <span v-if="skill.licence" class="font-mono">{{ skill.licence }}</span>
                <span v-if="skill.revision !== undefined" class="font-mono">rev {{ skill.revision }}</span>
                <span v-if="formatDate(skill.updatedAt)">Updated {{ formatDate(skill.updatedAt) }}</span>
                <span v-if="skill.category">{{ skill.category }}</span>
                <span v-for="tag in skill.tags" :key="tag">#{{ tag }}</span>
              </p>
            </div>

            <div class="flex shrink-0 flex-wrap items-center gap-2">
              <RouterLink
                v-if="skill.username"
                :to="`/skills/${skill.username}/${skill.slug}/edit`"
                data-action="edit-item"
                class="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
              >
                Edit
              </RouterLink>
              <div class="relative" @focusout="onMenuFocusOut">
                <button
                  type="button"
                  data-action="more-menu"
                  aria-haspopup="menu"
                  :aria-expanded="openMenuId === skill.id"
                  class="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
                  @click="toggleMenu(skill.id)"
                >
                  More ▾
                </button>
                <div
                  v-if="openMenuId === skill.id"
                  role="menu"
                  class="absolute right-0 top-full z-20 mt-1 w-60 rounded-md border border-border bg-background p-1 shadow-lg"
                >
                  <template v-if="confirmDeleteId !== skill.id">
                    <RouterLink
                      v-if="skill.username"
                      role="menuitem"
                      :to="`/skills/${skill.username}/${skill.slug}`"
                      class="block rounded-lg px-2 py-1.5 text-sm hover:bg-muted"
                    >
                      View skill page
                    </RouterLink>
                    <hr class="my-1 border-border" />
                    <button type="button" role="menuitem" data-action="delete-item" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm text-destructive hover:bg-muted" @click="askDelete(skill.id)">
                      Delete skill…
                    </button>
                  </template>
                  <template v-else>
                    <p class="px-2 py-1.5 text-sm">Delete <span class="font-medium">{{ skill.name }}</span> permanently?</p>
                    <div class="flex gap-2 px-2 pb-1.5 pt-1">
                      <button type="button" data-action="confirm-delete" class="rounded-md border border-destructive/50 px-2.5 py-1 text-sm font-medium text-destructive hover:bg-muted" @click="remove(skill)">
                        Delete permanently
                      </button>
                      <button type="button" data-action="cancel-delete" class="rounded-md border border-border px-2.5 py-1 text-sm hover:bg-muted" @click="confirmDeleteId = null">
                        Cancel
                      </button>
                    </div>
                  </template>
                </div>
              </div>
            </div>
          </div>
        </article>
      </div>

      <div v-else-if="skills.length" class="mt-8 rounded-lg border border-dashed border-border px-4 py-10 text-center">
        <p class="font-medium">No skills match your search or filters.</p>
        <button type="button" data-action="clear-filters" class="mt-3 rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted" @click="clearFilters">
          Clear search and filters
        </button>
      </div>
    </template>

    <p v-if="loading" class="mt-8 text-muted-foreground">Loading skills…</p>
    <p v-else-if="error && !mineMode" class="mt-8 text-destructive">{{ error }}</p>
    <p v-else-if="!mineMode && filteredSkills.length === 0" class="mt-8 text-muted-foreground">No skills found.</p>
    <div v-else-if="!mineMode" class="mt-6 border-t border-border">
      <SkillCard v-for="skill in filteredSkills" :key="skill.id" :skill="skill" :workspace-name="skill.workspaceId ? workspaceNames.get(skill.workspaceId) : undefined" />
    </div>

    <div
      v-if="mineMode && !loading && !error && skills.length === 0"
      class="mt-8 rounded-lg border border-dashed border-border px-4 py-10 text-center"
    >
      <h2 class="text-lg font-semibold">No skills yet</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
        Create your first skill here, or let your agent create one through MCP.
        Skills are reusable instructions installed separately from personas.
      </p>
      <RouterLink to="/skills/new" data-action="empty-create" class="mt-4 inline-block rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
        Create your first skill
      </RouterLink>
    </div>
  </div>
</template>
