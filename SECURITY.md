# Security

## Read this first: there is no authentication

Agent Persona Hub has **no user accounts, passwords, or permissions**.
Callers self-declare a username (`X-Username` header over REST/HTTP MCP,
`AGENTPERSONAHUB_USERNAME` over stdio MCP — the legacy `AGENTHUB_USERNAME`
name is still accepted as a fallback; default `anonymous`). That username
is attribution only — it is stamped on created items and written to the
audit log — and it is **not verified**: anyone who can reach the API can
read, change, or delete any persona or skill, under any username.

This is deliberate for a local, single-user/self-hosted tool. It also
means:

- **Do not expose an instance to an untrusted network as-is.** Run it on
  a trusted LAN or behind your own authenticated reverse proxy/VPN.
- Web UI "Acting as" names and MCP usernames are labels, not identities.
- Persona/skill contents are readable by anyone with API access. Don't
  store secrets in them (bundles never include credentials by design —
  see `docs/persona-spec.md`).
- **Workspaces are context boundaries, not access control.** The active
  workspace (`X-Workspace-Id` header / `AGENTPERSONAHUB_WORKSPACE_ID`) is
  validated server-side and enforced over REST and MCP alike: a caller
  operating globally or in workspace A cannot read workspace B's scoped
  personas, skills, instructions or knowledge, even by guessing ids. But
  like the username, the workspace header is self-declared — anyone who
  can reach the API can declare any workspace. Treat workspace isolation
  as organisational separation for agents/UI, not as a security boundary
  against a hostile caller. See `docs/workspaces.md`.

## Reporting a vulnerability

Please report security issues privately via GitHub's
[private vulnerability reporting](https://github.com/iamdavidmt/agentpersonahub/security/advisories/new)
instead of opening a public issue. Include the affected version/commit,
reproduction steps, and impact.

We aim to acknowledge reports within a few days. Fixes land as commits
on `main` with a regression test where applicable.
