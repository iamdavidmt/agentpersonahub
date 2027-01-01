<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { api, currentWorkspaceId, setWorkspaceId } from '@/api/client.js'
import { fetchWorkspaces, scopeLabel, workspaceNameMap } from '@/lib/workspace.js'
import type { Skill, SkillFile, Workspace } from '@agenthub/shared'
import SkillPackageExplorer from '@/components/SkillPackageExplorer.vue'

const route = useRoute()
const router = useRouter()
const skill = ref<Skill | null>(null)
const revisions = ref<Array<{ revision: number; createdAt?: string; username?: string }>>([])
const error = ref('')
const openMenu = ref(false)
const confirmDelete = ref(false)
const deleting = ref(false)
const actionError = ref('')

const editPath = computed(() => `/skills/${skill.value?.username}/${skill.value?.slug}/edit`)

function toggleMenu(): void {
  openMenu.value = !openMenu.value
  if (!openMenu.value) confirmDelete.value = false
}

function askDelete(): void {
  confirmDelete.value = true
  void nextTick(() => {
    document.querySelector<HTMLElement>('[data-action="confirm-delete"]')?.focus()
  })
}

function onMenuFocusOut(event: FocusEvent): void {
  if (confirmDelete.value) return
  const current = event.currentTarget as HTMLElement
  if (!current.contains(event.relatedTarget as Node | null)) {
    openMenu.value = false
    confirmDelete.value = false
  }
}

async function remove(): Promise<void> {
  if (!skill.value || deleting.value) return
  deleting.value = true
  actionError.value = ''
  try {
    await api.delete(`/skills/${skill.value.id}`)
    confirmDelete.value = false
    openMenu.value = false
    await router.push('/skills?filter=mine')
  } catch {
    actionError.value = 'Could not delete this skill.'
  } finally {
    deleting.value = false
  }
}

// The revision segment of the URL ('latest', a number, or undefined for the
// bare URL which also means latest).
const revisionRefParam = computed(() => {
  const raw = route.params['revisionRef']
  return typeof raw === 'string' && raw !== '' ? raw : undefined
})
const revisionBasePath = computed(
  () => `/skills/${String(route.params['username'] ?? skill.value?.username ?? '')}/${String(route.params['skillSlug'] ?? skill.value?.slug ?? '')}`,
)
function revisionPath(ref: string | number): string {
  return `${revisionBasePath.value}/${ref}`
}
const latestRevision = computed(() => {
  const fromList = revisions.value.length ? Math.max(...revisions.value.map((r) => r.revision)) : undefined
  return fromList ?? skill.value?.revision
})
const isViewingLatest = computed(
  () => skill.value?.revision !== undefined && latestRevision.value !== undefined && skill.value.revision >= latestRevision.value,
)
const revisionNumbers = computed(() =>
  revisions.value.length
    ? [...revisions.value].sort((a, b) => b.revision - a.revision).map((r) => r.revision)
    : skill.value?.revision !== undefined ? [skill.value.revision] : [],
)
function revisionTitle(n: number): string | undefined {
  const rev = revisions.value.find((r) => r.revision === n)
  if (!rev?.createdAt) return undefined
  return `Saved ${rev.createdAt}${rev.username ? ` by ${rev.username}` : ''}`
}

// ── Scope + clone-to-workspace ───────────────────────────────────────────────
const workspaces = ref<Workspace[]>([])
const cloneWorkspaceId = ref(currentWorkspaceId())
const cloneName = ref('')
const cloneBusy = ref(false)
const cloneError = ref('')
const scopeText = computed(() =>
  skill.value ? scopeLabel(skill.value, workspaceNameMap(workspaces.value)) : '',
)
const isGlobalSkill = computed(() => !skill.value || skill.value.scope !== 'workspace')

async function cloneToWorkspace(): Promise<void> {
  if (!skill.value || !cloneWorkspaceId.value) return
  cloneBusy.value = true
  cloneError.value = ''
  try {
    setWorkspaceId(cloneWorkspaceId.value)
    const cloned = await api.post<Skill>(`/skills/${skill.value.id}/clone`, {
      workspaceId: cloneWorkspaceId.value,
      ...(cloneName.value.trim() ? { name: cloneName.value.trim() } : {}),
    })
    await router.push(`/skills/${cloned.username}/${cloned.slug}`)
  } catch {
    cloneError.value = 'Could not clone this skill into that workspace.'
  } finally {
    cloneBusy.value = false
  }
}

async function loadSkill(): Promise<void> {
  openMenu.value = false
  confirmDelete.value = false
  actionError.value = ''
  const username = String(route.params['username'])
  const slug = String(route.params['skillSlug'])
  const ref = revisionRefParam.value
  try {
    const loaded = await api.get<Skill>(ref ? `/skills/${username}/${slug}/${ref}` : `/skills/${username}/${slug}`)
    if (!loaded || typeof loaded !== 'object' || !loaded.id || !loaded.name) {
      throw new Error('Malformed skill response.')
    }
    skill.value = loaded
    error.value = ''
    revisions.value = []
    try {
      const list = await api.get<unknown>(`/skills/${skill.value.id}/revisions`)
      if (Array.isArray(list)) revisions.value = list as typeof revisions.value
    } catch {
      // Revision history unavailable: the picker falls back to the viewed revision.
    }
  } catch {
    skill.value = null
    error.value = 'Skill not found.'
  }
}

