<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, computed, nextTick, watch } from 'vue'
import { File, FileCode, FileJson, FileText, Folder } from 'lucide-vue-next'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { api, currentWorkspaceId, setWorkspaceId } from '@/api/client.js'
import { fetchWorkspaces, scopeLabel, workspaceNameMap } from '@/lib/workspace.js'
import PersonaSections from '@/components/PersonaSections.vue'
import {
  agentSkills,
  extraAgentAttributes,
  presentPersonaSections,
  initials,
  COPY_INSTRUCTION_OPTIONS,
  buildMcpInstallInstructions,
  type McpInstallHarness,
  buildRequiredSkillInstallInstructions,
} from '@/lib/persona.js'
import {
  exportPersonaBundle,
  personaExportSourceFromRecord,
  resolvePersonaFromRecord,
  zipPersonaBundle,
  type Persona,
  type PersonaExportFormat,
  type RequiredSkillRef,
  type Workspace,
} from '@agenthub/shared'

const route = useRoute()
const router = useRouter()

const agent = ref<PersonaRecord | null>(null)
const revisions = ref<Array<{ revision: number; createdAt?: string; username?: string }>>([])
const error = ref('')
const view = ref<'profile' | 'source'>(route.query['view'] === 'source' ? 'source' : 'profile')

watch(() => route.query['view'], (v) => {
  view.value = v === 'source' ? 'source' : 'profile'
})

// The revision segment of the URL ('latest', a number, or undefined for the
// bare URL which also means latest). Preserved across view switches.
const revisionRefParam = computed(() => {
  const raw = route.params['revisionRef']
  return typeof raw === 'string' && raw !== '' ? raw : undefined
})
const revisionBasePath = computed(
  () => `/${String(route.params['username'] ?? agent.value?.username ?? '')}/${String(route.params['personaSlug'] ?? agent.value?.slug ?? '')}`,
)
function revisionPath(ref: string | number): string {
  return `${revisionBasePath.value}/${ref}`
}
const latestRevision = computed(() => {
  const fromList = revisions.value.length ? Math.max(...revisions.value.map((r) => r.revision)) : undefined
  return fromList ?? agent.value?.revision
})
const isViewingLatest = computed(
  () => agent.value?.revision !== undefined && latestRevision.value !== undefined && agent.value.revision >= latestRevision.value,
)
const revisionNumbers = computed(() =>
  revisions.value.length
    ? [...revisions.value].sort((a, b) => b.revision - a.revision).map((r) => r.revision)
    : agent.value?.revision !== undefined ? [agent.value.revision] : [],
)
function revisionTitle(n: number): string | undefined {
  const rev = revisions.value.find((r) => r.revision === n)
  if (!rev?.createdAt) return undefined
  return `Saved ${rev.createdAt}${rev.username ? ` by ${rev.username}` : ''}`
}

async function setView(next: 'profile' | 'source'): Promise<void> {
  view.value = next
  await router.replace({
    path: revisionRefParam.value ? revisionPath(revisionRefParam.value) : revisionBasePath.value,
    query: { ...route.query, view: next === 'source' ? 'source' : undefined },
  }).catch(() => undefined)
}
const openMenu = ref<string | null>(null)
const activeSection = ref('persona-overview')
const selectedFile = ref('persona.md')

// ── Scope + clone-to-workspace ───────────────────────────────────────────────
const workspaces = ref<Workspace[]>([])
const cloneWorkspaceId = ref(currentWorkspaceId())
const cloneName = ref('')
const cloneBusy = ref(false)
const cloneError = ref('')
const scopeText = computed(() =>
  agent.value ? scopeLabel(agent.value, workspaceNameMap(workspaces.value)) : '',
)
const isGlobalPersona = computed(() => !agent.value || agent.value.scope !== 'workspace')

