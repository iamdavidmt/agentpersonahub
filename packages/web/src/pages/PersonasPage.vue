<script setup lang="ts">
import { ref, onMounted, computed, watch, nextTick } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { api, currentWorkspaceId } from '@/api/client.js'
import PersonaCard from '@/components/PersonaCard.vue'
import { fetchWorkspaces, workspaceNameMap, scopeLabel } from '@/lib/workspace.js'
import { useModalDialog } from '@/lib/dialog.js'
import { agentSkills } from '@/lib/persona.js'
import {
  exportPersonaBundle,
  personaExportSourceFromRecord,
  type Persona,
  type Workspace,
} from '@agenthub/shared'

type PersonaFilter = 'all' | 'mine'
type ScopeKindFilter = 'available' | 'global' | 'workspace'
type SortMode = 'updated' | 'name' | 'created'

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
const agents = ref<PersonaRecord[]>([])
const search = ref('')
const loading = ref(true)
const error = ref('')
const filter = ref<PersonaFilter>(route.query['filter'] === 'mine' ? 'mine' : 'all')
const scopeKind = ref<ScopeKindFilter>('available')
const sortMode = ref<SortMode>('updated')
const workspaces = ref<Workspace[]>([])
const workspaceNames = computed(() => workspaceNameMap(workspaces.value))
const activeWorkspaceId = currentWorkspaceId()

const showImport = ref(false)
const importDialog = ref<HTMLDialogElement | null>(null)
useModalDialog(importDialog, showImport)
const importText = ref('')
const importBusy = ref(false)
const openMenuId = ref<string | null>(null)
const confirmDeleteId = ref<string | null>(null)

const activeHint = computed(() => FILTERS.find((f) => f.id === filter.value)?.hint ?? '')

const displayedAgents = computed(() => {
  if (filter.value !== 'mine') return agents.value
  const list = [...agents.value]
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
  return list
})

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (filter.value === 'mine') params.set('scope', 'mine')
    if (scopeKind.value !== 'available') params.set('scopeKind', scopeKind.value)
    if (search.value) params.set('search', search.value)
    const qs = params.toString()
    agents.value = await api.get<PersonaRecord[]>(qs ? `/personas?${qs}` : '/personas')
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

function toggleImport(): void {
  showImport.value = !showImport.value
}

async function importPersona(): Promise<void> {
  importBusy.value = true
  error.value = ''
  const text = importText.value.trim()
  let files: Record<string, string>
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as { files?: Record<string, string>; format?: string }
      files = parsed.files && typeof parsed.files === 'object'
        ? parsed.files
        : { 'manifest.json': text }
    } catch {
      error.value = 'Import text looks like JSON but could not be parsed.'
      importBusy.value = false
      return
    }
  } else {
    files = { 'persona.md': text }
  }
  try {
    await api.post('/personas/import', { files })
    importText.value = ''
    showImport.value = false
    await load()
  } catch {
    error.value = 'Could not import that persona. Check it has a name and description.'
  } finally {
    importBusy.value = false
  }
}

async function onImportFile(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  importText.value = await file.text()
}

