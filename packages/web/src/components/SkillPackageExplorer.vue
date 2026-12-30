<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, ChevronRight, File, FileCode, FileJson, FileText, Folder } from 'lucide-vue-next'
import {
  SKILL_FILES_GUIDANCE,
  inferSkillFileMimeType,
  isLikelyBinaryMimeType,
  validateSkillFiles,
  type SkillFile,
} from '@agenthub/shared'

interface TreeNode {
  name: string
  path: string
  isDir: boolean
  fileIndex?: number
  file?: SkillFile
  children: TreeNode[]
}

const props = withDefaults(
  defineProps<{
    files: SkillFile[]
    editable?: boolean
    skillName?: string
    instructions?: string
  }>(),
  {
    editable: false,
    skillName: '',
    instructions: '',
  },
)

const emit = defineEmits<{
  (e: 'update:files', files: SkillFile[]): void
  (e: 'select-entrypoint'): void
}>()

const selectedPath = ref<string>('SKILL.md')
const newFilePath = ref('')
const uploadError = ref('')
const collapsedDirs = ref<Set<string>>(new Set())
const fileInputRef = ref<HTMLInputElement | null>(null)

function triggerUpload(): void {
  fileInputRef.value?.click()
}

const validationErrors = computed(() => validateSkillFiles(props.files))

const tree = computed<TreeNode[]>(() => {
  const root: TreeNode[] = []
  const dirMap = new Map<string, TreeNode>()

  const ensureDir = (dirPath: string): TreeNode => {
    const existing = dirMap.get(dirPath)
    if (existing) return existing
    const parts = dirPath.split('/')
    const name = parts[parts.length - 1] ?? dirPath
    const node: TreeNode = { name, path: dirPath, isDir: true, children: [] }
    dirMap.set(dirPath, node)
    if (parts.length === 1) {
      root.push(node)
    } else {
      const parent = ensureDir(parts.slice(0, -1).join('/'))
      parent.children.push(node)
    }
    return node
  }

  props.files.forEach((file, index) => {
    const clean = file.path.trim()
    if (!clean) return
    const parts = clean.split('/')
    const name = parts[parts.length - 1] ?? clean
    const fileNode: TreeNode = { name, path: clean, isDir: false, fileIndex: index, file, children: [] }
    if (parts.length === 1) {
      root.push(fileNode)
    } else {
      const parent = ensureDir(parts.slice(0, -1).join('/'))
      parent.children.push(fileNode)
    }
  })

  const sortNodes = (nodes: TreeNode[]): TreeNode[] => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const n of nodes) {
      if (n.isDir) sortNodes(n.children)
    }
    return nodes
  }

  return sortNodes(root)
})

const flatTreeRows = computed(() => {
  const rows: Array<{ node: TreeNode; depth: number }> = []
  const walk = (nodes: TreeNode[], depth: number) => {
    for (const node of nodes) {
      rows.push({ node, depth })
      if (node.isDir && !collapsedDirs.value.has(node.path)) {
        walk(node.children, depth + 1)
      }
    }
  }
  walk(tree.value, 0)
  return rows
})

const selectedFile = computed<{ index: number; file: SkillFile } | null>(() => {
  if (selectedPath.value === 'SKILL.md') return null
  const idx = props.files.findIndex((f) => f.path === selectedPath.value)
  if (idx === -1) return null
  return { index: idx, file: props.files[idx]! }
})

