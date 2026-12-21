<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '@/api/client.js'
import type { AuditLogEntry } from '@agenthub/shared'

const entries = ref<AuditLogEntry[]>([])
const loading = ref(true)
const error = ref('')
const usernameFilter = ref('')

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const qs = usernameFilter.value.trim()
      ? `?username=${encodeURIComponent(usernameFilter.value.trim())}&limit=200`
      : '?limit=200'
    entries.value = await api.get<AuditLogEntry[]>(`/audit${qs}`)
  } catch {
    error.value = 'Could not reach the API. Is `pnpm dev` running?'
  } finally {
    loading.value = false
  }
}

function actionLabel(entry: AuditLogEntry): string {
  const [entity, verb] = entry.action.split('.')
  const past: Record<string, string> = { create: 'created', update: 'updated', delete: 'deleted' }
  const labelEntity = entity === 'agent' ? 'persona' : entity
  return `${past[verb ?? ''] ?? verb} ${labelEntity}`
}

function itemPath(entry: AuditLogEntry): string | undefined {
  if (!entry.entityUsername || !entry.entitySlug) return undefined
  if (entry.entityType === 'skill') return `/skills/${entry.entityUsername}/${entry.entitySlug}`
  if (entry.entityType === 'agent' || entry.entityType === 'persona') return `/${entry.entityUsername}/${entry.entitySlug}`
  return undefined
}

onMounted(load)
</script>

<template>
  <div class="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-10">
    <h1 class="text-3xl font-bold tracking-tight">Audit log</h1>
    <p class="mt-1 text-sm text-muted-foreground">
      Who did what, newest first. Every persona/skill creation, update and deletion is
      recorded under the username the caller declared (the “Acting as” name in the nav,
      or the MCP connection’s X-Username header).
    </p>

    <form class="mt-6 flex gap-2" @submit.prevent="load">
      <input
        v-model="usernameFilter"
        data-testid="audit-username-filter"
        type="search"
        placeholder="Filter by username…"
        aria-label="Filter audit log by username"
        class="w-full max-w-xs rounded-md border border-input bg-background px-3 py-2 text-sm"
      />
      <button type="submit" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
        Filter
      </button>
    </form>

    <p v-if="loading" class="mt-8 text-muted-foreground">Loading audit log…</p>
    <div v-else-if="error" role="alert" class="mt-8 flex flex-wrap items-center gap-3 text-sm">
      <span class="text-destructive">{{ error }}</span>
      <button type="button" class="font-medium text-primary hover:underline" @click="load">Retry</button>
    </div>
    <div v-else-if="entries.length === 0" class="mt-8 rounded-lg border border-dashed border-border px-4 py-10 text-center">
      <p class="font-medium">No audit entries yet</p>
      <p class="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
        {{ usernameFilter ? 'No entries match that username.' : 'Create, update or delete a persona or skill and it will appear here.' }}
      </p>
    </div>
    <div v-else class="mt-6 border-t border-border">
      <div
        v-for="entry in entries"
        :key="entry.id"
        data-audit-row
        class="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border py-3 text-sm"
      >
        <span class="font-medium">@{{ entry.username }}</span>
        <span>{{ actionLabel(entry) }}</span>
        <RouterLink
          v-if="itemPath(entry)"
          :to="itemPath(entry)!"
          class="font-medium text-primary hover:underline"
        >
          {{ entry.entitySlug }}
        </RouterLink>
        <span v-else class="font-mono text-xs text-muted-foreground">{{ entry.entitySlug ?? entry.entityId }}</span>
        <span class="ml-auto text-xs text-muted-foreground">
          {{ new Date(entry.createdAt).toLocaleString() }}
        </span>
      </div>
    </div>
  </div>
</template>
