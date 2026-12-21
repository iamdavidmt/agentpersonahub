<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { api, currentWorkspaceId, setWorkspaceId } from '@/api/client.js'
import { useModalDialog } from '@/lib/dialog.js'
import type { Workspace } from '@agenthub/shared'

interface WorkspaceWithCounts extends Workspace {
  personaCount?: number
  skillCount?: number
}

const workspaces = ref<WorkspaceWithCounts[]>([])
const loading = ref(true)
const error = ref('')
const createError = ref('')
const name = ref('')
const description = ref('')
const instructions = ref('')
const busy = ref(false)
const showCreate = ref(false)
const createDialog = ref<HTMLDialogElement | null>(null)
useModalDialog(createDialog, showCreate)
const confirmDeleteId = ref<string | null>(null)
const cascadeDelete = ref(false)

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const list = await api.get<WorkspaceWithCounts[]>('/workspaces')
    workspaces.value = Array.isArray(list) ? list : []
  } catch {
    error.value = 'Could not reach the API. Is `pnpm dev` running?'
  } finally {
    loading.value = false
  }
}

function openCreate(): void {
  createError.value = ''
  showCreate.value = true
}

function closeCreate(): void {
  // Cancel closes without submitting. Values are retained (consistent with
  // other app dialogs such as persona import) so accidental dismissal does
  // not lose in-progress input.
  showCreate.value = false
}

function resetCreateForm(): void {
  name.value = ''
  description.value = ''
  instructions.value = ''
  createError.value = ''
}

async function create(): Promise<void> {
  busy.value = true
  createError.value = ''
  try {
    const ws = await api.post<Workspace>('/workspaces', {
      name: name.value.trim(),
      description: description.value.trim() || undefined,
      instructions: instructions.value.trim() || undefined,
    })
    setWorkspaceId(ws.id)
    resetCreateForm()
    showCreate.value = false
    await load()
  } catch {
    createError.value = 'Could not create the workspace.'
  } finally {
    busy.value = false
  }
}

function activate(ws: WorkspaceWithCounts): void {
  setWorkspaceId(ws.id)
  window.location.reload()
}

async function remove(ws: WorkspaceWithCounts): Promise<void> {
  try {
    const qs = cascadeDelete.value ? '?confirm=true&cascade=true' : '?confirm=true'
    await api.delete(`/workspaces/${ws.id}${qs}`)
    confirmDeleteId.value = null
    cascadeDelete.value = false
    if (currentWorkspaceId() === ws.id) setWorkspaceId('')
    await load()
  } catch {
    error.value = 'Could not delete this workspace. It may still hold assets — tick “dangerously delete its assets too” to remove them with it.'
  }
}

