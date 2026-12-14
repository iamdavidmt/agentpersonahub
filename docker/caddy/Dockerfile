# Agent Persona Hub reverse proxy (Caddy) — serves web + API under the
# single published port (:8080).
# Build context is the repo root; see docker-compose.yml.
FROM caddy:2-alpine
COPY docker/caddy/Caddyfile /etc/caddy/Caddyfile
EXPOSE 8080
