# Changelog

All notable changes to Agent Persona Hub are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Full Agent Skills-compatible skill packages: arbitrary nested safe relative paths, text (`utf8`) and binary (`base64`) files with `mimeType`/`size`/`hash` metadata, `SKILL.md` frontmatter validation and unknown field preservation, DynamoDB-safe chunked blob storage (`SKILL_BLOB`), REST per-file endpoints (`/skills/:id/files/*`) + ZIP import/portable ZIP export + GitHub snapshot import (`POST /skills/import/github`), hierarchical web skill package explorer/editor, and MCP progressive disclosure (`get_skill` `compact` mode, `list_skill_files`, `get_skill_file`, `skills://` resources).
- Running version display: the web UI footer shows the current version
  (from `GET /version`) with a “How to update” link to deployment-specific
  Docker update instructions (`docker pull` + recreate for the
  single-container image, rebuild from source for compose/host).
- Repository scaffolding: issue/PR templates, Dependabot config,
  devcontainer, `AGENTS.md`, code of conduct, Docker images published
  to GHCR on release tags.

### Changed

- Upgraded the project to Node 26 (`.nvmrc`, Docker base images,
  `@types/node`).
- Docker publishing: stop building and pushing the split
  `api`/`web`/`caddy` images — only the single-container image is
  published now. The split Dockerfiles remain for local from-source
  compose builds.
- Docker tags & releases: every push to `main` now computes the next
  SemVer release tag from Conventional Commits (`BREAKING CHANGE`/`!:`
  major, `feat:` minor, otherwise patch), pushes the single-container
  image tagged with that release tag (`:vX.Y.Z`, `:X.Y.Z`, `:X.Y`),
  `:sha-<commit>`, and `:latest`, and cuts the GitHub release once the
  image push succeeds (manual `v*` tag triggers removed).

[Unreleased]: https://github.com/iamdavidmt/agentpersonahub/compare/main...HEAD
