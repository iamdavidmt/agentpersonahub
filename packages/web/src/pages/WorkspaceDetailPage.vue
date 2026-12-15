<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import { api, setWorkspaceId } from '@/api/client.js'
import PersonaCard from '@/components/PersonaCard.vue'
import SkillCard from '@/components/SkillCard.vue'
import type {
  Agent,
  Skill,
  Workspace,
  WorkspaceKnowledgeDocument,
} from '@agenthub/shared'

interface Overview {
  workspace: Workspace
  agents: Agent[]
  skills: Skill[]
  knowledgeDocuments: WorkspaceKnowledgeDocument[]
  counts: { agents: number; skills: number; knowledgeDocuments: number }
}

const route = useRoute()
const workspaceId = String(route.params['id'] ?? '')

const overview = ref<Overview | null>(null)
const error = ref('')
const editingSettings = ref(false)
const editName = ref('')
const editDescription = ref('')
const editInstructions = ref('')
const editIcon = ref('')

const knowledge = ref<WorkspaceKnowledgeDocument[]>([])
const docTitle = ref('')
const docContent = ref('')
const editingDocId = ref<string | null>(null)
const editDocTitle = ref('')
const editDocContent = ref('')

const workspace = computed(() => overview.value?.workspace ?? null)
const counts = computed(() => overview.value?.counts ?? { agents: 0, skills: 0, knowledgeDocuments: 0 })

async function load(): Promise<void> {
  // Opening a workspace makes it the active context for this browser.
  setWorkspaceId(workspaceId)
  try {
    overview.value = await api.get<Overview>(`/workspaces/${workspaceId}/overview`)
    knowledge.value = overview.value.knowledgeDocuments
    error.value = ''
  } catch {
    try {
      const ws = await api.get<Workspace>(`/workspaces/${workspaceId}`)
      overview.value = { workspace: ws, agents: [], skills: [], knowledgeDocuments: [], counts: { agents: 0, skills: 0, knowledgeDocuments: 0 } }
      knowledge.value = await api.get<WorkspaceKnowledgeDocument[]>(`/workspaces/${workspaceId}/knowledge`).catch(() => [])
    } catch {
      overview.value = null
      error.value = 'Workspace not found.'
    }
  }
}

function startEditSettings(): void {
  if (!workspace.value) return
  editName.value = workspace.value.name
  editDescription.value = workspace.value.description ?? ''
  editInstructions.value = workspace.value.instructions ?? ''
  editIcon.value = workspace.value.icon ?? ''
  editingSettings.value = true
}

async function saveSettings(): Promise<void> {
  try {
    await api.put(`/workspaces/${workspaceId}`, {
      name: editName.value.trim(),
      description: editDescription.value.trim() || undefined,
      instructions: editInstructions.value,
      icon: editIcon.value.trim() || undefined,
    })
    editingSettings.value = false
    await load()
  } catch {
    error.value = 'Could not save the workspace settings.'
  }
}

async function createDocument(): Promise<void> {
  try {
    await api.post(`/workspaces/${workspaceId}/knowledge`, {
      title: docTitle.value.trim(),
      content: docContent.value,
    })
    docTitle.value = ''
    docContent.value = ''
    await load()
  } catch {
    error.value = 'Could not add that knowledge document.'
  }
}

function startEditDocument(doc: WorkspaceKnowledgeDocument): void {
  editingDocId.value = doc.id
  editDocTitle.value = doc.title
  editDocContent.value = doc.content
}

async function saveDocument(): Promise<void> {
  if (!editingDocId.value) return
  try {
    await api.put(`/workspaces/${workspaceId}/knowledge/${editingDocId.value}`, {
      title: editDocTitle.value.trim(),
      content: editDocContent.value,
    })
    editingDocId.value = null
    await load()
  } catch {
    error.value = 'Could not save that knowledge document.'
  }
}

async function removeDocument(doc: WorkspaceKnowledgeDocument): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.confirm === 'function'
    && !window.confirm(`Delete "${doc.title}"?`)) return
  try {
    await api.delete(`/workspaces/${workspaceId}/knowledge/${doc.id}`)
    await load()
  } catch {
    error.value = 'Could not delete that knowledge document.'
  }
}

