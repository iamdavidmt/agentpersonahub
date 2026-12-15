<script setup lang="ts">
import { RouterLink } from 'vue-router'
import type { Skill } from '@agenthub/shared'

defineProps<{ skill: Skill; workspaceName?: string }>()
</script>

<template>
  <RouterLink
    v-if="skill.username"
    :to="`/skills/${skill.username}/${skill.slug}`"
    class="group block border-b border-border py-5 first:pt-1"
  >
    <div class="flex items-baseline justify-between gap-4">
      <h3 class="text-xl font-semibold tracking-tight group-hover:text-primary">{{ skill.name }}</h3>
      <span v-if="skill.revision !== undefined" class="shrink-0 font-mono text-xs text-muted-foreground">
        rev {{ skill.revision }}
      </span>
    </div>
    <p class="mt-1 max-w-prose text-sm text-muted-foreground line-clamp-2">{{ skill.description }}</p>
    <div class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span data-testid="scope-label" class="rounded-full border border-border px-1.5 py-0.5 font-medium text-foreground">{{ skill.scope === 'workspace' ? (workspaceName ?? 'Workspace') : 'Global' }}</span>
      <span class="font-medium text-foreground">@{{ skill.username }}</span>
      <span v-if="skill.licence" class="font-mono">{{ skill.licence }}</span>
      <span v-for="tag in skill.tags" :key="tag">#{{ tag }}</span>
    </div>
  </RouterLink>
</template>
