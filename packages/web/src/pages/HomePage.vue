<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import McpSetupPanel from '@/components/McpSetupPanel.vue'
import { api } from '@/api/client.js'
import { AGENTHUB_MCP_SKILL_HANDLE, type Persona } from '@agenthub/shared'

const SHOWCASE_COUNT = 3

const agents = ref<PersonaRecord[]>([])
const loading = ref(true)
const loadFailed = ref(false)

/** Fisher–Yates sample: up to `count` items in random order (new each load). */
function sampleRandom<T>(items: readonly T[], count: number): T[] {
  const pool = [...items]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const tmp = pool[i]!
    pool[i] = pool[j]!
    pool[j] = tmp
  }
  return pool.slice(0, count)
}

// Random personas from the live registry: personas carrying a persona payload are
// preferred; when none do, any personas are showcased instead.
const showcase = computed<PersonaRecord[]>(() => {
  const withPersona = agents.value.filter((a) => a.persona)
  return sampleRandom(withPersona.length ? withPersona : agents.value, SHOWCASE_COUNT)
})

function personaSummary(agent: PersonaRecord): string {
  return agent.persona?.identity?.summary || agent.persona?.bio || agent.description
}

function expertiseLine(agent: PersonaRecord): string {
  return (agent.persona?.expertise?.primary ?? []).join(', ')
}

