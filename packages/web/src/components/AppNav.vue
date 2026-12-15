<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import BrandMark from '@/components/BrandMark.vue'
import { currentUsername, currentWorkspaceId, setUsername, setWorkspaceId } from '@/api/client.js'
import { fetchWorkspaces } from '@/lib/workspace.js'
import type { Workspace } from '@agenthub/shared'

const usernameInput = ref(currentUsername())
const workspaces = ref<Workspace[]>([])
const workspaceInput = ref(currentWorkspaceId())

function commitUsername(): void {
  setUsername(usernameInput.value)
  usernameInput.value = currentUsername()
  // Identity scopes "My Personas"/"My Skills",
  // so reload to refetch with the new X-Username header.
  window.location.reload()
}

function commitWorkspace(): void {
  setWorkspaceId(workspaceInput.value)
  // The active workspace scopes every listing/read, so reload to refetch
  // in the new context (same pattern as the username field).
  window.location.reload()
}

onMounted(async () => {
  workspaces.value = await fetchWorkspaces()
})
</script>

<template>
  <header class="border-b border-border bg-background">
    <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
      <div class="flex h-16 items-center justify-between gap-4">
        <div class="flex items-center gap-8">
          <RouterLink to="/" class="flex items-center gap-2.5">
            <BrandMark class="h-8 w-8 shrink-0" />
            <span class="font-display text-lg font-bold tracking-tight whitespace-nowrap">
              Agent <span class="text-brand-accent">Persona</span> Hub
            </span>
          </RouterLink>
          <nav class="hidden md:flex items-center gap-6 text-sm text-muted-foreground">
            <RouterLink to="/explore" class="hover:text-foreground transition-colors">Explore</RouterLink>
            <RouterLink to="/personas" class="hover:text-foreground transition-colors">Personas</RouterLink>
            <RouterLink to="/skills" class="hover:text-foreground transition-colors">Skills</RouterLink>
            <RouterLink to="/workspaces" class="hover:text-foreground transition-colors">Workspaces</RouterLink>
            <RouterLink to="/my-personas" class="hover:text-foreground transition-colors">My Personas</RouterLink>
            <RouterLink to="/my-skills" class="hover:text-foreground transition-colors">My Skills</RouterLink>
            <RouterLink to="/integrate" class="hover:text-foreground transition-colors">Integrate</RouterLink>
            <RouterLink to="/audit" class="hover:text-foreground transition-colors">Audit log</RouterLink>
          </nav>
        </div>
        <div class="flex shrink-0 items-center gap-2">
        <label class="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
          <span class="hidden sm:inline">Workspace</span>
          <select
            v-model="workspaceInput"
            data-testid="workspace-selector"
            aria-label="Active workspace"
            title="Active workspace: global assets plus this workspace's assets and context. Assets from other workspaces are not shown."
            class="w-36 rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground"
            @change="commitWorkspace"
          >
            <option value="">Global library</option>
            <option v-for="ws in workspaces" :key="ws.id" :value="ws.id">{{ ws.name }}</option>
          </select>
          <RouterLink to="/workspaces" class="hidden text-sm text-muted-foreground hover:text-foreground lg:inline">Manage</RouterLink>
        </label>
        <label class="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
          <span class="hidden sm:inline">Acting as</span>
          <input
            v-model="usernameInput"
            data-testid="nav-username"
            type="text"
            maxlength="64"
            aria-label="Your username (recorded in the audit log)"
            title="No accounts — this self-declared username is stamped on items you create and recorded in the audit log"
            class="w-32 rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground"
            @change="commitUsername"
          />
        </label>
        </div>
      </div>
    </div>
  </header>
</template>
