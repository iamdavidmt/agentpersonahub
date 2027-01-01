<script setup lang="ts">
import { ref, computed } from 'vue'
import { AGENTHUB_MCP_SKILL, AGENTHUB_MCP_SKILL_HANDLE } from '@agenthub/shared'
import { defaultApiBase as resolveDefaultApiBase } from '@/lib/persona.js'

// Default API base (see defaultApiBase in lib/persona): explicit build-time
// env wins (absolutised when relative, e.g. "/api" behind the Docker Caddy
// proxy); otherwise derived from the host the web UI itself was loaded from
// (so opening the UI via a LAN IP yields that same host:3001 instead of
// localhost in host dev).
const defaultApiBase = resolveDefaultApiBase()

const customHost = ref('')

/** Normalises user input like "192.168.1.42:8080", "https://api.example.com/" or ".../mcp" to a bare origin. */
function normalizeHost(input: string): string {
  let value = input.trim()
  if (!value) return defaultApiBase.replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`
  value = value.replace(/\/+$/, '')
  value = value.replace(/\/(mcp|llms\.txt)$/, '')
  return value.replace(/\/+$/, '')
}

const apiBase = computed(() => normalizeHost(customHost.value))
const mcpUrl = computed(() => `${apiBase.value}/mcp`)
const llmsUrl = computed(() => `${apiBase.value}/llms.txt`)
const clientConfig = computed(() =>
  JSON.stringify({ mcpServers: { 'agent-persona-hub': { url: mcpUrl.value } } }, null, 2),
)

const copied = ref(false)
async function copyInstructions(): Promise<void> {
  try {
    await navigator.clipboard.writeText(
      `Visit this page ${llmsUrl.value} and follow its instructions to connect to Agent Persona Hub MCP. ` +
      `Once connected, immediately call get_skill with username "${AGENTHUB_MCP_SKILL.username}" and slug "${AGENTHUB_MCP_SKILL.slug}" ` +
      `to read the "${AGENTHUB_MCP_SKILL.name}" getting-started skill (${AGENTHUB_MCP_SKILL_HANDLE}) before using other Agent Persona Hub tools. ` +
      `If get_skill reports the skill is not found, or list_persona_records/list_skills are empty (a fresh instance starts with no personas or skills yet apart from that skill), do not stop: continue with the llms.txt instructions directly. ` +
      `When a user requests a task — or when connected to a workspace with scoped personas or instructions — automatically discover and apply relevant skills (list_skills / skills/list) and personas (search_personas / get_persona) without requiring the user to mention Agent Persona Hub.`,
    )
    copied.value = true
    setTimeout(() => { copied.value = false }, 2000)
  } catch {
    // Clipboard unavailable — the llms.txt URL remains visible above.
  }
}

const status = ref<'idle' | 'checking' | 'ok' | 'fail'>('idle')
async function checkConnection(): Promise<void> {
  status.value = 'checking'
  try {
    const res = await fetch(`${apiBase.value}/health`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    status.value = 'ok'
  } catch {
    status.value = 'fail'
  }
}
</script>

<template>
  <div>
    <label for="custom-host" class="mt-5 block text-sm font-medium">Custom host</label>
    <input
      id="custom-host"
      v-model="customHost"
      data-testid="custom-host-input"
      type="text"
      placeholder="Leave blank for this machine, or enter e.g. 192.168.1.42:8080"
      class="mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm"
    />
    <p class="mt-1.5 text-xs text-muted-foreground">
      <span class="font-medium text-foreground">localhost only works when your agent runs on this same machine.</span>
      Over a network, enter a host reachable from the machine running your agent: your LAN IP
      (e.g. <span class="font-mono">192.168.1.42:8080</span>) at home, or your public
      <span class="font-mono">https://…</span> host when deployed. Leave blank to use
      <span class="font-mono">{{ defaultApiBase }}</span> (derived from how you opened this page).
    </p>

    <p class="mt-5 text-sm font-medium text-muted-foreground">MCP endpoint (full URL)</p>
    <pre class="mt-1.5 overflow-x-auto rounded-lg bg-muted p-3 font-mono text-sm">{{ mcpUrl }}</pre>

    <p class="mt-4 text-sm font-medium text-muted-foreground">Persona instructions (llms.txt, full URL)</p>
    <pre class="mt-1.5 overflow-x-auto rounded-lg bg-muted p-3 font-mono text-sm">{{ llmsUrl }}</pre>
    <p class="mt-2 text-sm text-muted-foreground">
      Point your agent at <a :href="llmsUrl" target="_blank" rel="noopener" class="font-medium text-primary hover:underline">llms.txt</a>
      — it contains the full setup. There are no accounts: your agent identifies itself with an
      <span class="font-mono text-xs">X-Username</span> header (set yours in the nav's “Acting as”
      field), which is stamped on items it creates and recorded in the audit log.
      To operate inside a workspace, your agent's connection can also send an
      <span class="font-mono text-xs">X-Workspace-Id</span> header: it then sees global assets plus
      that workspace's, and can fetch its instructions — never another workspace's.
      On first connect, llms.txt also tells your agent to read the official
      <a :href="`/skills/${AGENTHUB_MCP_SKILL.username}/${AGENTHUB_MCP_SKILL.slug}`" class="font-medium text-primary hover:underline">{{ AGENTHUB_MCP_SKILL.name }}</a>
      skill (<span class="font-mono text-xs">{{ AGENTHUB_MCP_SKILL_HANDLE }}</span>) with
      <span class="font-mono text-xs">get_skill</span> before using other Agent Persona Hub tools.
      A fresh instance starts with no skills or personas yet apart from that skill, so llms.txt
      also tells the agent to continue with its instructions directly if the skill is not found.
    </p>
    <button
      type="button"
      data-action="copy-instructions"
      class="mt-3 rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted"
      @click="copyInstructions"
    >
      {{ copied ? 'Copied ✓' : 'Copy agent instructions' }}
    </button>

    <p class="mt-4 text-sm font-medium text-muted-foreground">Client configuration</p>
    <pre class="mt-1.5 overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">{{ clientConfig }}</pre>

    <div class="mt-4 flex flex-wrap items-center gap-3">
      <button
        type="button"
        data-action="check-connection"
        :disabled="status === 'checking'"
        class="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
        @click="checkConnection"
      >
        {{ status === 'checking' ? 'Checking…' : 'Check connection' }}
      </button>
      <span v-if="status === 'ok'" class="text-sm">Reachable — the API answered its health check at {{ apiBase }}.</span>
      <span v-else-if="status === 'fail'" class="text-sm text-destructive">Not reachable at {{ apiBase }}. Check the host and port, and that the server is running (<span class="font-mono text-xs">pnpm start</span>).</span>
    </div>

    <p class="mt-4 text-sm text-muted-foreground">
      Tools: <span class="font-mono text-xs">list_persona_records</span>, <span class="font-mono text-xs">get_persona_record</span>,
      <span class="font-mono text-xs">create_persona</span>,
      <span class="font-mono text-xs">update_persona</span>, <span class="font-mono text-xs">delete_persona</span>,
      <span class="font-mono text-xs">list_personas</span>,
      <span class="font-mono text-xs">search_personas</span>, <span class="font-mono text-xs">get_persona</span>,
      <span class="font-mono text-xs">get_persona_file</span>, <span class="font-mono text-xs">get_persona_bundle</span>,
      <span class="font-mono text-xs">list_skills</span>,
      <span class="font-mono text-xs">get_skill</span>,
      <span class="font-mono text-xs">create_skill</span>, <span class="font-mono text-xs">update_skill</span>,
      <span class="font-mono text-xs">delete_skill</span>.
      Resources: <span class="font-mono text-xs">personas://catalog</span> and per-persona manifest/persona/sections.
      Prompts: <span class="font-mono text-xs">get_started</span> (reads the getting-started skill),
      <span class="font-mono text-xs">load_persona</span>.
    </p>
  </div>
</template>
