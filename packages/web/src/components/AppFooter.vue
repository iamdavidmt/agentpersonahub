<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import BrandMark from '@/components/BrandMark.vue'
import { api } from '@/api/client.js'
import { useModalDialog } from '@/lib/dialog.js'
import type { DeploymentMode, VersionInfo } from '@agenthub/shared'

// Running version + deployment mode (issue #37), shown in the footer with a
// link to mode-correct update instructions. Informational only: any fetch
// failure simply omits both.
const versionInfo = ref<VersionInfo | null>(null)
const showUpdate = ref(false)
const dialogRef = ref<HTMLDialogElement | null>(null)
useModalDialog(dialogRef, showUpdate)

onMounted(async () => {
  try {
    versionInfo.value = await api.get<VersionInfo>('/version')
  } catch {
    versionInfo.value = null
  }
})

const displayVersion = computed(() => {
  const version = versionInfo.value?.version
  if (!version) return ''
  return version.startsWith('sha-') ? version : `v${version}`
})

const deployment = computed<DeploymentMode>(() => versionInfo.value?.deployment ?? 'host')

const SINGLE_CONTAINER_COMMANDS = [
  'docker pull ghcr.io/iamdavidmt/agentpersonahub:latest',
  'docker stop agent-persona-hub && docker rm agent-persona-hub',
  'docker run -d --name agent-persona-hub -p 8080:8080 \\',
  '  -v persona-data:/data ghcr.io/iamdavidmt/agentpersonahub:latest',
].join('\n')

const COMPOSE_PULL_COMMANDS = ['docker compose pull', 'docker compose up -d'].join('\n')
const COMPOSE_SOURCE_COMMANDS = ['git pull', 'docker compose up -d --build'].join('\n')
const HOST_COMMANDS = ['git pull', 'pnpm install', 'pnpm dev'].join('\n')

async function copyCommands(commands: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(commands)
  } catch {
    // Clipboard unavailable — the commands remain visible/selectable above.
  }
}
</script>

<template>
  <footer class="border-t border-border">
    <div class="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-5 sm:px-6 lg:px-8">
      <span class="flex items-center gap-2.5">
        <BrandMark class="h-6 w-6 shrink-0" />
        <span class="font-display text-sm font-bold tracking-tight">
          Agent <span class="text-brand-accent">Persona</span> Hub
        </span>
      </span>
      <p class="text-xs text-muted-foreground">
        Create once. Manage centrally. Distribute everywhere.
      </p>
      <span v-if="versionInfo" class="flex items-center gap-2 text-xs text-muted-foreground">
        <span data-testid="app-version" class="font-mono">{{ displayVersion }}</span>
        <button
          type="button"
          data-testid="update-instructions-link"
          class="font-medium hover:text-foreground hover:underline"
          @click="showUpdate = true"
        >
          How to update
        </button>
      </span>
      <nav class="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Footer">
        <RouterLink to="/integrate" class="hover:text-foreground">Integrate via MCP</RouterLink>
        <RouterLink to="/audit" class="hover:text-foreground">Audit log</RouterLink>
        <span class="font-mono">agentpersonahub.com</span>
      </nav>
    </div>

    <dialog
      v-if="showUpdate"
      ref="dialogRef"
      aria-label="How to update Agent Persona Hub"
      class="m-auto max-h-[calc(100dvh-2rem)] w-[min(42rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-background p-5 shadow-xl backdrop:bg-black/50"
      @cancel="showUpdate = false"
      @click.self="showUpdate = false"
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="font-semibold">Update Agent Persona Hub</h2>
          <p class="mt-1 text-sm text-muted-foreground">
            You're running <span class="font-mono">{{ displayVersion }}</span>. Updates happen on the
            Docker host — the app can't update itself from inside the container.
          </p>
        </div>
        <button type="button" data-action="close-update-instructions" class="shrink-0 text-sm text-muted-foreground hover:text-foreground" @click="showUpdate = false">
          Close
        </button>
      </div>

      <template v-if="deployment === 'single'">
        <p class="mt-4 text-sm text-muted-foreground">
          Pull the new image, then stop and recreate the container with it. Simply restarting the
          container does not apply the new image. Reuse the container name, ports, and volume from
          your original <code>docker run</code> — your data in the volume is untouched.
        </p>
        <pre class="mt-2 overflow-x-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-xs">{{ SINGLE_CONTAINER_COMMANDS }}</pre>
        <button type="button" data-testid="copy-update-single" class="mt-2 text-sm font-medium text-primary hover:underline" @click="copyCommands(SINGLE_CONTAINER_COMMANDS)">
          Copy commands
        </button>
        <p class="mt-3 text-sm text-muted-foreground">
          To pin a specific release instead of <code>latest</code>, substitute its version tag
          (e.g. <code>0.1.0</code>) for <code>latest</code> in both places.
        </p>
      </template>

      <template v-else-if="deployment === 'compose'">
        <p class="mt-4 text-sm text-muted-foreground">
          With the pulled images, update and recreate the services. Your data volume is untouched.
        </p>
        <pre class="mt-2 overflow-x-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-xs">{{ COMPOSE_PULL_COMMANDS }}</pre>
        <button type="button" data-testid="copy-update-compose-pull" class="mt-2 text-sm font-medium text-primary hover:underline" @click="copyCommands(COMPOSE_PULL_COMMANDS)">
          Copy commands
        </button>
        <p class="mt-3 text-sm text-muted-foreground">
          If you built the stack from this repo instead, pull the new source and rebuild:
        </p>
        <pre class="mt-2 overflow-x-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-xs">{{ COMPOSE_SOURCE_COMMANDS }}</pre>
        <button type="button" data-testid="copy-update-compose-source" class="mt-2 text-sm font-medium text-primary hover:underline" @click="copyCommands(COMPOSE_SOURCE_COMMANDS)">
          Copy commands
        </button>
      </template>

      <template v-else>
        <p class="mt-4 text-sm text-muted-foreground">
          You're running from source on the host. Pull the latest code and restart the dev servers:
        </p>
        <pre class="mt-2 overflow-x-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-xs">{{ HOST_COMMANDS }}</pre>
        <button type="button" data-testid="copy-update-host" class="mt-2 text-sm font-medium text-primary hover:underline" @click="copyCommands(HOST_COMMANDS)">
          Copy commands
        </button>
      </template>

      <p class="mt-4 text-sm">
        <a
          data-testid="update-docs-link"
          href="https://github.com/iamdavidmt/agentpersonahub#updating"
          target="_blank"
          rel="noopener noreferrer"
          class="font-medium text-primary hover:underline"
        >
          Full update instructions on GitHub
        </a>
      </p>
    </dialog>
  </footer>
</template>
