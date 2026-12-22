<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import type { PersonaRecord } from '@agenthub/shared'
import {
  agentSkills,
  buildCopyInstructionsText,
  COPY_INSTRUCTION_OPTIONS,
  type CopyInstructionsKind,
} from '@/lib/persona.js'

const props = defineProps<{ agent: PersonaRecord; workspaceName?: string }>()
const copied = ref(false)
const open = ref(false)

async function copyKind(kind: CopyInstructionsKind): Promise<void> {
  open.value = false
  try {
    await navigator.clipboard.writeText(buildCopyInstructionsText(props.agent, kind))
    copied.value = true
    setTimeout(() => { copied.value = false }, 2000)
  } catch {
    // Clipboard unavailable — nothing else to do; the profile offers the same text via export.
  }
}

function onFocusOut(event: FocusEvent): void {
  const current = event.currentTarget as HTMLElement
  if (!current.contains(event.relatedTarget as Node | null)) open.value = false
}
</script>

<template>
  <div v-if="agent.username" class="group border-b border-border py-5 first:pt-1">
    <RouterLink :to="`/${agent.username}/${agent.slug}`" class="block">
      <div class="flex items-baseline justify-between gap-4">
        <h3 class="text-xl font-semibold tracking-tight group-hover:text-primary">{{ agent.name }}</h3>
        <span v-if="agent.revision !== undefined" class="shrink-0 font-mono text-xs text-muted-foreground">
          rev {{ agent.revision }}
        </span>
      </div>
      <p class="mt-1 max-w-prose text-sm text-muted-foreground line-clamp-2">{{ agent.description }}</p>
      <div class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span data-testid="scope-label" class="rounded-full border border-border px-1.5 py-0.5 font-medium text-foreground">{{ agent.scope === 'workspace' ? (workspaceName ?? 'Workspace') : 'Global' }}</span>
        <span class="font-medium text-foreground">@{{ agent.username }}</span>
        <span v-if="agent.licence" class="font-mono">{{ agent.licence }}</span>
        <span v-for="tag in agent.tags" :key="tag">#{{ tag }}</span>
        <span v-if="agentSkills(agent).length">{{ agentSkills(agent).length }} skill{{ agentSkills(agent).length === 1 ? '' : 's' }}</span>
      </div>
    </RouterLink>
    <div class="relative mt-3 inline-block" @focusout="onFocusOut">
      <button
        type="button"
        data-copy-instructions
        aria-haspopup="menu"
        :aria-expanded="open"
        :title="`Copy instructions for telling an agent or harness to use ${agent.name}`"
        class="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted"
        @click.stop.prevent="open = !open"
      >
        {{ copied ? 'Copied ✓' : 'Copy instructions ▾' }}
      </button>
      <div
        v-if="open"
        role="menu"
        class="absolute left-0 top-full z-20 mt-1 w-64 rounded-md border border-border bg-background p-1 shadow-lg"
      >
        <button
          v-for="option in COPY_INSTRUCTION_OPTIONS"
          :key="option.kind"
          type="button"
          role="menuitem"
          :data-copy-kind="option.kind"
          class="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-muted"
          @click.stop.prevent="copyKind(option.kind)"
        >
          <span class="block text-sm font-medium">{{ option.label }}</span>
          <span class="block text-xs text-muted-foreground">{{ option.hint }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