onMounted(load)
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-3xl font-bold tracking-tight">Workspaces</h1>
        <p class="mt-2 max-w-prose text-muted-foreground">
          A workspace is the business or project context agents operate in. Personas and skills
          created inside it belong to it alone; global assets stay available everywhere and can
          be cloned in. Switch the active workspace in the nav to work inside one.
        </p>
      </div>
      <button
        type="button"
        data-testid="new-workspace"
        :aria-expanded="showCreate"
        class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        @click="openCreate"
      >
        + New workspace
      </button>
    </div>

    <dialog
      v-if="showCreate"
      ref="createDialog"
      aria-label="Create a workspace"
      class="m-auto max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-background text-foreground p-5 shadow-xl backdrop:bg-black/50"
      @cancel="closeCreate"
      @click.self="closeCreate"
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="font-semibold">New workspace</h2>
          <p class="mt-1 text-sm text-muted-foreground">Create a workspace to give agents shared project context.</p>
        </div>
        <button type="button" data-action="close-create-workspace" class="shrink-0 text-sm text-muted-foreground hover:text-foreground" @click="closeCreate">
          Close
        </button>
      </div>

      <form class="mt-4 space-y-3" @submit.prevent="create">
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">Name</span>
          <input v-model="name" data-testid="workspace-name" required placeholder="e.g. Acme Marketing" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
        </label>
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">Description</span>
          <input v-model="description" data-testid="workspace-description" placeholder="What is this workspace for?" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
        </label>
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">Instructions for agents in this workspace</span>
          <textarea v-model="instructions" data-testid="workspace-instructions" rows="3" placeholder="e.g. Use British English and the Acme brand voice." class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
        </label>
        <p v-if="createError" role="alert" class="text-sm text-destructive">{{ createError }}</p>
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button type="submit" data-testid="create-workspace-submit" :disabled="busy" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            {{ busy ? 'Creating…' : 'Create workspace' }}
          </button>
          <button type="button" data-action="cancel-create-workspace" class="rounded-md border border-border px-4 py-2 text-sm hover:bg-muted" @click="closeCreate">
            Cancel
          </button>
        </div>
      </form>
    </dialog>

    <p v-if="error" role="alert" class="mt-6 text-destructive">{{ error }}</p>
    <p v-if="loading" class="mt-8 text-muted-foreground">Loading workspaces…</p>
    <p v-else-if="workspaces.length === 0" class="mt-8 text-muted-foreground">
      No workspaces yet. Create one to get started — everything you make outside a workspace stays in the global library.
    </p>
    <div v-else class="mt-8 border-t border-border">
      <article v-for="ws in workspaces" :key="ws.id" :data-item-id="ws.id" class="border-b border-border py-5">
        <div class="flex flex-wrap items-start gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <RouterLink :to="`/workspaces/${ws.id}`" class="text-lg font-semibold tracking-tight hover:text-primary">
                {{ ws.name }}
              </RouterLink>
              <span v-if="currentWorkspaceId() === ws.id" class="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">Active</span>
              <span v-if="ws.icon" class="font-mono text-xs text-muted-foreground">{{ ws.icon }}</span>
            </div>
            <p v-if="ws.description" class="mt-1 max-w-prose text-sm text-muted-foreground">{{ ws.description }}</p>
            <p class="mt-1.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              <span>{{ ws.personaCount ?? 0 }} persona{{ ws.personaCount === 1 ? '' : 's' }}</span>
              <span>{{ ws.skillCount ?? 0 }} skill{{ ws.skillCount === 1 ? '' : 's' }}</span>
            </p>
          </div>
          <div class="flex shrink-0 flex-wrap items-center gap-2">
            <button
              v-if="currentWorkspaceId() !== ws.id"
              type="button"
              data-action="activate-workspace"
              class="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
              @click="activate(ws)"
            >
              Work in this workspace
            </button>
            <RouterLink :to="`/workspaces/${ws.id}`" class="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted">
              Open
            </RouterLink>
            <template v-if="confirmDeleteId !== ws.id">
              <button type="button" data-action="delete-workspace" class="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-destructive hover:bg-muted" @click="confirmDeleteId = ws.id">
                Delete…
              </button>
            </template>
            <template v-else>
              <span class="text-sm">
                Delete <span class="font-medium">{{ ws.name }}</span>?
                Its personas and skills belong to it alone.
                <label class="mt-1 flex items-center gap-1.5 text-xs">
                  <input v-model="cascadeDelete" type="checkbox" data-testid="cascade-delete" />
                  Also delete its assets (they are never moved to global)
                </label>
              </span>
              <button type="button" data-action="confirm-delete" class="rounded-md border border-destructive/50 px-2.5 py-1 text-sm font-medium text-destructive hover:bg-muted" @click="remove(ws)">
                Delete permanently
              </button>
              <button type="button" data-action="cancel-delete" class="rounded-md border border-border px-2.5 py-1 text-sm hover:bg-muted" @click="confirmDeleteId = null; cascadeDelete = false">
                Cancel
              </button>
            </template>
          </div>
        </div>
      </article>
    </div>
  </div>
</template>
