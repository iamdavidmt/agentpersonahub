<script setup lang="ts">
withDefaults(defineProps<{ class?: string }>(), { class: 'h-8 w-8' })
</script>

<template>
  <!-- Agent Persona Hub mark: stacked registry layers on a deep-navy tile.
       Geometric and dependency-free; the same artwork ships as favicon.svg. -->
  <svg :class="class" viewBox="0 0 64 64" role="img" aria-label="Agent Persona Hub">
    <rect width="64" height="64" rx="14" fill="#0E1B30" />
    <path d="M32 8 53 20 32 32 11 20Z" fill="#38BDF8" />
    <path d="M11 26.5 32 38.5 53 26.5v7L32 45.5 11 33.5Z" fill="#FFFFFF" opacity=".95" />
    <path d="M11 39.5 32 51.5 53 39.5v6L32 57.5 11 45.5Z" fill="#2DD4BF" />
  </svg>
</template>
