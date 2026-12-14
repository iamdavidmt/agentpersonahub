<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
import AppNav from '@/components/AppNav.vue'
import BrandMark from '@/components/BrandMark.vue'
</script>

<template>
  <div class="flex min-h-screen flex-col bg-background">
    <AppNav />
    <main class="flex-1">
      <RouterView />
    </main>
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
        <nav class="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Footer">
          <RouterLink to="/integrate" class="hover:text-foreground">Integrate via MCP</RouterLink>
          <RouterLink to="/audit" class="hover:text-foreground">Audit log</RouterLink>
          <span class="font-mono">agentpersonahub.com</span>
        </nav>
      </div>
    </footer>
  </div>
</template>