function downloadName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || 'file.txt'
}

function downloadHref(file: SkillFile): string {
  // Inline data URL: no extra API round-trip, and the stored content is text.
  return `data:text/plain;charset=utf-8,${encodeURIComponent(file.content)}`
}

onMounted(() => {
  void loadSkill()
  void fetchWorkspaces().then((ws) => { workspaces.value = ws })
})

// Same component instance serves every revision URL: reload when the
// username/slug/revision segment changes (e.g. picker navigation).
watch(
  () => [route.params['username'], route.params['skillSlug'], route.params['revisionRef']],
  () => { void loadSkill() },
)
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-12">
    <p v-if="error" class="text-destructive">{{ error }}</p>
    <template v-else-if="skill">
      <header class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0 flex-1">
          <h1 class="text-3xl font-bold tracking-tight">{{ skill.name }}</h1>
          <p class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <RouterLink :to="`/${skill.username}`" class="font-medium text-foreground hover:text-primary">@{{ skill.username }}</RouterLink>
            <span data-testid="scope-label" class="rounded-full border border-border px-2 py-0.5 text-xs font-medium text-foreground">{{ scopeText }}</span>
            <span v-if="skill.licence" class="font-mono">{{ skill.licence }}</span>
            <span v-if="skill.revision !== undefined" class="font-mono">
              Revision {{ skill.revision }}
              <span v-if="isViewingLatest" class="rounded-lg bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground">latest</span>
            </span>
            <span v-if="skill.category" class="capitalize">{{ skill.category }}</span>
          </p>
        </div>

        <div class="flex shrink-0 flex-wrap items-center gap-2">
          <RouterLink
            v-if="skill.username"
            :to="editPath"
            data-action="edit-skill"
            class="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
          >
            Edit Skill
          </RouterLink>
          <div class="relative" @focusout="onMenuFocusOut">
            <button
              type="button"
              data-action="more-menu"
              aria-haspopup="menu"
              :aria-expanded="openMenu"
              class="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
              @click="toggleMenu"
            >
              More ▾
            </button>
            <div
              v-if="openMenu"
              role="menu"
              class="absolute right-0 top-full z-20 mt-1 w-60 rounded-md border border-border bg-background p-1 shadow-lg"
            >
              <template v-if="!confirmDelete">
                <button
                  type="button"
                  role="menuitem"
                  data-action="delete-item"
                  class="block w-full rounded-lg px-2 py-1.5 text-left text-sm text-destructive hover:bg-muted"
                  @click="askDelete"
                >
                  Delete skill…
                </button>
              </template>
              <template v-else>
                <p class="px-2 py-1.5 text-sm">Delete <span class="font-medium">{{ skill.name }}</span> permanently?</p>
                <div class="flex gap-2 px-2 pb-1.5 pt-1">
                  <button
                    type="button"
                    data-action="confirm-delete"
                    :disabled="deleting"
                    class="rounded-md border border-destructive/50 px-2.5 py-1 text-sm font-medium text-destructive hover:bg-muted disabled:opacity-50"
                    @click="remove"
                  >
                    {{ deleting ? 'Deleting…' : 'Delete permanently' }}
                  </button>
                  <button
                    type="button"
                    data-action="cancel-delete"
                    :disabled="deleting"
                    class="rounded-md border border-border px-2.5 py-1 text-sm hover:bg-muted disabled:opacity-50"
                    @click="confirmDelete = false"
                  >
                    Cancel
                  </button>
                </div>
              </template>
            </div>
          </div>
        </div>
      </header>

      <p v-if="actionError" role="alert" class="mt-4 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
        {{ actionError }}
      </p>

      <div v-if="latestRevision !== undefined" data-testid="skill-revisions" class="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
        <span class="text-muted-foreground">Revisions:</span>
        <RouterLink
          :to="revisionPath('latest')"
          data-action="revision-latest"
          :aria-current="isViewingLatest ? 'true' : undefined"
          title="Always the newest revision"
          :class="isViewingLatest ? 'rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground' : 'rounded-full border border-border px-2 py-0.5 text-xs font-medium hover:bg-muted'"
        >latest</RouterLink>
        <RouterLink
          v-for="n in revisionNumbers"
          :key="n"
          :to="revisionPath(n)"
          :data-action="`revision-${n}`"
          :aria-current="skill.revision === n ? 'true' : undefined"
          :title="revisionTitle(n)"
          :class="skill.revision === n ? 'rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground' : 'rounded-full border border-border px-2 py-0.5 text-xs font-medium hover:bg-muted'"
        >{{ n }}</RouterLink>
      </div>

      <div
        v-if="skill.revision !== undefined && latestRevision !== undefined && !isViewingLatest"
        data-testid="revision-notice"
        class="mt-5 rounded-md border border-border bg-muted/50 px-4 py-3 text-sm"
      >
        Viewing revision {{ skill.revision }} — an immutable snapshot, not the latest.
        Latest is revision {{ latestRevision }}:
        <RouterLink :to="revisionPath('latest')" class="font-medium text-primary hover:underline">view latest</RouterLink>
      </div>

      <div
        v-if="skill.sourceAssetId"
        data-testid="clone-provenance"
        class="mt-5 rounded-md border border-border bg-muted/50 px-4 py-3 text-sm"
      >
        Cloned from a global skill (source revision {{ skill.sourceVersion ?? '?' }}{{ skill.clonedAt ? `, cloned ${skill.clonedAt}` : '' }}).
        This copy evolves independently — edits here never change the original.
      </div>

      <section
        v-if="isGlobalSkill"
        data-testid="clone-panel"
        class="mt-5 rounded-md border border-border px-4 py-3 text-sm"
        aria-label="Clone to workspace"
      >
        <h2 class="font-semibold">Clone to workspace</h2>
        <p class="mt-1 text-muted-foreground">
          Create an independent copy of this global skill inside a workspace, then
          customise it there without changing the global original.
        </p>
        <form v-if="workspaces.length" class="mt-3 flex flex-wrap items-end gap-2" @submit.prevent="cloneToWorkspace">
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Destination workspace</span>
            <select v-model="cloneWorkspaceId" data-testid="clone-workspace" aria-label="Clone destination workspace" class="mt-1 rounded-md border border-input bg-background px-2 py-1.5 text-sm">
              <option v-for="ws in workspaces" :key="ws.id" :value="ws.id">{{ ws.name }}</option>
            </select>
          </label>
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Copy name (optional)</span>
            <input v-model="cloneName" data-testid="clone-name" :placeholder="skill.name" class="mt-1 rounded-md border border-input bg-background px-2 py-1.5 text-sm" />
          </label>
          <button type="submit" data-action="clone-to-workspace" :disabled="cloneBusy || !cloneWorkspaceId" class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            {{ cloneBusy ? 'Cloning…' : 'Clone to workspace' }}
          </button>
        </form>
        <p v-else class="mt-2 text-muted-foreground">
          No workspaces yet — <RouterLink to="/workspaces" class="font-medium text-primary hover:underline">create one</RouterLink> to clone this skill into it.
        </p>
        <p v-if="cloneError" class="mt-2 text-destructive">{{ cloneError }}</p>
      </section>

      <p class="mt-4 text-muted-foreground">{{ skill.description }}</p>

      <section v-if="skill.instructions" class="mt-10 border-t border-border pt-5">
        <h2 class="text-lg font-semibold">Instructions</h2>
        <pre class="mt-3 whitespace-pre-wrap bg-muted/60 p-4 text-sm">{{ skill.instructions }}</pre>
      </section>

      <section v-if="skill.files?.length" class="mt-10 border-t border-border pt-5" data-testid="skill-files">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-lg font-semibold">Skill package</h2>
            <p class="mt-1 text-sm text-muted-foreground">Bundled files available to agents using this skill.</p>
          </div>
          <div class="flex gap-2">
            <a
              :href="`/api/skills/${skill.id}/export?format=zip&portable=true`"
              data-action="export-zip"
              class="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
            >Download ZIP</a>
          </div>
        </div>
        <div v-if="skill.provenance" data-testid="skill-provenance" class="mt-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          Imported via {{ skill.provenance.source }}
          <template v-if="skill.provenance.repo"> from <code>{{ skill.provenance.repo }}</code></template>
          <template v-if="skill.provenance.ref"> ({{ skill.provenance.ref }})</template>
          <template v-if="skill.provenance.path"> — subpath <code>{{ skill.provenance.path }}</code></template>
        </div>
        <div class="mt-4">
          <SkillPackageExplorer
            :files="skill.files"
            :editable="false"
            :skill-name="skill.name"
            :instructions="skill.instructions"
          />
        </div>
        <div class="mt-4 space-y-2">
          <div v-for="file in skill.files" :key="file.path" class="flex items-center justify-between rounded-md border border-border px-3 py-2 text-xs font-mono">
            <span>{{ file.path }}</span>
            <a
              :href="downloadHref(file)"
              :download="downloadName(file.path)"
              data-action="download-file"
              class="shrink-0 font-sans font-medium text-primary hover:underline"
            >Download</a>
          </div>
        </div>
      </section>

      <section v-if="skill.compatibilityNotes" class="mt-10 border-t border-border pt-5">
        <h2 class="text-lg font-semibold">Compatibility</h2>
        <p class="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{{ skill.compatibilityNotes }}</p>
      </section>
    </template>
  </div>
</template>
