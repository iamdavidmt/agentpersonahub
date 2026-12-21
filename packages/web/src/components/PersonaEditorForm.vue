<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import {
  PERSONA_SECTION_DEFS,
  normalizePersona,
  renderPersonaMarkdown,
  resolvePersonaFromRecord,
  type Persona,
  type PersonaRecord,
  type RequiredSkillRef,
  type Skill,
} from '@agenthub/shared'
import { api } from '@/api/client.js'
import { agentSkills, formatRequiredSkillLine, parseRequiredSkillLine, type AgentEditorPayload } from '@/lib/persona.js'

const props = withDefaults(defineProps<{
  title: string
  initialAgent?: PersonaRecord | null
  submitLabel?: string
  onSubmit: (payload: AgentEditorPayload) => Promise<void>
  onSaveSection?: ((sectionId: string, payload: AgentEditorPayload) => Promise<void>) | undefined
}>(), {
  initialAgent: null,
  submitLabel: 'Save persona',
  onSaveSection: undefined,
})

const emit = defineEmits<{ (e: 'cancel'): void }>()

function emptyPersonaForm(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {}
  for (const def of PERSONA_SECTION_DEFS) {
    if (def.id === 'examples') continue
    out[def.id] = {}
    for (const field of def.fields) out[def.id]![field.key] = ''
  }
  return out
}

function initialState(agent: PersonaRecord | null | undefined) {
  const p = agent ? resolvePersonaFromRecord(agent) : undefined
  const form = {
    name: agent?.name ?? '',
    description: agent?.description ?? '',
    personaName: p?.name ?? '',
    systemInstructions: agent?.systemInstructions ?? '',
    tags: agent ? agent.tags.join(', ') : '',
    avatarUrl: agent?.avatarUrl ?? '',
  }
  const personaForm = emptyPersonaForm()
  let examples = ''
  if (p) {
    for (const def of PERSONA_SECTION_DEFS) {
      if (def.id === 'examples') continue
      const section = (p as unknown as Record<string, unknown>)[def.id] as
        | Record<string, string | string[]> | undefined
      for (const field of def.fields) {
        const value = section?.[field.key]
        if (typeof value === 'string') personaForm[def.id]![field.key] = value
        else if (Array.isArray(value)) personaForm[def.id]![field.key] = value.join('\n')
      }
    }
    const legacy: Record<string, string | undefined> = {
      'identity.summary': p.identity?.summary ?? p.bio,
      'personalityProfile.summary': p.personalityProfile?.summary ?? p.personality,
      'communication.summary': p.communication?.summary ?? p.communicationStyle,
      'behaviour.guidelines': p.behaviour?.guidelines ?? p.behaviouralGuidelines,
    }
    for (const [path, value] of Object.entries(legacy)) {
      if (!value) continue
      const [sectionId, key] = path.split('.') as [string, string]
      if (!personaForm[sectionId]![key]) personaForm[sectionId]![key] = value
    }
    if (p.expertise?.secondary === undefined && p.interests?.length && !personaForm['expertise']!['secondary']) {
      personaForm['expertise']!['secondary'] = p.interests.join('\n')
    }
    if (p.purpose?.objectives === undefined && p.objectives?.length && !personaForm['purpose']!['objectives']) {
      personaForm['purpose']!['objectives'] = p.objectives.join('\n')
    }
    examples = p.examples?.length ? JSON.stringify(p.examples, null, 2) : ''
  }
  return {
    form, personaForm, examples,
    skills: agent ? agentSkills(agent) : [],
  }
}

const initial = initialState(props.initialAgent)
const form = ref(initial.form)
const personaForm = ref(initial.personaForm)
const examplesText = ref(initial.examples)
const skillsRefs = ref<RequiredSkillRef[]>(initial.skills)
const skillInput = ref('')
const allSkills = ref<Skill[]>([])

onMounted(async () => {
  try {
    const skills = await api.get<Skill[]>('/skills')
    allSkills.value = Array.isArray(skills) ? skills : []
  } catch {
    // Autocomplete is best-effort; manual username/slug entry still works.
    allSkills.value = []
  }
})