function download(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function exportMarkdown(agent: PersonaRecord): void {
  const bundle = exportPersonaBundle(personaExportSourceFromRecord(agent, agent.username))
  download(`${agent.slug}-persona.md`, bundle.files['persona.md']!, 'text/markdown')
  openMenuId.value = null
}

function exportBundle(agent: PersonaRecord): void {
  const bundle = exportPersonaBundle(personaExportSourceFromRecord(agent, agent.username))
  download(`${agent.slug}-persona.json`, JSON.stringify(bundle.files, null, 2), 'application/json')
  openMenuId.value = null
}

function toggleMenu(id: string): void {
  openMenuId.value = openMenuId.value === id ? null : id
  if (openMenuId.value === null) confirmDeleteId.value = null
}

function askDelete(id: string): void {
  confirmDeleteId.value = id
  void nextTick(() => {
    document.querySelector<HTMLElement>(`[data-item-id="${id}"] [data-action="confirm-delete"]`)?.focus()
  })
}

function onMenuFocusOut(event: FocusEvent): void {
  if (confirmDeleteId.value) return
  const current = event.currentTarget as HTMLElement
  if (!current.contains(event.relatedTarget as Node | null)) {
    openMenuId.value = null
    confirmDeleteId.value = null
  }
}

async function remove(agent: PersonaRecord): Promise<void> {
  try {
    await api.delete(`/personas/${agent.id}`)
    confirmDeleteId.value = null
    openMenuId.value = null
    await load()
  } catch {
    error.value = 'Could not delete this persona.'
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
        <h1 class="text-3xl font-bold tracking-tight">Personas</h1>
        <p class="mt-2 text-muted-foreground">{{ activeHint }}</p>
      </div>
      <div class="flex gap-2">
        <button
          type="button"
          data-testid="toggle-import"
          :aria-expanded="showImport"
          class="rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted"
          @click="toggleImport"
        >
          Import persona
        </button>
        <RouterLink
          to="/personas/new"
          data-testid="new-persona"
          class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          + New persona
        </RouterLink>
      </div>
    </div>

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
    <div v-else-if="error" role="alert" class="mt-5 flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
      <span class="text-destructive">{{ error }}</span>
      <button type="button" data-action="retry" class="font-medium text-primary hover:underline" @click="load">Retry</button>
    </div>
    <template v-else-if="filter === 'mine'">
      <template v-if="agents.length">
        <div class="mt-4 flex flex-wrap items-center gap-2">
          <select
            v-model="sortMode"
            data-testid="manage-sort"
            aria-label="Sort personas"
            class="ml-auto rounded-md border border-input bg-background px-2 py-2 text-sm"
          >
            <option value="updated">Recently updated</option>
            <option value="created">Newest first</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
        <div class="mt-2 border-t border-border">
          <article
            v-for="agent in displayedAgents"
            :key="agent.id"
            data-item-row
            :data-item-id="agent.id"
            class="border-b border-border py-5"
          >
            <div class="flex flex-wrap items-start gap-3">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <RouterLink
                    v-if="agent.username"
                    :to="`/${agent.username}/${agent.slug}`"
                    class="text-lg font-semibold tracking-tight hover:text-primary"
                  >
                    {{ agent.name }}
                  </RouterLink>
                  <span v-else class="text-lg font-semibold tracking-tight">{{ agent.name }}</span>
                </div>
                <p class="mt-1 max-w-prose text-sm text-muted-foreground line-clamp-2">{{ agent.description }}</p>
                <p class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span data-testid="scope-label" class="rounded-full border border-border px-1.5 py-0.5 font-medium text-foreground">{{ scopeLabel(agent, workspaceNames) }}</span>
                  <span v-if="agent.username">@{{ agent.username }}</span>
                  <span v-if="agent.licence" class="font-mono">{{ agent.licence }}</span>
                  <span v-if="agent.revision !== undefined" class="font-mono">rev {{ agent.revision }}</span>
                  <span v-if="formatDate(agent.updatedAt)">Updated {{ formatDate(agent.updatedAt) }}</span>
                  <span v-for="tag in agent.tags" :key="tag">#{{ tag }}</span>
                  <span v-if="agentSkills(agent).length">
                    {{ agentSkills(agent).length }} skill{{ agentSkills(agent).length === 1 ? '' : 's' }}
                  </span>
                </p>
              </div>

              <div class="flex shrink-0 flex-wrap items-center gap-2">
                <RouterLink
                  v-if="agent.username"
                  :to="`/${agent.username}/${agent.slug}/edit`"
                  class="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
                >
                  Edit persona
                </RouterLink>
                <div class="relative" @focusout="onMenuFocusOut">
                  <button
                    type="button"
                    data-action="more-menu"
                    aria-haspopup="menu"
                    :aria-expanded="openMenuId === agent.id"
                    class="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
                    @click="toggleMenu(agent.id)"
                  >
                    More ▾
                  </button>
                  <div
                    v-if="openMenuId === agent.id"
                    role="menu"
                    class="absolute right-0 top-full z-20 mt-1 w-60 rounded-md border border-border bg-background p-1 shadow-lg"
                  >
                    <template v-if="confirmDeleteId !== agent.id">
                      <button type="button" role="menuitem" data-action="export-markdown" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted" @click="exportMarkdown(agent)">
                        Export persona.md
                      </button>
                      <button type="button" role="menuitem" data-action="export-bundle" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted" @click="exportBundle(agent)">
                        Export bundle (JSON)
                      </button>
                      <hr class="my-1 border-border" />
                      <button type="button" role="menuitem" data-action="delete-item" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm text-destructive hover:bg-muted" @click="askDelete(agent.id)">
                        Delete persona…
                      </button>
                    </template>
                    <template v-else>
                      <p class="px-2 py-1.5 text-sm">Delete <span class="font-medium">{{ agent.name }}</span> permanently?</p>
                      <div class="flex gap-2 px-2 pb-1.5 pt-1">
                        <button type="button" data-action="confirm-delete" class="rounded-md border border-destructive/50 px-2.5 py-1 text-sm font-medium text-destructive hover:bg-muted" @click="remove(agent)">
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
      </template>
      <div v-else class="mt-8 rounded-lg border border-dashed border-border px-4 py-10 text-center">
        <h2 class="text-lg font-semibold">No personas yet</h2>
        <p class="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          Create your first persona here, import a portable persona bundle, or let your agent
          create one through MCP. A persona is who it serves and how it behaves — skills
          and tools attach separately.
        </p>
        <div class="mt-4 flex justify-center gap-2">
          <RouterLink to="/personas/new" data-action="empty-create" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Create your first persona
          </RouterLink>
          <button type="button" data-action="empty-import" class="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted" @click="toggleImport">
            Import a persona
          </button>
        </div>
      </div>
    </template>
    <p v-else-if="agents.length === 0" class="mt-8 text-muted-foreground">No personas found.</p>
    <div v-else class="mt-6 border-t border-border">
      <PersonaCard v-for="agent in agents" :key="agent.id" :agent="agent" :workspace-name="agent.workspaceId ? workspaceNames.get(agent.workspaceId) : undefined" />
    </div>

    <dialog
      v-if="showImport"
      ref="importDialog"
      id="import-persona-panel"
      aria-label="Import a persona"
      class="m-auto max-h-[calc(100dvh-2rem)] w-[min(42rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-background text-foreground p-5 shadow-xl backdrop:bg-black/50"
      @cancel="showImport = false"
      @click.self="showImport = false"
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="font-semibold">Import a persona</h2>
          <p class="mt-1 text-sm text-muted-foreground">Paste a <code>persona.md</code>, a <code>manifest.json</code>, or a full bundle JSON. The imported persona is created under your username.</p>
        </div>
        <button type="button" data-action="close-import" class="shrink-0 text-sm text-muted-foreground hover:text-foreground" @click="showImport = false">
          Close
        </button>
      </div>
      <textarea v-model="importText" aria-label="Persona bundle text" placeholder="Paste persona.md or manifest.json…" rows="5" class="mt-3 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs" />
      <div class="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" :disabled="importBusy" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50" @click="importPersona">
          {{ importBusy ? 'Importing…' : 'Import persona' }}
        </button>
        <input type="file" accept=".md,.json" class="text-sm text-muted-foreground" @change="onImportFile" />
      </div>
    </dialog>
  </div>
</template>