onMounted(load)
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
    <p v-if="error" class="text-destructive">{{ error }}</p>
    <template v-else-if="workspace">
      <header>
        <p class="text-sm text-muted-foreground">
          <RouterLink to="/workspaces" class="hover:text-foreground">Workspaces</RouterLink>
          <span aria-hidden="true"> / </span>
          <span class="font-medium text-foreground">{{ workspace.name }}</span>
        </p>
        <h1 class="mt-2 text-3xl font-bold tracking-tight">{{ workspace.name }}</h1>
        <p v-if="workspace.description" class="mt-2 max-w-prose text-muted-foreground">{{ workspace.description }}</p>
        <p class="mt-3 flex flex-wrap gap-x-3 text-sm text-muted-foreground">
          <span>{{ counts.agents }} persona{{ counts.agents === 1 ? '' : 's' }}</span>
          <span>{{ counts.skills }} skill{{ counts.skills === 1 ? '' : 's' }}</span>
          <span>{{ counts.knowledgeDocuments }} knowledge document{{ counts.knowledgeDocuments === 1 ? '' : 's' }}</span>
          <span class="rounded-full border border-border px-2 py-0.5 text-xs font-medium text-foreground">Active workspace</span>
        </p>
      </header>

      <section class="mt-10 border-t border-border pt-6" aria-label="Workspace instructions">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="text-xl font-semibold tracking-tight">Instructions</h2>
          <button v-if="!editingSettings" type="button" data-action="edit-settings" class="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted" @click="startEditSettings">
            Edit settings
          </button>
        </div>
        <template v-if="!editingSettings">
          <p v-if="workspace.instructions" class="mt-3 whitespace-pre-wrap text-sm">{{ workspace.instructions }}</p>
          <p v-else class="mt-3 text-sm text-muted-foreground">No workspace instructions yet. These are delivered to agents operating here, alongside — never inside — their personas and skills.</p>
        </template>
        <form v-else class="mt-4 max-w-2xl space-y-3" @submit.prevent="saveSettings">
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Name</span>
            <input v-model="editName" required aria-label="Workspace name" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Description</span>
            <input v-model="editDescription" aria-label="Workspace description" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Icon (optional)</span>
            <input v-model="editIcon" aria-label="Workspace icon" placeholder="Initials or emoji" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Instructions</span>
            <textarea v-model="editInstructions" rows="4" aria-label="Workspace instructions" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <div class="flex gap-2">
            <button type="submit" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Save settings</button>
            <button type="button" class="rounded-md border border-border px-4 py-2 text-sm hover:bg-muted" @click="editingSettings = false">Cancel</button>
          </div>
        </form>
      </section>

      <section class="mt-10 border-t border-border pt-6" aria-label="Workspace personas">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="text-xl font-semibold tracking-tight">Personas in this workspace</h2>
          <RouterLink to="/my-personas/new" class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">+ New persona</RouterLink>
        </div>
        <p v-if="!overview?.agents.length" class="mt-3 text-sm text-muted-foreground">
          No personas belong to this workspace yet. Create one (it saves here by default),
          or clone a global persona in from the global library or its profile page.
        </p>
        <div v-else class="mt-3 border-t border-border">
          <PersonaCard v-for="agent in overview.agents" :key="agent.id" :agent="agent" :workspace-name="workspace.name" />
        </div>
      </section>

      <section class="mt-10 border-t border-border pt-6" aria-label="Workspace skills">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="text-xl font-semibold tracking-tight">Skills in this workspace</h2>
          <RouterLink to="/my-skills/new" class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">+ New skill</RouterLink>
        </div>
        <p v-if="!overview?.skills.length" class="mt-3 text-sm text-muted-foreground">
          No skills belong to this workspace yet. Create one here, or clone a global skill in.
        </p>
        <div v-else class="mt-3 border-t border-border">
          <SkillCard v-for="skill in overview.skills" :key="skill.id" :skill="skill" :workspace-name="workspace.name" />
        </div>
      </section>

      <section class="mt-10 border-t border-border pt-6" aria-label="Workspace knowledge">
        <h2 class="text-xl font-semibold tracking-tight">Knowledge</h2>
        <p class="mt-1 max-w-prose text-sm text-muted-foreground">
          Reference documents for agents operating here (brand guidelines, products, procedures…).
          They stay separate from persona and skill definitions and are only served inside this workspace.
        </p>

        <form class="mt-4 max-w-2xl space-y-3 rounded-lg border border-border p-4" @submit.prevent="createDocument">
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Title</span>
            <input v-model="docTitle" data-testid="knowledge-title" required placeholder="e.g. Brand guidelines" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Markdown content</span>
            <textarea v-model="docContent" data-testid="knowledge-content" rows="5" placeholder="# Brand guidelines…" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs" />
          </label>
          <button type="submit" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Add document</button>
        </form>

        <div v-if="knowledge.length" class="mt-6 space-y-4">
          <article v-for="doc in knowledge" :key="doc.id" class="rounded-lg border border-border p-4">
            <template v-if="editingDocId !== doc.id">
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <h3 class="font-semibold">{{ doc.title }}</h3>
                <div class="flex gap-2">
                  <button type="button" data-action="edit-document" class="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted" @click="startEditDocument(doc)">Edit</button>
                  <button type="button" data-action="delete-document" class="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-destructive hover:bg-muted" @click="removeDocument(doc)">Delete</button>
                </div>
              </div>
              <pre class="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{{ doc.content }}</pre>
            </template>
            <form v-else class="space-y-3" @submit.prevent="saveDocument">
              <input v-model="editDocTitle" aria-label="Knowledge title" class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
              <textarea v-model="editDocContent" rows="6" aria-label="Knowledge content" class="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs" />
              <div class="flex gap-2">
                <button type="submit" class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">Save</button>
                <button type="button" class="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted" @click="editingDocId = null">Cancel</button>
              </div>
            </form>
          </article>
        </div>
        <p v-else class="mt-4 text-sm text-muted-foreground">No knowledge documents yet.</p>
      </section>
    </template>
    <p v-else class="mt-8 text-muted-foreground">Loading workspace…</p>
  </div>
</template>