const skillSuggestions = computed(() => {
  const q = skillInput.value.trim().toLowerCase()
  if (!q) return []
  const added = new Set(skillsRefs.value.map((r) => `${r.username ?? ''}/${r.slug}`))
  return allSkills.value
    .filter((s) => !added.has(`${s.username}/${s.slug}`))
    .filter((s) => [s.name, s.slug, s.username].join(' ').toLowerCase().includes(q))
    .slice(0, 8)
})

function addSkill(ref: RequiredSkillRef): void {
  const key = `${ref.username ?? ''}/${ref.slug}`
  if (skillsRefs.value.some((r) => `${r.username ?? ''}/${r.slug}` === key)) return
  skillsRefs.value = [...skillsRefs.value, ref]
  skillInput.value = ''
}

function addSkillFromInput(): void {
  const parsed = parseRequiredSkillLine(skillInput.value)
  if (!parsed) return
  const valid = /^[a-z0-9][a-z0-9-]*$/
  if (!valid.test(parsed.slug) || (parsed.username !== undefined && !valid.test(parsed.username))) return
  addSkill(parsed)
}

function removeSkill(index: number): void {
  skillsRefs.value = skillsRefs.value.filter((_, i) => i !== index)
}

const busy = ref(false)
const savingSection = ref<string | null>(null)
const savedSection = ref<string | null>(null)
const localError = ref('')
const showPreview = ref(false)

function buildPersona(): Persona {
  const persona: Record<string, unknown> = {
    name: form.value.personaName.trim() || form.value.name.trim() || 'Untitled',
  }
  for (const def of PERSONA_SECTION_DEFS) {
    if (def.id === 'examples') continue
    const section: Record<string, unknown> = {}
    for (const field of def.fields) {
      const raw = personaForm.value[def.id]?.[field.key] ?? ''
      if (field.kind === 'list') {
        const items = raw.split('\n').map((t) => t.trim()).filter(Boolean)
        if (items.length) section[field.key] = items
      } else if (raw.trim()) {
        section[field.key] = raw.trim()
      }
    }
    if (Object.keys(section).length) persona[def.id] = section
  }
  if (examplesText.value.trim()) {
    try {
      const parsed = JSON.parse(examplesText.value) as unknown
      if (Array.isArray(parsed)) persona['examples'] = parsed
    } catch {
      // Preview simply omits unparseable examples.
    }
  }
  return normalizePersona(persona as Persona, form.value.name.trim() || undefined) ?? (persona as Persona)
}

function payload(): AgentEditorPayload {
  return {
    name: form.value.name,
    description: form.value.description,
    persona: buildPersona(),
    skills: skillsRefs.value.length > 0 ? [...skillsRefs.value] : undefined,
    avatarUrl: form.value.avatarUrl.trim() || undefined,
    systemInstructions: form.value.systemInstructions.trim() || undefined,
    tags: form.value.tags.split(',').map((t) => t.trim()).filter(Boolean),
  }
}

const previewMarkdown = computed(() =>
  renderPersonaMarkdown({
    name: form.value.name.trim() || 'Untitled persona',
    description: form.value.description.trim() || undefined,
    persona: buildPersona(),
  }),
)

async function submit(): Promise<void> {
  busy.value = true
  localError.value = ''
  try {
    await props.onSubmit(payload())
  } catch {
    localError.value = props.initialAgent ? 'Could not save this persona.' : 'Could not create the persona.'
  } finally {
    busy.value = false
  }
}

async function saveSection(sectionId: string): Promise<void> {
  if (!props.onSaveSection) return
  savingSection.value = sectionId
  localError.value = ''
  try {
    await props.onSaveSection(sectionId, payload())
    savedSection.value = sectionId
    setTimeout(() => { if (savedSection.value === sectionId) savedSection.value = null }, 2000)
  } catch {
    localError.value = 'Could not save this section.'
  } finally {
    savingSection.value = null
  }
}

</script>

