<script setup lang="ts">
import { computed } from 'vue'
import type { Persona } from '@agenthub/shared'
import {
  presentPersonaSections,
  sectionEntries,
  entryByKey,
  type PersonaEntry,
} from '@/lib/persona.js'

const props = defineProps<{ persona: Persona }>()

const chipClass =
  'inline-flex max-w-full items-center rounded-2xl bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground break-words'

const rendered = computed(() =>
  presentPersonaSections(props.persona).map((def) => ({
    def,
    entries: sectionEntries(props.persona, def),
  })),
)

function scalar(entries: PersonaEntry[], key: string): string | undefined {
  return entryByKey(entries, key)?.scalar
}
function list(entries: PersonaEntry[], key: string): string[] | undefined {
  return entryByKey(entries, key)?.list
}
</script>

<template>
  <div v-if="rendered.length || persona.examples?.length" class="columns-1 gap-4 lg:columns-2">
    <section
      v-for="{ def, entries } in rendered"
      :key="def.id"
      :id="`persona-${def.id}`"
      class="mb-8 break-inside-avoid scroll-mt-24 border-t border-border pt-5"
    >
      <h3 class="text-sm font-semibold tracking-tight">{{ def.title }}</h3>

      <!-- Audience gets its own prominent treatment -->
      <div v-if="def.id === 'audience'" class="mt-3 space-y-3 text-sm">
        <div v-if="scalar(entries, 'primary')" class="rounded-md border border-primary/40 bg-muted/50 p-3">
          <p class="text-sm font-medium text-muted-foreground">Primary audience</p>
          <p class="mt-1 text-base font-medium">{{ scalar(entries, 'primary') }}</p>
        </div>
        <div v-if="list(entries, 'secondary')">
          <p class="text-sm font-medium text-muted-foreground">Secondary audiences</p>
          <div class="mt-1.5 flex flex-wrap gap-1.5">
            <span v-for="item in list(entries, 'secondary')" :key="item" :class="chipClass">{{ item }}</span>
          </div>
        </div>
        <dl class="space-y-2">
          <div v-if="scalar(entries, 'relationship')">
            <dt class="text-xs font-medium text-muted-foreground">Relationship</dt>
            <dd>{{ scalar(entries, 'relationship') }}</dd>
          </div>
          <div v-if="scalar(entries, 'knowledgeLevel')">
            <dt class="text-xs font-medium text-muted-foreground">Knowledge assumptions</dt>
            <dd class="whitespace-pre-wrap">{{ scalar(entries, 'knowledgeLevel') }}</dd>
          </div>
          <div v-if="scalar(entries, 'adaptation')">
            <dt class="text-xs font-medium text-muted-foreground">How it adapts</dt>
            <dd class="whitespace-pre-wrap">{{ scalar(entries, 'adaptation') }}</dd>
          </div>
        </dl>
        <div v-if="list(entries, 'needs')">
          <p class="text-sm font-medium text-muted-foreground">Needs &amp; expectations</p>
          <ul class="mt-1.5 list-disc space-y-0.5 pl-5">
            <li v-for="item in list(entries, 'needs')" :key="item">{{ item }}</li>
          </ul>
        </div>
      </div>

      <!-- Personality: traits as chips -->
      <div v-else-if="def.id === 'personalityProfile'" class="mt-3 space-y-3 text-sm">
        <p v-if="scalar(entries, 'summary')" class="whitespace-pre-wrap">{{ scalar(entries, 'summary') }}</p>
        <div v-if="list(entries, 'traits')">
          <div class="flex flex-wrap gap-1.5">
            <span v-for="item in list(entries, 'traits')" :key="item" :class="chipClass">{{ item }}</span>
          </div>
        </div>
        <dl class="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5">
          <template v-if="scalar(entries, 'temperament')">
            <dt class="text-muted-foreground">Temperament</dt><dd>{{ scalar(entries, 'temperament') }}</dd>
          </template>
          <template v-if="scalar(entries, 'disposition')">
            <dt class="text-muted-foreground">Disposition</dt><dd>{{ scalar(entries, 'disposition') }}</dd>
          </template>
        </dl>
        <div v-if="list(entries, 'strengths')">
          <p class="text-sm font-medium text-muted-foreground">Strengths</p>
          <div class="mt-1.5 flex flex-wrap gap-1.5">
            <span v-for="item in list(entries, 'strengths')" :key="item" :class="chipClass">{{ item }}</span>
          </div>
        </div>
      </div>

      <!-- Expertise: grouped tags -->
      <div v-else-if="def.id === 'expertise'" class="mt-3 space-y-3 text-sm">
        <div v-for="entry in entries" :key="entry.key">
          <p class="text-sm font-medium text-muted-foreground">{{ entry.label }}</p>
          <div class="mt-1.5 flex flex-wrap gap-1.5">
            <span v-for="item in entry.list ?? [entry.scalar]" :key="item" :class="chipClass">{{ item }}</span>
          </div>
        </div>
      </div>

      <!-- Values: concise principle statements -->
      <div v-else-if="def.id === 'values'" class="mt-3 space-y-3 text-sm">
        <div v-if="list(entries, 'coreValues')">
          <div class="flex flex-wrap gap-1.5">
            <span v-for="item in list(entries, 'coreValues')" :key="item" :class="chipClass">{{ item }}</span>
          </div>
        </div>
        <div v-for="key in ['principles', 'standards', 'ethicalConsiderations']" :key="key">
          <div v-if="list(entries, key)">
            <p class="text-sm font-medium text-muted-foreground">
              {{ entries.find((e) => e.key === key)?.label }}
            </p>
            <ul class="mt-1.5 space-y-1.5">
              <li v-for="item in list(entries, key)" :key="item" class="border-l-2 border-border pl-2.5">{{ item }}</li>
            </ul>
          </div>
        </div>
        <p v-if="scalar(entries, 'conflictingPriorities')" class="whitespace-pre-wrap">
          <span class="font-medium">When priorities conflict:</span> {{ scalar(entries, 'conflictingPriorities') }}
        </p>
      </div>

      <!-- Everything else: compact label/value rows, lists as compact bullets -->
      <dl v-else class="mt-3 space-y-2.5 text-sm">
        <template v-for="entry in entries" :key="entry.key">
          <div>
            <dt class="text-xs font-medium text-muted-foreground">{{ entry.label }}</dt>
            <dd v-if="entry.list" class="mt-1">
              <ul class="list-disc space-y-0.5 pl-5">
                <li v-for="item in entry.list" :key="item">{{ item }}</li>
              </ul>
            </dd>
            <dd v-else class="whitespace-pre-wrap">{{ entry.scalar }}</dd>
          </div>
        </template>
      </dl>
    </section>

    <section
      v-if="persona.examples?.length"
      id="persona-examples"
      class="mb-8 break-inside-avoid scroll-mt-24 border-t border-border pt-5"
    >
      <h3 class="text-sm font-semibold tracking-tight">Examples</h3>
      <div class="mt-3 space-y-2">
        <details
          v-for="(ex, i) in persona.examples"
          :key="i"
          class="rounded-md border border-border px-3 py-2"
        >
          <summary class="cursor-pointer text-sm font-medium">
            {{ ex.title || `Example ${i + 1}` }}
            <span v-if="ex.scenario" class="font-normal text-muted-foreground">— {{ ex.scenario.split('\n')[0] }}</span>
          </summary>
          <div class="mt-2 space-y-2 text-sm">
            <p v-if="ex.scenario" class="whitespace-pre-wrap"><span class="font-medium text-muted-foreground">Scenario:</span> {{ ex.scenario }}</p>
            <p v-if="ex.desiredResponse" class="whitespace-pre-wrap border-l-2 border-primary/50 pl-2.5"><span class="font-medium text-muted-foreground">Desired response:</span> {{ ex.desiredResponse }}</p>
            <p v-if="ex.undesirableResponse" class="whitespace-pre-wrap border-l-2 border-border pl-2.5 text-muted-foreground"><span class="font-medium">Undesirable:</span> {{ ex.undesirableResponse }}</p>
          </div>
        </details>
      </div>
    </section>
  </div>
</template>