async function cloneToWorkspace(): Promise<void> {
  if (!agent.value || !cloneWorkspaceId.value) return
  cloneBusy.value = true
  cloneError.value = ''
  try {
    setWorkspaceId(cloneWorkspaceId.value)
    const cloned = await api.post<PersonaRecord>(`/personas/${agent.value.id}/clone`, {
      workspaceId: cloneWorkspaceId.value,
      ...(cloneName.value.trim() ? { name: cloneName.value.trim() } : {}),
    })
    await router.push(`/${cloned.username}/${cloned.slug}`)
  } catch {
    cloneError.value = 'Could not clone this persona into that workspace.'
  } finally {
    cloneBusy.value = false
  }
}

const editPath = computed(() => `/${agent.value?.username}/${agent.value?.slug}/edit`)

const resolvedPersona = computed(() =>
  agent.value ? resolvePersonaFromRecord(agent.value) : undefined,
)
const extraAttributes = computed(() =>
  agent.value ? extraAgentAttributes(agent.value) : [],
)
const presentSections = computed(() =>
  resolvedPersona.value ? presentPersonaSections(resolvedPersona.value) : [],
)
const hasExamples = computed(() => !!resolvedPersona.value?.examples?.length)
const hasOverview = computed(() => {
  const p = resolvedPersona.value
  return !!p && !!(p.identity?.summary || p.bio || p.identity?.tagline || p.role?.title || p.audience?.primary)
})

interface NavItem { id: string; label: string }
const navItems = computed<NavItem[]>(() => {
  if (!agent.value) return []
  const items: NavItem[] = []
  if (hasOverview.value) items.push({ id: 'persona-overview', label: 'Overview' })
  for (const def of presentSections.value) items.push({ id: `persona-${def.id}`, label: def.title })
  if (!presentSections.value.some((d) => d.id === 'examples') && hasExamples.value) {
    items.push({ id: 'persona-examples', label: 'Examples' })
  }
  if (agentSkillsList.value.length) items.push({ id: 'persona-skills', label: 'Skills' })
  if (agent.value.systemInstructions) items.push({ id: 'persona-runtime', label: 'Runtime' })
  if (agent.value.readme) items.push({ id: 'persona-readme', label: 'README' })
  if (extraAttributes.value.length) items.push({ id: 'persona-details', label: 'Additional details' })
  return items
})

const agentSkillsList = computed(() => (agent.value ? agentSkills(agent.value) : []))

const INSTALL_OPTIONS: Array<{ kind: McpInstallHarness; label: string; hint: string }> = [
  { kind: 'opencode', label: 'OpenCode via MCP', hint: 'opencode.jsonc mcp.servers — dynamic access' },
  { kind: 'kilo', label: 'Kilo Code via MCP', hint: 'kilo.jsonc mcp — dynamic access' },
  { kind: 'openclaw', label: 'OpenClaw via MCP', hint: 'openclaw.json mcp.servers — dynamic access' },
  { kind: 'generic', label: 'Any MCP client', hint: 'Generic mcpServers config + get_persona_record flow' },
]

const exportSource = computed(() =>
  agent.value ? personaExportSourceFromRecord(agent.value) : null,
)
const bundle = computed(() =>
  exportSource.value ? exportPersonaBundle(exportSource.value, 'universal') : null,
)
const personaMarkdown = computed(() => bundle.value?.files['persona.md'] ?? '')
const bundleFilePaths = computed(() => (bundle.value ? Object.keys(bundle.value.files).sort() : []))
const selectedFileContent = computed(() => bundle.value?.files[selectedFile.value] ?? '')

const exportStateLabel = computed(() => {
  const m = bundle.value?.manifest
  if (!m) return ''
  return m.revision !== undefined ? `Exporting revision ${m.revision}` : 'Exporting current revision'
})

interface FileTreeGroup { folder: string; files: string[] }