<template>
  <form class="space-y-3 rounded-lg border border-border bg-background p-5" @submit.prevent="submit">
    <div class="flex items-center justify-between">
      <h2 class="font-semibold">{{ title }}</h2>
      <button
        v-if="initialAgent"
        type="button"
        class="text-sm text-muted-foreground hover:text-foreground"
        @click="emit('cancel')"
      >
        Cancel edit
      </button>
    </div>
    <p v-if="localError" class="text-sm text-destructive">{{ localError }}</p>

    <fieldset id="edit-essentials" class="scroll-mt-6 space-y-3">
      <legend class="text-sm font-medium">Essentials <span class="text-muted-foreground">(required)</span></legend>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="block text-xs font-medium text-muted-foreground">
          Name
          <input v-model="form.name" required placeholder="Name" aria-label="Persona name" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal text-foreground" />
        </label>
        <label class="block text-xs font-medium text-muted-foreground">
          Persona display name (optional)
          <input v-model="form.personaName" placeholder="Defaults to the agent name" aria-label="Persona display name" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal text-foreground" />
        </label>
        <label class="block text-xs font-medium text-muted-foreground sm:col-span-2">
          Short description
          <input v-model="form.description" required placeholder="Short description" aria-label="Short description" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal text-foreground" />
        </label>
        <label class="block text-xs font-medium text-muted-foreground">
          Avatar URL (optional)
          <input v-model="form.avatarUrl" placeholder="Avatar URL (optional)" aria-label="Avatar URL" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal text-foreground" />
        </label>
        <label class="block text-xs font-medium text-muted-foreground">
          Tags
          <input v-model="form.tags" placeholder="Tags, comma separated" aria-label="Tags" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal text-foreground" />
        </label>
        <label class="block text-xs font-medium text-muted-foreground sm:col-span-2">
          Runtime instructions (optional — persona-level, not part of the portable persona)
          <textarea v-model="form.systemInstructions" placeholder="Runtime instructions (optional — persona-level, not part of the portable persona)" aria-label="Runtime instructions" rows="2" class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal text-foreground" />
        </label>
      </div>
    </fieldset>

    <p class="text-sm text-muted-foreground">
      Everything below is optional. Open only the sections you need — empty sections are left out of the persona.
    </p>

    <details id="edit-section-skills" class="scroll-mt-6 rounded-md border border-border p-3">
      <summary class="cursor-pointer text-sm font-medium">Skills <span class="font-normal text-muted-foreground">— optional</span></summary>
      <p class="mt-1 text-xs text-muted-foreground">
        Skills this persona uses, from the Agent Persona Hub registry. Search by name or
        creator/slug, or type <span class="font-mono">username/slug</span> yourself.
        Skills are installed separately from the persona — they are listed on the
        profile with install instructions.
      </p>

      <div v-if="skillsRefs.length" class="mt-3 flex flex-wrap gap-1.5">
        <span
          v-for="(ref, index) in skillsRefs"
          :key="`${ref.username ?? ''}/${ref.slug}`"
          data-skill-chip
          class="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/50 py-1 pl-2.5 pr-1 text-xs"
        >
          <span class="font-medium">{{ ref.name ?? ref.slug }}</span>
          <span class="font-mono text-muted-foreground">{{ formatRequiredSkillLine(ref) }}</span>
          <button
            type="button"
            data-action="remove-skill"
            :aria-label="`Remove skill ${ref.slug}`"
            title="Remove skill"
            class="rounded-full px-1.5 py-0.5 font-medium hover:bg-muted"
            @click="removeSkill(index)"
          >
            ×
          </button>
        </span>
      </div>
      <p v-else class="mt-3 text-xs text-muted-foreground">No skills added yet.</p>

      <div class="relative mt-3 flex gap-2">
        <input
          v-model="skillInput"
          data-skill-input
          type="text"
          placeholder="Search skills or type username/slug…"
          aria-label="Add a skill"
          autocomplete="off"
          class="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
          @keydown.enter.prevent="addSkillFromInput"
        />
        <button
          type="button"
          data-action="add-skill"
          class="shrink-0 rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
          @click="addSkillFromInput"
        >
          Add
        </button>
        <ul
          v-if="skillInput && skillSuggestions.length"
          class="absolute left-0 right-0 top-full z-10 mt-1 max-h-56 overflow-auto rounded-md border border-border bg-background shadow-lg"
          aria-label="Skill suggestions"
        >
          <li v-for="suggestion in skillSuggestions" :key="`${suggestion.username}/${suggestion.slug}`">
            <button
              type="button"
              data-skill-suggestion
              class="block w-full px-2.5 py-1.5 text-left text-sm hover:bg-muted"
              @click="addSkill({ username: suggestion.username, slug: suggestion.slug, name: suggestion.name })"
            >
              <span class="font-medium">{{ suggestion.name }}</span>
              <span class="ml-2 font-mono text-xs text-muted-foreground">{{ suggestion.username }}/{{ suggestion.slug }}</span>
            </button>
          </li>
        </ul>
      </div>

      <div v-if="onSaveSection" class="mt-3 flex items-center gap-2">
        <button
          type="button"
          data-save-section="skills"
          :disabled="savingSection === 'skills'"
          class="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
          @click="saveSection('skills')"
        >
          {{ savingSection === 'skills' ? 'Saving…' : savedSection === 'skills' ? 'Saved ✓' : 'Save section' }}
        </button>
      </div>
    </details>

    <details
      v-for="def in PERSONA_SECTION_DEFS.filter((d) => d.id !== 'examples')"
      :key="def.id"
      :id="`edit-section-${def.id}`"
      class="scroll-mt-6 rounded-md border border-border p-3"
    >
      <summary class="cursor-pointer text-sm font-medium">
        {{ def.title }} <span class="font-normal text-muted-foreground">— optional</span>
      </summary>
      <p v-if="def.help" class="mt-1 text-xs text-muted-foreground">{{ def.help }}</p>
      <div class="mt-3 space-y-3">
        <label v-for="field in def.fields" :key="field.key" class="block text-xs font-medium text-muted-foreground">
          {{ field.label }}{{ field.kind === 'list' ? ' (one per line)' : '' }}
          <textarea
            v-if="field.kind === 'list' || field.multiline"
            v-model="personaForm[def.id]![field.key]"
            :data-persona-field="`${def.id}.${field.key}`"
            :placeholder="field.placeholder"
            :rows="field.kind === 'list' ? 3 : 2"
            class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal text-foreground"
          />
          <input
            v-else
            v-model="personaForm[def.id]![field.key]"
            :data-persona-field="`${def.id}.${field.key}`"
            :placeholder="field.placeholder"
            class="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal text-foreground"
          />
        </label>
      </div>
      <div v-if="onSaveSection" class="mt-3 flex items-center gap-2">
        <button
          type="button"
          :data-save-section="def.id"
          :disabled="savingSection === def.id"
          class="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
          @click="saveSection(def.id)"
        >
          {{ savingSection === def.id ? 'Saving…' : savedSection === def.id ? 'Saved ✓' : 'Save section' }}
        </button>
        <span v-if="savedSection === def.id" class="text-xs text-muted-foreground">Section saved — other sections keep their current values.</span>
      </div>
    </details>

    <details id="edit-section-examples" class="scroll-mt-6 rounded-md border border-border p-3">
      <summary class="cursor-pointer text-sm font-medium">Examples <span class="font-normal text-muted-foreground">— optional</span></summary>
      <p class="mt-1 text-xs text-muted-foreground">Representative interactions as JSON: an array of objects with title, scenario, desiredResponse and undesirableResponse. Leave empty to skip.</p>
      <textarea
        v-model="examplesText"
        data-persona-field="examples"
        aria-label="Examples (JSON)"
        placeholder='[{"title":"…","scenario":"…","desiredResponse":"…","undesirableResponse":"…"}]'
        rows="4"
        class="mt-3 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
      />
      <div v-if="onSaveSection" class="mt-3 flex items-center gap-2">
        <button
          type="button"
          data-save-section="examples"
          :disabled="savingSection === 'examples'"
          class="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
          @click="saveSection('examples')"
        >
          {{ savingSection === 'examples' ? 'Saving…' : savedSection === 'examples' ? 'Saved ✓' : 'Save section' }}
        </button>
      </div>
    </details>

    <div class="flex flex-wrap gap-2">
      <button type="submit" :disabled="busy" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
        {{ busy ? 'Saving…' : submitLabel }}
      </button>
      <button
        type="button"
        data-action="preview-persona"
        class="rounded-md border border-border px-4 py-2 text-sm hover:bg-muted"
        @click="showPreview = !showPreview"
      >
        {{ showPreview ? 'Hide preview' : 'Preview persona.md' }}
      </button>
    </div>
    <pre v-if="showPreview" class="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/50 p-3 text-xs">{{ previewMarkdown }}</pre>
  </form>
</template>
