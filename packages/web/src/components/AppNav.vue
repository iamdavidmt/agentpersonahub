<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import BrandMark from '@/components/BrandMark.vue'
import { currentUsername, setUsername } from '@/api/client.js'

const usernameInput = ref(currentUsername())

function commitUsername(): void {
  setUsername(usernameInput.value)
  usernameInput.value = currentUsername()
  // Identity scopes "My Personas"/"My Skills",
  // so reload to refetch with the new X-Username header.
  window.location.reload()
}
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
            <RouterLink to="/my-personas" class="hover:text-foreground transition-colors">My Personas</RouterLink>
            <RouterLink to="/my-skills" class="hover:text-foreground transition-colors">My Skills</RouterLink>
            <RouterLink to="/integrate" class="hover:text-foreground transition-colors">Integrate</RouterLink>
            <RouterLink to="/audit" class="hover:text-foreground transition-colors">Audit log</RouterLink>
          </nav>
        </div>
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
  </header>
</template>