const ROOT_FILE_ORDER = ['persona.md', 'manifest.yaml', 'manifest.json']
const fileTree = computed<FileTreeGroup[]>(() => {
  const byFolder = new Map<string, string[]>()
  for (const path of bundleFilePaths.value) {
    const idx = path.lastIndexOf('/')
    const folder = idx === -1 ? '' : path.slice(0, idx + 1)
    const group = byFolder.get(folder) ?? []
    group.push(path)
    byFolder.set(folder, group)
  }
  const root = byFolder.get('') ?? []
  root.sort((a, b) => {
    const rank = (p: string) => {
      const i = ROOT_FILE_ORDER.indexOf(p)
      return i === -1 ? ROOT_FILE_ORDER.length : i
    }
    return rank(a) - rank(b) || a.localeCompare(b)
  })
  const preferred = ['', 'persona/', 'adapters/opencode/', 'adapters/openclaw/']
  const ordered = [
    ...preferred.filter((f) => byFolder.has(f)),
    ...[...byFolder.keys()].filter((f) => !preferred.includes(f)).sort(),
  ]
  return ordered.map((folder) => ({ folder, files: byFolder.get(folder) ?? [] }))
})

function baseName(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx === -1 ? path : path.slice(idx + 1)
}

function fileIcon(path: string) {
  if (path.endsWith('.json')) return FileJson
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return FileCode
  if (path.endsWith('.md')) return FileText
  return File
}

function fileSize(path: string): string {
  const content = bundle.value?.files[path] ?? ''
  let bytes = content.length
  try {
    bytes = new TextEncoder().encode(content).length
  } catch {
    // Fall back to character count.
  }
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
}

let observer: IntersectionObserver | undefined

function setupObserver(): void {
  observer?.disconnect()
  if (typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) activeSection.value = entry.target.id
      }
    },
    { rootMargin: '-30% 0px -60% 0px' },
  )
  for (const item of navItems.value) {
    const el = document.getElementById(item.id)
    if (el) observer.observe(el)
  }
}

async function loadAgent(): Promise<void> {
  const username = String(route.params['username'])
  const slug = String(route.params['personaSlug'])
  const ref = revisionRefParam.value
  try {
    const loaded = await api.get<PersonaRecord>(ref ? `/personas/${username}/${slug}/${ref}` : `/personas/${username}/${slug}`)
    if (!loaded || typeof loaded !== 'object' || !loaded.id || !loaded.name) {
      throw new Error('Malformed persona response.')
    }
    agent.value = loaded
    error.value = ''
    revisions.value = []
    try {
      const list = await api.get<unknown>(`/personas/${agent.value.id}/revisions`)
      if (Array.isArray(list)) revisions.value = list as typeof revisions.value
    } catch {
      // Revision history unavailable: the picker falls back to the viewed revision.
    }
    await nextTick()
    setupObserver()
  } catch {
    agent.value = null
    error.value = 'Persona not found.'
  }
}

onMounted(() => {
  void loadAgent()
  void fetchWorkspaces().then((ws) => { workspaces.value = ws })
})

// Same component instance serves every revision URL: reload when the
// username/slug/revision segment changes (e.g. picker navigation).
watch(
  () => [route.params['username'], route.params['personaSlug'], route.params['revisionRef']],
  () => { void loadAgent() },
)

onBeforeUnmount(() => {
  observer?.disconnect()
})

function toggleMenu(name: string): void {
  openMenu.value = openMenu.value === name ? null : name
}

async function remove(): Promise<void> {
  if (!agent.value) return
  openMenu.value = null
  if (typeof window !== 'undefined' && typeof window.confirm === 'function'
    && !window.confirm(`Delete ${agent.value.name}? This cannot be undone.`)) {
    return
  }
  try {
    await api.delete(`/personas/${agent.value.id}`)
    await router.push('/personas?filter=mine')
  } catch {
    error.value = 'Could not delete this persona.'
  }
}