onMounted(async () => {
  try {
    const list = await api.get<PersonaRecord[]>('/personas')
    agents.value = Array.isArray(list) ? list : []
  } catch {
    loadFailed.value = true
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
    <div class="grid items-start gap-12 lg:grid-cols-[1.05fr_0.95fr]">
      <div>
        <p class="inline-flex rounded-full border border-border px-3 py-1 text-xs font-medium text-brand-accent">
          Create once. Manage centrally. Distribute everywhere.
        </p>
        <h1 class="mt-5 text-5xl font-bold leading-[1.05] tracking-tight text-foreground sm:text-6xl">
          Your private home for AI personas and skills.
        </h1>
        <p class="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
          Create, organise, version and distribute reusable AI personas and skills
          from one secure, central registry.
        </p>
        <p class="mt-3 max-w-xl text-lg leading-relaxed text-muted-foreground">
          Agent Persona Hub is the central source of truth for your organisation's personas and
          skills — a private, self-hosted registry you control, connected to your harnesses
          through MCP and APIs. Not a marketplace and not a chatbot runtime: create your assets
          once here, then distribute them everywhere without recreating them per harness.
        </p>
        <div class="mt-10 flex flex-wrap gap-4">
          <RouterLink
            to="/personas"
            class="rounded-md bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            Browse personas
          </RouterLink>
          <RouterLink
            :to="{ path: '/', hash: '#connect' }"
            class="rounded-md border border-border px-6 py-3 text-sm font-semibold text-foreground hover:bg-muted transition-colors"
          >
            Get Started
          </RouterLink>
        </div>
      </div>

      <figure>
        <div
          v-if="loading"
          data-testid="persona-showcase-loading"
          class="border border-border bg-background p-6 text-sm text-muted-foreground"
        >
          Loading personas from the registry…
        </div>

        <div v-else-if="loadFailed" data-testid="persona-showcase-error" class="border border-border bg-background p-6">
          <h2 class="font-display text-xl font-semibold tracking-tight">Could not load personas from the registry.</h2>
          <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
            Is the API running? You can still
            <RouterLink to="/personas" class="font-medium text-primary hover:underline">browse personas</RouterLink>
            once it is reachable.
          </p>
        </div>

        <div v-else-if="!showcase.length" data-testid="persona-showcase-empty" class="border border-border bg-background p-6">
          <h2 class="font-display text-xl font-semibold tracking-tight">No personas yet</h2>
          <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
            The registry is empty. Create your first persona here, then distribute it to any
            harness via MCP.
          </p>
          <RouterLink
            to="/personas/new"
            class="mt-4 inline-block rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Create your first persona
          </RouterLink>
        </div>

        <div v-else class="space-y-4">
          <RouterLink
            v-for="agent in showcase"
            :key="agent.id"
            :to="`/${agent.username}/${agent.slug}`"
            data-testid="showcase-persona"
            class="group block border border-border bg-background p-5 transition-colors hover:border-primary/60 sm:p-6"
          >
            <div class="space-y-1 font-mono text-xs text-foreground">
              <p><span class="text-muted-foreground">slug:</span> {{ agent.slug }}</p>
              <p><span class="text-muted-foreground">name:</span> {{ agent.persona?.name ?? agent.name }}</p>
            </div>
            <h2 class="mt-4 font-display text-2xl font-semibold tracking-tight group-hover:text-primary">
              {{ agent.persona?.name ?? agent.name }}
            </h2>
            <p class="mt-2 text-sm leading-relaxed line-clamp-2">{{ personaSummary(agent) }}</p>
            <dl class="mt-4 space-y-2 text-sm">
              <div v-if="agent.persona?.audience?.primary" class="flex gap-3">
                <dt class="w-24 shrink-0 text-muted-foreground">Audience</dt>
                <dd>{{ agent.persona.audience.primary }}</dd>
              </div>
              <div v-if="agent.persona?.role?.title" class="flex gap-3">
                <dt class="w-24 shrink-0 text-muted-foreground">Role</dt>
                <dd>{{ agent.persona.role.title }}</dd>
              </div>
              <div v-if="expertiseLine(agent)" class="flex gap-3">
                <dt class="w-24 shrink-0 text-muted-foreground">Expertise</dt>
                <dd>{{ expertiseLine(agent) }}</dd>
              </div>
            </dl>
            <div class="mt-5 flex items-center justify-between border-t border-border pt-4">
              <span class="flex gap-2">
                <span data-testid="scope-label" class="border border-border px-2 py-1 text-xs font-medium">{{ agent.scope === 'workspace' ? 'Workspace' : 'Global' }}</span>
                <span v-if="agent.revision !== undefined" class="border border-primary px-2 py-1 font-mono text-xs font-medium text-primary">rev {{ agent.revision }}</span>
                <span v-if="agent.licence" class="border border-primary px-2 py-1 font-mono text-xs font-medium text-primary">{{ agent.licence }}</span>
              </span>
              <span class="text-sm text-muted-foreground">
                @{{ agent.username }} · <span class="font-medium text-foreground group-hover:text-primary">View persona →</span>
              </span>
            </div>
          </RouterLink>
        </div>

        <figcaption v-if="showcase.length" class="mt-3 text-sm text-muted-foreground">
          Random personas from the registry — managed centrally here, distributed to any harness via MCP. Click one to view it.
        </figcaption>
      </figure>
    </div>

    <section id="connect" class="mt-20 max-w-3xl scroll-mt-24 border-t border-border pt-10 text-left">
      <h2 class="text-lg font-semibold">Connect your agent (MCP)</h2>
      <p class="mt-2 text-sm text-muted-foreground">
        Agent Persona Hub exposes an MCP server over Streamable HTTP. Point any MCP client at the
        full URL below — and give your agent the <span class="font-mono text-xs">llms.txt</span>
        URL so it can read the setup instructions itself.
      </p>

      <ol class="mt-5 space-y-3 text-sm leading-relaxed text-muted-foreground">
        <li>
          <span class="font-medium text-foreground">1. Set a host your agent can reach.</span>
          Below, leave the host blank when your agent runs on this same machine, or enter this
          machine's LAN address / public host when it runs elsewhere — “localhost” only works
          locally. The panel rebuilds the MCP and llms.txt URLs for that host.
        </li>
        <li>
          <span class="font-medium text-foreground">2. Copy the agent instructions and give them to your agent.</span>
          Use “Copy agent instructions” below (or paste the llms.txt URL into your agent or
          harness chat). Your agent fetches llms.txt itself and follows it — no API keys to
          paste by hand in local dev.
        </li>
        <li>
          <span class="font-medium text-foreground">3. Your agent reads the getting-started skill on first connect.</span>
          llms.txt — and the MCP server's own initialize instructions and
          <span class="font-mono text-xs">get_started</span> prompt — tell your agent to call
          <span class="font-mono text-xs">get_skill</span> for
          <span class="font-mono text-xs">{{ AGENTHUB_MCP_SKILL_HANDLE }}</span> before doing other work.
          A fresh instance has no skills or personas yet apart from that skill (empty lists are
          expected, not an error), and if <span class="font-mono text-xs">get_skill</span> reports
          it not found the agent continues with the llms.txt instructions instead of stopping.
          The agent then follows the official <span class="font-medium text-foreground">Using Agent Persona Hub</span>
          skill to automatically discover relevant skills and personas whenever you ask for a task
          (and check workspace personas/instructions when connected to a workspace), as well as
          create and change personas and skills — identifying itself with a username that is recorded
          in the audit log.
        </li>
        <li>
          <span class="font-medium text-foreground">4. Verify the connection.</span>
          “Check connection” below should report the API reachable at your chosen host. If it
          fails, check the host/port and that the server is running (<span class="font-mono text-xs">pnpm start</span>).
        </li>
      </ol>

      <McpSetupPanel />

      <p class="mt-6 text-sm leading-relaxed text-muted-foreground">
        <span class="font-medium text-foreground">Identity:</span> there are no accounts. Set your
        username in the “Acting as” field above (or the <span class="font-mono text-xs">X-Username</span>
        header in your MCP client config) — items you create are stamped with it and every change
        is recorded in the <RouterLink to="/audit" class="font-medium text-primary hover:underline">audit log</RouterLink>.
        <RouterLink to="/integrate" class="font-medium text-primary hover:underline">
          Read the full integration guide
        </RouterLink>
        for harness configs, capabilities and more.
      </p>
    </section>
  </div>
</template>
