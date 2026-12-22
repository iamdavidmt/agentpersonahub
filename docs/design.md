# Design system — "the printed registry"

> Brand update: the product is now **Agent Persona Hub** — a
> self-hosted AI asset registry. The tokens below were updated from the
> original ultramarine "Stamp" to deep navy + electric blue (light) with a
> matching dark theme via `prefers-color-scheme`; the registry-ledger layout
> and type system are unchanged. The logo is a geometric stacked-layers mark
> (`packages/web/src/components/BrandMark.vue`, also `public/favicon.svg`).

Redesign driven by the `frontend-design` skill (Anthropic's skills repo).
Subject first: Agent Persona Hub is a **self-hosted registry for portable
agent personas** — its vernacular is versions, slugs, licences, manifests and
`persona.md` files. The audience is developers connecting a harness to an
agent. The primary job of every page is: create → inspect → manage →
distribute via MCP.

## Tokens

| Name | Value | Role |
|---|---|---|
| Paper | `#FFFFFF` | page ground |
| Ink | `#171A1F` | text, headings |
| Stamp | `#13253D` (deep navy) primary, `#0EA5C9`-ish electric blue (`--ring`/`--brand-accent`) | primary actions in navy; electric blue for focus rings, the wordmark accent and small highlights — used sparingly |
| Rule | `#DFE3E8` | hairline dividers between records/sections (structural, not decoration) |
| Grey | `#5C6672` | secondary text |
| Wash | `#F3F5F7` | code/source blocks, the one highlighted audience block |

Radius: `0.25rem` everywhere. A printed registry is squarer than a
consumer app; hierarchy comes from fill/weight/rules, not from varying radii.

## Type

- **Display — Space Grotesk** (500/600/700): wordmark, page/persona/skill
  names, headings. A technical grotesque; it belongs on an engineering
  drawing or a spec sheet, which is what a persona is.
- **Body — system sans stack**: long persona prose stays neutral and fast.
- **Mono — JetBrains Mono, only for real data**: slugs, versions, URLs,
  `persona.md`/manifest source. Never for decorative labels.

Labels are sentence case. No tracked-out all-caps eyebrows, no
middle-dot-joined meta strings, no emoji chrome — meta is separated by
space and weight instead.

## Layout

- Left-aligned throughout; the centred hero is gone (it said nothing
  about what this product is).
- **Home:** the one memorable element is a *specimen sheet* — a real
  `persona.md` excerpt presented as a printed document with a stamped
  version/licence block. The product's actual artifact is the hero visual.
- **Catalogues (Personas/Skills):** records are **ruled ledger
  rows**, not identical rounded cards: name in display type, description,
  meta at the right, hairline between entries. Reading a registry should
  feel like reading an index. The old Personas/Explore routes redirect to
  Personas/home.
- **Persona profile:** sections are ruled document sections in the
  existing two-column flow (sticky nav retained); the audience primary
  block is the single washed highlight.
- Forms/editors keep a bounded sheet — they are working surfaces, and a
  boundary there is structural.

## Principles

1. Spend boldness once (the specimen sheet); keep everything else quiet.
2. Rules and whitespace encode structure; no decoration that doesn't.
3. Motion only answers an action (menus, saves). No scroll-reveal choreography.
4. Visible keyboard focus (Stamp outline), `prefers-reduced-motion` honoured.
5. Copy is plain and specific: name things as users understand them
   ("Forks 3", not emoji counts; URLs labelled by what they're for).

## Rejected defaults (per the skill's calibration list)

Near-black + acid accent (dark terminal cliché — also bad for long persona
reading); warm cream + serif + terracotta (reads as another product's
accent); broadsheet hairline maximalism; the SaaS card kit (identical
rounded cards + soft shadows); all-caps tracked labels and `A · B · C`
meta strings. The first instinct for this brief was the dark terminal —
rejected because personas are documents to be read, and the light
"printed document" direction is both more distinctive and more honest to
the subject matter.