function toggleDir(path: string): void {
  const next = new Set(collapsedDirs.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  collapsedDirs.value = next
}

function selectNode(path: string): void {
  selectedPath.value = path
  if (path === 'SKILL.md') emit('select-entrypoint')
}

function addFile(path: string): void {
  const next = [...props.files, { path, content: '', encoding: 'utf8' as const }]
  emit('update:files', next)
  selectedPath.value = path
}

function addCustomFile(): void {
  const path = newFilePath.value.trim()
  if (!path) return
  addFile(path)
  newFilePath.value = ''
}

function removeFile(index: number): void {
  const removed = props.files[index]
  const next = props.files.filter((_, i) => i !== index)
  emit('update:files', next)
  if (removed && selectedPath.value === removed.path) {
    selectedPath.value = next[0]?.path ?? 'SKILL.md'
  }
}

function updateFileField(index: number, patch: Partial<SkillFile>): void {
  const next = props.files.map((f, i) => (i === index ? { ...f, ...patch } : f))
  emit('update:files', next)
  if (patch.path !== undefined) {
    selectedPath.value = patch.path
  }
}

function fileIcon(path: string) {
  if (path.endsWith('.json')) return FileJson
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return FileCode
  if (path.endsWith('.md')) return FileText
  return File
}

function formatLanguage(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const map: Record<string, string> = {
    md: 'Markdown',
    sh: 'Shell',
    bash: 'Shell',
    py: 'Python',
    js: 'JavaScript',
    ts: 'TypeScript',
    json: 'JSON',
    yaml: 'YAML',
    yml: 'YAML',
    toml: 'TOML',
    html: 'HTML',
    css: 'CSS',
    svg: 'SVG',
  }
  return map[ext] ?? (ext ? ext.toUpperCase() : 'Text')
}

function isBinaryFile(file: SkillFile): boolean {
  if (file.encoding === 'base64') return true
  const mime = file.mimeType ?? inferSkillFileMimeType(file.path, file.encoding ?? 'utf8')
  return isLikelyBinaryMimeType(mime)
}

function isImagePreviewable(file: SkillFile): boolean {
  const mime = (file.mimeType ?? inferSkillFileMimeType(file.path, file.encoding ?? 'utf8')).toLowerCase()
  return mime.startsWith('image/') && !mime.includes('svg') && file.encoding === 'base64'
}

function downloadHref(file: SkillFile): string {
  const mime = file.mimeType ?? inferSkillFileMimeType(file.path, file.encoding ?? 'utf8')
  if (file.encoding === 'base64') {
    return `data:${mime};base64,${file.content}`
  }
  return `data:${mime};charset=utf-8,${encodeURIComponent(file.content)}`
}

function downloadName(path: string): string {
  return path.split('/').pop() || 'file'
}

function formatBytes(file: SkillFile): string {
  const bytes = file.size ?? (file.encoding === 'base64' ? Math.floor((file.content.length * 3) / 4) : file.content.length)
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

async function handleFileUpload(event: Event): Promise<void> {
  uploadError.value = ''
  const input = event.target as HTMLInputElement
  const list = input.files
  if (!list || list.length === 0) return

  const added: SkillFile[] = []
  for (const item of Array.from(list)) {
    const relPath = (item.webkitRelativePath || item.name).replace(/^\.\//, '')
    const mime = item.type || inferSkillFileMimeType(relPath)
    const binary = isLikelyBinaryMimeType(mime)
    const buf = new Uint8Array(await item.arrayBuffer())
    if (binary) {
      let bin = ''
      for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]!)
      added.push({
        path: relPath,
        content: btoa(bin),
        encoding: 'base64',
        mimeType: mime,
        size: buf.length,
      })
    } else {
      added.push({
        path: relPath,
        content: new TextDecoder('utf-8').decode(buf),
        encoding: 'utf8',
        mimeType: mime,
        size: buf.length,
      })
    }
  }

  emit('update:files', [...props.files, ...added])
  if (added[0]) selectedPath.value = added[0].path
  input.value = ''
}
</script>

<template>
  <div
    :class="editable ? 'space-y-3 rounded-md border border-border p-3' : 'space-y-3'"
    data-testid="skill-package-explorer"
  >
    <div v-if="editable" class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <p class="text-sm font-medium">Skill package files</p>
        <p data-testid="skill-files-help" class="text-xs text-muted-foreground">{{ SKILL_FILES_GUIDANCE }}</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" data-action="add-reference" class="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted" @click="addFile('references/new-file.md')">+ Reference</button>
        <button type="button" data-action="add-script" class="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted" @click="addFile('scripts/new-script.sh')">+ Script</button>
        <button type="button" data-action="upload-files" class="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted" @click="triggerUpload">Upload file(s)</button>
        <input ref="fileInputRef" type="file" multiple data-testid="skill-file-upload" class="hidden" @change="handleFileUpload" />
      </div>
    </div>

    <div v-if="editable" class="flex items-center gap-2">
      <input
        v-model="newFilePath"
        data-testid="new-file-path-input"
        placeholder="Add any safe relative path (e.g. assets/logo.png or docs/v1/spec.md)"
        class="w-full min-w-0 rounded-md border border-input bg-background px-3 py-1.5 text-xs font-mono"
        @keydown.enter.prevent="addCustomFile"
      />
      <button type="button" data-action="add-custom-file" class="shrink-0 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted" @click="addCustomFile">+ Add path</button>
    </div>

    <p v-if="uploadError" class="text-xs text-destructive">{{ uploadError }}</p>
    <ul v-if="editable && validationErrors.length" data-testid="explorer-validation-errors" class="space-y-1 text-xs text-destructive">
      <li v-for="(err, i) in validationErrors" :key="i">{{ err.message }}</li>
    </ul>

    <div class="overflow-hidden rounded-md border border-border">
      <!-- Top header bar (aligned with Persona source viewer) -->
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2">
        <div class="flex min-w-0 items-center gap-2">
          <p class="min-w-0 truncate font-mono text-sm">
            {{ selectedPath === 'SKILL.md' ? 'SKILL.md' : (selectedFile?.file.path ?? selectedPath) }}
          </p>
          <span
            v-if="selectedPath === 'SKILL.md'"
            class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
          >Agent Skills Entrypoint</span>
          <span
            v-else-if="selectedFile"
            class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
          >
            {{ isBinaryFile(selectedFile.file) ? (selectedFile.file.mimeType || 'Binary') : formatLanguage(selectedFile.file.path) }}
          </span>
        </div>
        <div class="flex shrink-0 items-center gap-3">
          <span v-if="selectedFile" class="font-mono text-xs text-muted-foreground">{{ formatBytes(selectedFile.file) }}</span>
          <a
            v-if="selectedFile"
            :href="downloadHref(selectedFile.file)"
            :download="downloadName(selectedFile.file.path)"
            data-action="download-selected-file"
            class="text-xs font-medium text-primary hover:underline"
          >Download</a>
          <button
            v-if="editable && selectedFile"
            type="button"
            :data-action="`remove-file-${selectedFile.index}`"
            class="rounded border border-border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted"
            @click="removeFile(selectedFile.index)"
          >Remove</button>
        </div>
      </div>

      <!-- Split pane -->
      <div class="flex flex-col sm:flex-row">
        <!-- Hierarchical tree -->
        <div
          class="max-h-64 shrink-0 overflow-y-auto border-b border-border p-2 sm:max-h-[32rem] sm:w-60 sm:border-b-0 sm:border-r"
          role="tree"
          aria-label="Package files"
          data-testid="package-tree"
        >
          <button
            type="button"
            role="treeitem"
            data-tree-item="SKILL.md"
            :aria-selected="selectedPath === 'SKILL.md'"
            :class="selectedPath === 'SKILL.md' ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground'"
            class="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left font-mono text-xs hover:bg-muted"
            @click="selectNode('SKILL.md')"
          >
            <span class="flex min-w-0 items-center gap-2">
              <FileText class="h-3.5 w-3.5 shrink-0" />
              <span class="truncate">SKILL.md</span>
            </span>
            <span class="shrink-0 rounded bg-muted px-1 text-[10px] font-sans text-muted-foreground">entry</span>
          </button>

          <div v-if="files.length === 0" class="px-2 py-2 text-xs text-muted-foreground">
            No additional package files.
          </div>

          <template v-for="{ node, depth } in flatTreeRows" :key="node.path">
            <button
              v-if="node.isDir"
              type="button"
              :style="{ paddingLeft: `${depth * 12 + 8}px` }"
              class="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left font-mono text-xs font-medium text-muted-foreground hover:bg-muted"
              @click="toggleDir(node.path)"
            >
              <ChevronRight v-if="collapsedDirs.has(node.path)" class="h-3.5 w-3.5 shrink-0" />
              <ChevronDown v-else class="h-3.5 w-3.5 shrink-0" />
              <Folder class="h-3.5 w-3.5 shrink-0" />
              <span class="truncate">{{ node.name }}/</span>
            </button>
            <button
              v-else
              type="button"
              role="treeitem"
              :data-tree-item="node.path"
              :aria-selected="selectedPath === node.path"
              :title="node.path"
              :style="{ paddingLeft: `${depth * 12 + 8}px` }"
              :class="selectedPath === node.path ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground'"
              class="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left font-mono text-xs hover:bg-muted"
              @click="selectNode(node.path)"
            >
              <span class="flex min-w-0 items-center gap-2">
                <component :is="fileIcon(node.path)" class="h-3.5 w-3.5 shrink-0" />
                <span class="truncate">{{ node.name }}</span>
              </span>
              <span v-if="isBinaryFile(node.file!)" class="shrink-0 rounded bg-muted px-1 text-[10px] font-sans">BIN</span>
            </button>
          </template>
        </div>

        <!-- Inspector / Editor -->
        <div class="min-w-0 flex-1 bg-muted/30">
          <template v-if="selectedPath === 'SKILL.md'">
            <p class="border-b border-border/60 px-4 py-2 text-xs text-muted-foreground">
              Generated from the skill's name, description, tags, and instructions above.
            </p>
            <pre v-if="instructions" class="max-h-[32rem] w-full overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-xs">{{ instructions }}</pre>
            <p v-else class="p-4 text-xs italic text-muted-foreground">No instructions body yet.</p>
          </template>

          <template v-else-if="selectedFile">
            <div v-if="editable" class="space-y-3 bg-background p-3">
              <label class="block">
                <span class="text-[11px] text-muted-foreground">Path</span>
                <input
                  :value="selectedFile.file.path"
                  data-skill-file-path
                  class="mt-0.5 w-full min-w-0 rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-mono"
                  @input="updateFileField(selectedFile.index, { path: ($event.target as HTMLInputElement).value })"
                />
              </label>

              <div v-if="isBinaryFile(selectedFile.file)" class="rounded-md border border-border bg-muted/30 p-3 text-xs">
                <img
                  v-if="isImagePreviewable(selectedFile.file)"
                  :src="downloadHref(selectedFile.file)"
                  :alt="selectedFile.file.path"
                  class="mb-2 max-h-48 rounded border border-border object-contain"
                />
                <p class="text-muted-foreground">
                  Binary file ({{ selectedFile.file.mimeType ?? 'application/octet-stream' }}, {{ formatBytes(selectedFile.file) }}).
                  Use Download above to save or inspect locally.
                </p>
              </div>
              <textarea
                v-else
                :value="selectedFile.file.content"
                data-skill-file-content
                rows="12"
                placeholder="File content"
                class="w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-xs font-mono"
                @input="updateFileField(selectedFile.index, { content: ($event.target as HTMLTextAreaElement).value })"
              />
            </div>

            <div v-else-if="isBinaryFile(selectedFile.file)" class="p-4 text-xs">
              <img
                v-if="isImagePreviewable(selectedFile.file)"
                :src="downloadHref(selectedFile.file)"
                :alt="selectedFile.file.path"
                class="mb-2 max-h-48 rounded border border-border object-contain"
              />
              <p class="text-muted-foreground">
                Binary file ({{ selectedFile.file.mimeType ?? 'application/octet-stream' }}, {{ formatBytes(selectedFile.file) }}).
                Use Download above to save or inspect locally.
              </p>
            </div>
            <pre v-else class="max-h-[32rem] w-full overflow-auto whitespace-pre p-4 font-mono text-xs">{{ selectedFile.file.content }}</pre>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
