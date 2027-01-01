<script setup lang="ts">
import { RouterLink } from 'vue-router'
import McpSetupPanel from '@/components/McpSetupPanel.vue'
import { AGENTHUB_MCP_SKILL_HANDLE } from '@agenthub/shared'
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-12">
    <h1 class="text-3xl font-bold tracking-tight">Integrate via MCP</h1>
    <p class="mt-2 max-w-2xl leading-relaxed text-muted-foreground">
      Connect any MCP-compatible harness — OpenCode, Claude Code, Cursor or another
      client — to discover and retrieve personas from Agent Persona Hub. Retrieving a persona
      does not install or activate anything in your harness; your harness stays in
      control of its own instructions, tools and permissions.
    </p>

    <section class="mt-10 border-t border-border pt-8">
      <h2 class="text-xl font-semibold">Connect</h2>
      <McpSetupPanel />
    </section>

    <section class="mt-12 border-t border-border pt-8">
      <h2 class="text-xl font-semibold">Identity</h2>
      <div class="mt-3 max-w-2xl space-y-3 text-sm leading-relaxed text-muted-foreground">
        <p>
          There are no accounts or authentication. Callers identify themselves with a
          self-declared username: the <span class="font-mono text-xs">X-Username</span> header on
          MCP/REST requests (or the “Acting as” field in the web UI nav). Items you create are
          stamped with that username, and every change is recorded in the
          <RouterLink to="/audit" class="font-medium text-primary hover:underline">audit log</RouterLink>
          under it.
        </p>
        <p>
          Workspaces follow the same pattern: a connection (or the web UI's workspace
          selector) declares an active workspace with the
          <span class="font-mono text-xs">X-Workspace-Id</span> header. The server validates it and
          confines that caller's discovery, reads and delivered context to global assets
          plus that workspace's — workspace personas and skills are never served
          to a global or other-workspace caller. The <span class="font-mono text-xs">get_workspace_context</span>
          (MCP) / <span class="font-mono text-xs">GET /workspaces/:id/context</span> (REST) returns the
          active workspace's instructions, and
          <span class="font-mono text-xs">clone_persona</span> / <span class="font-mono text-xs">clone_skill</span>
          copy a global asset into a workspace as an independently editable copy.
        </p>
      </div>
    </section>

    <section class="mt-12 border-t border-border pt-8">
      <h2 class="text-xl font-semibold">What your agent can do</h2>
      <dl class="mt-4 space-y-6 text-sm leading-relaxed">
        <div>
          <dt class="font-medium">Start here: install the getting-started skill</dt>
          <dd class="mt-1 text-muted-foreground">
            On first MCP connect, the server's initialize instructions, the
            <span class="font-mono text-xs">get_started</span> prompt and llms.txt all tell your
            agent to call <span class="font-mono text-xs">get_skill</span> for
            <span class="font-mono text-xs">{{ AGENTHUB_MCP_SKILL_HANDLE }}</span> — the official
            <span class="font-medium text-foreground">Using Agent Persona Hub</span> skill. It teaches the
            agent identity, discovery, saving and persona handling, so it can use the rest of
            Agent Persona Hub correctly. If the skill is not found, or the lists are empty — a
            fresh instance starts with no personas or skills yet apart from that skill — the
            instructions tell the agent to continue with llms.txt directly rather than stopping.
          </dd>
        </div>
        <div>
          <dt class="font-medium">Discover skills automatically (MCP tools &amp; MCP Skills extension)</dt>
          <dd class="mt-1 text-muted-foreground">
            Agents automatically check <span class="font-mono text-xs">list_skills</span> and
            <span class="font-mono text-xs">search_personas</span> when a task could benefit from
            a specialised skill or persona (and check <span class="font-mono text-xs">get_workspace_context</span>
            when connected to a workspace) — without requiring you to mention Agent Persona Hub.
            Compatible hosts can also use the official MCP Skills extension
            (<span class="font-mono text-xs">io.modelcontextprotocol/skills</span>):
            <span class="font-mono text-xs">skills/list</span>,
            <span class="font-mono text-xs">skills/get</span>, and
            <span class="font-mono text-xs">resources/read</span> on
            <span class="font-mono text-xs">skill://&lt;username&gt;/&lt;slug&gt;/SKILL.md</span> URIs.
          </dd>
        </div>
        <div>
          <dt class="font-medium">Discover personas</dt>
          <dd class="mt-1 text-muted-foreground">
            Read the <span class="font-mono text-xs">personas://catalog</span> resource, or call
            <span class="font-mono text-xs">list_personas</span> /
            <span class="font-mono text-xs">search_personas</span> (name, description, role,
            tags, expertise; filters for category, tag, author).
          </dd>
        </div>
        <div>
          <dt class="font-medium">Retrieve a persona</dt>
          <dd class="mt-1 text-muted-foreground">
            Resources: <span class="font-mono text-xs">personas://&lt;slug&gt;/manifest</span>,
            <span class="font-mono text-xs">/persona</span>, <span class="font-mono text-xs">/identity</span>,
            <span class="font-mono text-xs">/personality</span>, <span class="font-mono text-xs">/audience</span>,
            <span class="font-mono text-xs">/instructions</span>. Tools:
            <span class="font-mono text-xs">get_persona</span>,
            <span class="font-mono text-xs">get_persona_file</span> (one bundle file),
            <span class="font-mono text-xs">get_persona_bundle</span> (universal, OpenCode or OpenClaw format).
          </dd>
        </div>
        <div>
          <dt class="font-medium">Use a persona safely</dt>
          <dd class="mt-1 text-muted-foreground">
            The <span class="font-mono text-xs">load_persona</span> prompt walks a client through
            retrieving and applying a persona while preserving the host harness's own system
            instructions and safety constraints. To run or edit a persona, call
            <span class="font-mono text-xs">get_persona_record</span> and read it directly — records are
            shared, and changes are audit-logged under your username.
          </dd>
        </div>
        <div>
          <dt class="font-medium">Manage personas and skills</dt>
          <dd class="mt-1 text-muted-foreground">
            <span class="font-mono text-xs">create_persona</span>, <span class="font-mono text-xs">update_persona</span>,
            <span class="font-mono text-xs">delete_persona</span> (and the skill equivalents) manage
            items; every content-changing save bumps a revision, and every mutation is recorded
            in the audit log under your username. Distribution itself is read-only.
          </dd>
        </div>
      </dl>
    </section>
  </div>
</template>