const instructionsCopied = ref(false)
async function copyInstallKind(kind: McpInstallHarness): Promise<void> {
  if (!agent.value) return
  openMenu.value = null
  try {
    await navigator.clipboard.writeText(buildMcpInstallInstructions(agent.value, kind))
    instructionsCopied.value = true
    setTimeout(() => { instructionsCopied.value = false }, 2000)
  } catch {
    // Clipboard unavailable — downloads in the Source view still work.
  }
}

const copiedRequiredSkill = ref<string | null>(null)
async function copyRequiredSkillInstall(ref: RequiredSkillRef, key: string): Promise<void> {
  if (!agent.value) return
  try {
    await navigator.clipboard.writeText(buildRequiredSkillInstallInstructions(agent.value, ref))
    copiedRequiredSkill.value = key
    setTimeout(() => { if (copiedRequiredSkill.value === key) copiedRequiredSkill.value = null }, 2000)
  } catch {
    // Clipboard unavailable — instructions remain visible in the section.
  }
}

function download(filename: string, content: string | Uint8Array, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function exportMarkdown(): void {
  if (!agent.value || !bundle.value) return
  openMenu.value = null
  download(`${agent.value.slug}-persona.md`, bundle.value.files['persona.md']!, 'text/markdown')
}

function exportBundle(): void {
  if (!agent.value || !bundle.value) return
  openMenu.value = null
  download(`${agent.value.slug}-persona.json`, JSON.stringify(bundle.value.files, null, 2), 'application/json')
}

function downloadZip(format: PersonaExportFormat): void {
  if (!agent.value || !exportSource.value) return
  openMenu.value = null
  const platform = exportPersonaBundle(exportSource.value, format)
  const zip = zipPersonaBundle(platform.files)
  download(`${agent.value.slug}-${format}.zip`, zip, 'application/zip')
}

</script>

<template>
  <div class="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-10">
    <p v-if="error" class="text-destructive">{{ error }}</p>
    <template v-else-if="agent">
      <!-- ── Profile header ─────────────────────────────────────────────── -->
      <header class="flex flex-wrap items-start gap-4">
        <div class="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-xl font-semibold">
          <img v-if="agent.avatarUrl" :src="agent.avatarUrl" alt="" class="h-full w-full object-cover" />
          <span v-else>{{ initials(resolvedPersona?.name ?? agent.name ?? '') }}</span>
        </div>

        <div class="min-w-0 flex-1">
          <h1 class="text-3xl font-bold tracking-tight sm:text-4xl">{{ agent.name }}</h1>
          <p class="mt-1 max-w-2xl text-muted-foreground">{{ agent.description }}</p>
          <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
            <RouterLink
              v-if="agent.username"
              :to="`/${agent.username}`"
              class="font-medium text-foreground hover:text-primary"
            >@{{ agent.username }}</RouterLink>
            <span v-if="agent.revision !== undefined" class="font-mono">
              Revision {{ agent.revision }}
              <span v-if="isViewingLatest" class="rounded-lg bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground">latest</span>
            </span>
            <span data-testid="scope-label" class="rounded-full border border-border px-2 py-0.5 text-xs font-medium text-foreground">{{ scopeText }}</span>
            <span v-if="agent.licence" class="font-mono">{{ agent.licence }}</span>
            <span v-if="agent.category" class="capitalize">{{ agent.category }}</span>
            <span v-if="resolvedPersona?.role?.title" class="rounded-lg bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground">{{ resolvedPersona.role.title }}</span>
          </div>
          <div v-if="latestRevision !== undefined" data-testid="persona-revisions" class="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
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
              :aria-current="agent.revision === n ? 'true' : undefined"
              :title="revisionTitle(n)"
              :class="agent.revision === n ? 'rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground' : 'rounded-full border border-border px-2 py-0.5 text-xs font-medium hover:bg-muted'"
            >{{ n }}</RouterLink>
          </div>
        </div>

        <!-- Actions: Install persona (primary, MCP-first) · Edit · Export ▾ · More ▾ -->
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative">
            <button
              type="button"
              data-action="use-via-mcp"
              aria-haspopup="menu"
              :aria-expanded="openMenu === 'install'"
              title="Connect a harness to Agent Persona Hub over MCP so it retrieves this persona dynamically"
              class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              @click="toggleMenu('install')"
            >
              {{ instructionsCopied ? 'Copied ✓' : 'Use via MCP ▾' }}
            </button>
            <div
              v-if="openMenu === 'install'"
              role="menu"
              class="absolute right-0 z-20 mt-1 w-72 rounded-md border border-border bg-background p-1 shadow-lg"
            >
              <p class="px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">
                Connect via MCP — recommended. Your harness then retrieves this persona (and its skills) from Agent Persona Hub dynamically; copies it below.
              </p>
              <button
                v-for="option in INSTALL_OPTIONS"
                :key="option.kind"
                type="button"
                role="menuitem"
                :data-install-kind="option.kind"
                class="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-muted"
                @click="copyInstallKind(option.kind)"
              >
                <span class="block text-sm font-medium">{{ option.label }}</span>
                <span class="block text-xs text-muted-foreground">{{ option.hint }}</span>
              </button>
              <p class="border-t border-border px-2 pb-1.5 pt-2 text-xs text-muted-foreground">
                Prefer files? Use Export for portable bundles.
              </p>
            </div>
          </div>

          <RouterLink
            :to="editPath"
            class="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
          >
            Edit Persona
          </RouterLink>

          <div class="relative">
            <button
              type="button"
              aria-haspopup="menu"
              :aria-expanded="openMenu === 'export'"
              class="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
              @click="toggleMenu('export')"
            >
              Download ▾
            </button>
            <div
              v-if="openMenu === 'export'"
              role="menu"
              class="absolute right-0 z-20 mt-1 w-52 rounded-md border border-border bg-background p-1 shadow-lg"
            >
              <button type="button" role="menuitem" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted" @click="exportMarkdown">Export persona.md</button>
              <button type="button" role="menuitem" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted" @click="exportBundle">Export complete bundle</button>
              <button type="button" role="menuitem" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted" @click="downloadZip('universal')">Universal bundle (.zip)</button>
              <button type="button" role="menuitem" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted" @click="downloadZip('opencode')">OpenCode bundle (.zip)</button>
              <button type="button" role="menuitem" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted" @click="downloadZip('openclaw')">OpenClaw bundle (.zip)</button>
              <button type="button" role="menuitem" class="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted" @click="downloadZip('kilo')">Kilo Code bundle (.zip)</button>
            </div>
          </div>

          <div class="relative">
            <button
              type="button"
              aria-haspopup="menu"
              :aria-expanded="openMenu === 'more'"
              class="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
              @click="toggleMenu('more')"
            >
              More ▾
            </button>
            <div
              v-if="openMenu === 'more'"
              role="menu"
              class="absolute right-0 z-20 mt-1 w-52 rounded-md border border-border bg-background p-1 shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                class="block w-full rounded-lg px-2 py-1.5 text-left text-sm text-destructive hover:bg-muted"
                @click="remove"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      </header>

      <div
        v-if="agent.revision !== undefined && latestRevision !== undefined && !isViewingLatest"
        data-testid="revision-notice"
        class="mt-5 rounded-md border border-border bg-muted/50 px-4 py-3 text-sm"
      >
        Viewing revision {{ agent.revision }} — an immutable snapshot, not the latest.
        Latest is revision {{ latestRevision }}:
        <RouterLink :to="revisionPath('latest')" class="font-medium text-primary hover:underline">view latest</RouterLink>
      </div>

      <div
        v-if="agent.sourceAssetId"
        data-testid="clone-provenance"
        class="mt-5 rounded-md border border-border bg-muted/50 px-4 py-3 text-sm"
      >
        Cloned from a global persona (source revision {{ agent.sourceVersion ?? '?' }}{{ agent.clonedAt ? `, cloned ${agent.clonedAt}` : '' }}).
        This copy evolves independently — edits here never change the original.
      </div>

      <section
        v-if="isGlobalPersona"
        data-testid="clone-panel"
        class="mt-5 rounded-md border border-border px-4 py-3 text-sm"
        aria-label="Clone to workspace"
      >
        <h2 class="font-semibold">Clone to workspace</h2>
        <p class="mt-1 text-muted-foreground">
          Create an independent copy of this global persona inside a workspace, then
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
            <input v-model="cloneName" data-testid="clone-name" :placeholder="agent.name" class="mt-1 rounded-md border border-input bg-background px-2 py-1.5 text-sm" />
          </label>
          <button type="submit" data-action="clone-to-workspace" :disabled="cloneBusy || !cloneWorkspaceId" class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            {{ cloneBusy ? 'Cloning…' : 'Clone to workspace' }}
          </button>
        </form>
        <p v-else class="mt-2 text-muted-foreground">
          No workspaces yet — <RouterLink to="/workspaces" class="font-medium text-primary hover:underline">create one</RouterLink> to clone this persona into it.
        </p>
        <p v-if="cloneError" class="mt-2 text-destructive">{{ cloneError }}</p>
      </section>

      <!-- ── View tabs ──────────────────────────────────────────────────── -->
      <div class="mt-6 flex gap-1 border-b border-border" role="tablist" aria-label="Persona views">
        <button
          type="button"
          role="tab"
          data-view="profile"
          :aria-selected="view === 'profile'"
          class="-mb-px border-b-2 px-3 py-2 text-sm"
          :class="view === 'profile' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
          @click="setView('profile')"
        >
          Profile
        </button>
        <button
          type="button"
          role="tab"
          data-view="source"
          :aria-selected="view === 'source'"
          class="-mb-px border-b-2 px-3 py-2 text-sm"
          :class="view === 'source' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
          @click="setView('source')"
        >
          Source
        </button>
      </div>

      <!-- ── Profile view ───────────────────────────────────────────────── -->
      <div v-if="view === 'profile'" class="mt-6 scroll-smooth lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-8">
        <!-- Mobile / tablet section chips -->
        <nav
          v-if="navItems.length > 1"
          class="sticky top-0 z-10 -mx-4 mb-5 flex gap-1.5 overflow-x-auto border-b border-border bg-background/95 px-4 py-2 lg:hidden"
          aria-label="Persona sections"
        >
          <a
            v-for="item in navItems"
            :key="item.id"
            :href="`#${item.id}`"
            class="shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium"
            :class="activeSection === item.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground'"
          >{{ item.label }}</a>
        </nav>

        <!-- Desktop sticky section navigation -->
        <aside v-if="navItems.length > 1" class="hidden lg:block">
          <nav class="sticky top-6 self-start" aria-label="Persona sections">
            <p class="text-sm font-medium">On this page</p>
            <ul class="mt-2 space-y-1 text-sm">
              <li v-for="item in navItems" :key="item.id">
                <a
                  :href="`#${item.id}`"
                  class="block rounded-lg px-2 py-1"
                  :class="activeSection === item.id ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'"
                >{{ item.label }}</a>
              </li>
            </ul>
          </nav>
        </aside>

        <div class="min-w-0">
          <section
            v-if="hasOverview && resolvedPersona"
            id="persona-overview"
            class="mb-8 scroll-mt-24 border-t border-border pt-5"
          >
            <h2 class="text-sm font-semibold tracking-tight">Overview</h2>
            <p v-if="resolvedPersona.identity?.summary || resolvedPersona.bio" class="mt-2 whitespace-pre-wrap text-sm">
              {{ resolvedPersona.identity?.summary || resolvedPersona.bio }}
            </p>
            <p v-if="resolvedPersona.identity?.tagline" class="mt-1 text-sm italic text-muted-foreground">
              “{{ resolvedPersona.identity.tagline }}”
            </p>
            <dl class="mt-3 grid gap-3 text-sm sm:grid-cols-3">
              <div v-if="resolvedPersona.role?.title">
                <dt class="text-xs font-medium text-muted-foreground">Role</dt>
                <dd class="mt-0.5 font-medium">{{ resolvedPersona.role.title }}</dd>
              </div>
              <div v-if="resolvedPersona.audience?.primary">
                <dt class="text-xs font-medium text-muted-foreground">Serves</dt>
                <dd class="mt-0.5 font-medium">{{ resolvedPersona.audience.primary }}</dd>
              </div>
              <div v-if="resolvedPersona.purpose?.mission">
                <dt class="text-xs font-medium text-muted-foreground">Mission</dt>
                <dd class="mt-0.5">{{ resolvedPersona.purpose.mission.split('\n')[0] }}</dd>
              </div>
            </dl>
          </section>

          <PersonaSections v-if="resolvedPersona" :persona="resolvedPersona" />

          <section
            v-if="agentSkillsList.length"
            id="persona-skills"
            class="mb-8 scroll-mt-24 border-t border-border pt-5"
          >
            <h2 class="text-sm font-semibold tracking-tight">Skills</h2>
            <p class="mt-1 text-sm text-muted-foreground">
              Skills this persona uses. Install each one separately —
              read it with <span class="font-mono text-xs">get_skill</span> before you rely on it.
            </p>
            <div class="mt-3 divide-y divide-border">
              <div v-for="ref in agentSkillsList" :key="`${ref.username ?? ''}/${ref.slug}`" class="py-3 first:pt-1">
                <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <RouterLink
                    v-if="ref.username"
                    :to="`/skills/${ref.username}/${ref.slug}`"
                    class="font-medium hover:text-primary"
                  >{{ ref.name ?? ref.slug }}</RouterLink>
                  <span v-else class="font-medium">{{ ref.name ?? ref.slug }}</span>
                  <span class="font-mono text-xs text-muted-foreground">
                    {{ ref.username ? `${ref.username}/` : '' }}{{ ref.slug }}
                  </span>
                </div>
                <details class="mt-2">
                  <summary class="cursor-pointer text-sm font-medium">Install instructions</summary>
                  <pre class="mt-2 whitespace-pre-wrap bg-muted/60 p-3 text-sm">{{ buildRequiredSkillInstallInstructions(agent, ref) }}</pre>
                  <button
                    type="button"
                    data-action="copy-required-skill"
                    class="mt-2 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted"
                    @click="copyRequiredSkillInstall(ref, `skills:${ref.slug}`)"
                  >
                    {{ copiedRequiredSkill === `skills:${ref.slug}` ? 'Copied ✓' : 'Copy install instructions' }}
                  </button>
                </details>
              </div>
            </div>
          </section>

          <section
            v-if="agent.systemInstructions"
            id="persona-runtime"
            class="mb-8 scroll-mt-24 border-t border-border pt-5"
          >
            <h2 class="text-sm font-semibold tracking-tight">Runtime instructions</h2>
            <p class="mt-1 text-sm text-muted-foreground">Persona-level runtime instruction — not part of the portable persona.</p>
            <pre class="mt-3 whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm">{{ agent.systemInstructions }}</pre>
          </section>

          <section
            v-if="agent.readme"
            id="persona-readme"
            class="mb-8 scroll-mt-24 border-t border-border pt-5"
          >
            <h2 class="text-sm font-semibold tracking-tight">README</h2>
            <pre class="prose mt-3 whitespace-pre-wrap text-sm">{{ agent.readme }}</pre>
          </section>

          <section
            v-if="extraAttributes.length"
            id="persona-details"
            class="mb-8 scroll-mt-24 border-t border-border pt-5"
          >
            <h2 class="text-sm font-semibold tracking-tight">Additional details</h2>
            <dl class="mt-3 space-y-4 text-sm">
              <div v-for="attr in extraAttributes" :key="attr.key">
                <dt class="text-xs font-medium text-muted-foreground">{{ attr.label }}</dt>
                <dd v-if="attr.list" class="mt-1.5">
                  <ul class="list-disc space-y-1 pl-5">
                    <li v-for="item in attr.list" :key="item">{{ item }}</li>
                  </ul>
                </dd>
                <dd v-else-if="attr.entries" class="mt-1.5">
                  <dl class="space-y-2 border-l-2 border-border pl-3">
                    <div v-for="sub in attr.entries" :key="sub.label">
                      <dt class="text-xs font-medium text-muted-foreground">{{ sub.label }}</dt>
                      <dd class="whitespace-pre-wrap">{{ sub.value }}</dd>
                    </div>
                  </dl>
                </dd>
                <dd v-else class="mt-0.5 whitespace-pre-wrap">{{ attr.scalar }}</dd>
              </div>
            </dl>
          </section>

          <div
            v-if="navItems.length === 0"
            data-testid="profile-empty"
            class="rounded-md border border-border bg-muted/30 p-6 text-sm text-muted-foreground"
          >
            No profile sections have been added to this persona yet.
            <RouterLink :to="editPath" class="font-medium text-primary hover:underline">Edit Persona</RouterLink>
            to add identity, role, expertise, and guidelines.
          </div>

        </div>
      </div>

      <!-- ── Source view ────────────────────────────────────────────────── -->
      <div v-else class="mt-6">
        <p class="text-sm text-muted-foreground">
          The portable persona definition exactly as exported — Markdown with YAML frontmatter,
          plus the machine-readable manifest. Copy it into any harness or AI assistant.
        </p>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" class="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted" @click="exportMarkdown">Download persona.md</button>
          <button type="button" class="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted" @click="exportBundle">Download complete bundle</button>
        </div>

        <p class="mt-3 text-sm text-muted-foreground" data-testid="export-state">{{ exportStateLabel }}</p>

        <div v-if="bundle?.warnings.length" class="mt-4">
          <p class="text-sm font-medium">Conversion warnings</p>
          <ul class="mt-1 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
            <li v-for="warning in bundle.warnings" :key="warning">{{ warning }}</li>
          </ul>
        </div>

        <div class="mt-5 overflow-hidden rounded-md border border-border">
          <div class="flex items-center justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2">
            <p class="min-w-0 truncate font-mono text-sm">{{ selectedFile }}</p>
            <span class="shrink-0 font-mono text-xs text-muted-foreground">{{ fileSize(selectedFile) }}</span>
          </div>
          <div class="flex flex-col sm:flex-row">
            <div
              class="max-h-64 shrink-0 overflow-y-auto border-b border-border p-2 sm:max-h-[32rem] sm:w-60 sm:border-b-0 sm:border-r"
              role="tree"
              aria-label="Bundle files"
            >
              <div v-for="group in fileTree" :key="group.folder || '(root)'" class="mb-2 last:mb-0">
                <p class="flex items-center gap-1.5 px-2 pb-1 pt-2 font-mono text-xs font-medium text-muted-foreground">
                  <Folder v-if="group.folder" class="h-3.5 w-3.5 shrink-0" />
                  {{ group.folder || './' }}
                </p>
                <div class="ml-3 border-l border-border pl-1">
                  <button
                    v-for="path in group.files"
                    :key="path"
                    type="button"
                    role="treeitem"
                    :aria-selected="selectedFile === path"
                    :title="path"
                    class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-mono text-xs hover:bg-muted"
                    :class="selectedFile === path ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground'"
                    @click="selectedFile = path"
                  >
                    <component :is="fileIcon(path)" class="h-3.5 w-3.5 shrink-0" />
                    <span class="truncate">{{ baseName(path) }}</span>
                  </button>
                </div>
              </div>
            </div>
            <pre class="max-h-[32rem] min-w-0 flex-1 overflow-auto whitespace-pre bg-muted/30 p-4 text-xs">{{ selectedFileContent }}</pre>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
