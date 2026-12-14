<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import { api } from '@/api/client.js'
import type { Skill } from '@agenthub/shared'

const route = useRoute()
const skill = ref<Skill | null>(null)
const revisions = ref<Array<{ revision: number; createdAt?: string; username?: string }>>([])
const error = ref('')

// The revision segment of the URL ('latest', a number, or undefined for the
// bare URL which also means latest).
const revisionRefParam = computed(() => {
  const raw = route.params['revisionRef']
  return typeof raw === 'string' && raw !== '' ? raw : undefined
})
const revisionBasePath = computed(
  () => `/skills/${String(route.params['username'] ?? skill.value?.username ?? '')}/${String(route.params['skillSlug'] ?? skill.value?.slug ?? '')}`,
)
function revisionPath(ref: string | number): string {
  return `${revisionBasePath.value}/${ref}`
}
const latestRevision = computed(() => {
  const fromList = revisions.value.length ? Math.max(...revisions.value.map((r) => r.revision)) : undefined
  return fromList ?? skill.value?.revision
})
const isViewingLatest = computed(
  () => skill.value?.revision !== undefined && latestRevision.value !== undefined && skill.value.revision >= latestRevision.value,
)
const revisionNumbers = computed(() =>
  revisions.value.length
    ? [...revisions.value].sort((a, b) => b.revision - a.revision).map((r) => r.revision)
    : skill.value?.revision !== undefined ? [skill.value.revision] : [],
)
function revisionTitle(n: number): string | undefined {
  const rev = revisions.value.find((r) => r.revision === n)
  if (!rev?.createdAt) return undefined
  return `Saved ${rev.createdAt}${rev.username ? ` by ${rev.username}` : ''}`
}

async function loadSkill(): Promise<void> {
  const username = String(route.params['username'])
  const slug = String(route.params['skillSlug'])
  const ref = revisionRefParam.value
  try {
    const loaded = await api.get<Skill>(ref ? `/skills/${username}/${slug}/${ref}` : `/skills/${username}/${slug}`)
    if (!loaded || typeof loaded !== 'object' || !loaded.id || !loaded.name) {
      throw new Error('Malformed skill response.')
    }
    skill.value = loaded
    error.value = ''
    revisions.value = []
    try {
      const list = await api.get<unknown>(`/skills/${skill.value.id}/revisions`)
      if (Array.isArray(list)) revisions.value = list as typeof revisions.value
    } catch {
      // Revision history unavailable: the picker falls back to the viewed revision.
    }
  } catch {
    skill.value = null
    error.value = 'Skill not found.'
  }
}

onMounted(() => {
  void loadSkill()
})

// Same component instance serves every revision URL: reload when the
// username/slug/revision segment changes (e.g. picker navigation).
watch(
  () => [route.params['username'], route.params['skillSlug'], route.params['revisionRef']],
  () => { void loadSkill() },
)
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-12">
    <p v-if="error" class="text-destructive">{{ error }}</p>
    <template v-else-if="skill">
      <h1 class="text-3xl font-bold tracking-tight">{{ skill.name }}</h1>
      <p class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <RouterLink :to="`/${skill.username}`" class="font-medium text-foreground hover:text-primary">@{{ skill.username }}</RouterLink>
        <span v-if="skill.licence" class="font-mono">{{ skill.licence }}</span>
        <span v-if="skill.revision !== undefined" class="font-mono">
          Revision {{ skill.revision }}
          <span v-if="isViewingLatest" class="rounded-lg bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground">latest</span>
        </span>
        <span v-if="skill.category" class="capitalize">{{ skill.category }}</span>
      </p>

      <div v-if="latestRevision !== undefined" data-testid="skill-revisions" class="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
        <span class="text-muted-foreground">Revisions:</span>
        <RouterLink
          :to="revisionPath('latest')"
          data-action="revision-latest"
          :aria-current="isViewingLatest ? 'true' : undefined"
          title="Always the newest revision"
          :class="isViewingLatest ? 'rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground' : 'rounded-full border border-border px-2 py-0.5 text-xs font-medium hover:bg-muted'"
        >latest</RouterLink>
        <RouterLink
          v-for="n in revisionNumbers"
          :key="n"
          :to="revisionPath(n)"
          :data-action="`revision-${n}`"
          :aria-current="skill.revision === n ? 'true' : undefined"
          :title="revisionTitle(n)"
          :class="skill.revision === n ? 'rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground' : 'rounded-full border border-border px-2 py-0.5 text-xs font-medium hover:bg-muted'"
        >{{ n }}</RouterLink>
      </div>

      <div
        v-if="skill.revision !== undefined && latestRevision !== undefined && !isViewingLatest"
        data-testid="revision-notice"
        class="mt-5 rounded-md border border-border bg-muted/50 px-4 py-3 text-sm"
      >
        Viewing revision {{ skill.revision }} — an immutable snapshot, not the latest.
        Latest is revision {{ latestRevision }}:
        <RouterLink :to="revisionPath('latest')" class="font-medium text-primary hover:underline">view latest</RouterLink>
      </div>

      <p class="mt-4 text-muted-foreground">{{ skill.description }}</p>

      <section v-if="skill.instructions" class="mt-10 border-t border-border pt-5">
        <h2 class="text-lg font-semibold">Instructions</h2>
        <pre class="mt-3 whitespace-pre-wrap bg-muted/60 p-4 text-sm">{{ skill.instructions }}</pre>
      </section>

      <section v-if="skill.compatibilityNotes" class="mt-10 border-t border-border pt-5">
        <h2 class="text-lg font-semibold">Compatibility</h2>
        <p class="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{{ skill.compatibilityNotes }}</p>
      </section>
    </template>
  </div>
</template>
