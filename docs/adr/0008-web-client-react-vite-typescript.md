# ADR 0008: Build the web client as a React single-page app, with Vite and TypeScript

| | |
|---|---|
| Status | Accepted |
| Date | 2026-11-30 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [Technology choices, section 5](../technology_choices.md#5-front-end-web-react) |
| Evidence | [Front-end spike report](<../../poc/frontend-web/AREA Front-End Spike Report React vs Vue vs Svelte.md>), [`poc/frontend-web/`](../../poc/frontend-web/) |
| Related | [ADR 0001](0001-backend-nestjs-typescript.md) (one language with the server), [ADR 0009](0009-web-app-foundation.md), [ADR 0010](0010-web-api-client-from-openapi.md) |

## Context

The web client is where users do everything: sign in, connect services, and build workflows. Its hardest screen is the **workflow builder**: a canvas of trigger, reaction and condition nodes, with an inspector whose forms come from the catalogue. It talks only to the AREA API; it needs no server rendering or SEO (everything is behind sign-in).

Three POCs built the same feature (a dropdown that updates the page) in React, Vue and Svelte, each with Vite.

## Decision drivers

1. A maintained node-based editor library for the workflow builder.
2. Ease for the team: documentation, examples, how much new syntax.
3. Ecosystem for forms, routing, accessible components and API calls.
4. TypeScript, shared with the server ([ADR 0001](0001-backend-nestjs-typescript.md)).
5. A static bundle served by any web server, built in Docker.

## Considered options

1. **React**
2. Vue
3. Svelte

All three with Vite and TypeScript. A server-rendering framework (Next.js, Nuxt, SvelteKit) was not considered: nothing public to render, and a second server would sit between the clients and the API.

## Decision

**The web client is a React 19 single-page app, in TypeScript, built with Vite and served as static files by an unprivileged nginx container.** The workflow builder uses React Flow (`@xyflow/react`). The libraries around React are in [ADR 0009](0009-web-app-foundation.md); how it calls the API is in [ADR 0010](0010-web-api-client-from-openapi.md).

### Why

- **React Flow** (driver 1) is the reference library for node editors, widely used and maintained by a company. Vue Flow is a port maintained mostly by one person; Svelte Flow is younger.
- **Easiest for the team** (driver 2): components are functions returning JSX, with no template directives. React has the most documentation and answers (about 45% usage in the Stack Overflow 2025 survey, against about 18% for Vue).
- **Largest ecosystem** (driver 3) for what AREA needs: routing, accessible components, i18n, typed API clients.
- **Svelte had the most setup friction** in its POC (UI kit and Tailwind), and much of its content predates Svelte 5.

## Consequences

### Positive

- One language across the server and the web client; the whole team can read both.
- The builder was built on a proven canvas (nodes, edges, selection, zoom) instead of from scratch.
- The production image is static files behind nginx: no Node.js process at runtime.

### Negative

- React is a library, not a framework: router, component kit, styling and data fetching had to be chosen ([ADR 0009](0009-web-app-foundation.md)).
- Two-way form binding takes more code than Vue's `v-model` or Svelte's `bind:value`.
- `VITE_*` variables are inlined at build time: the API's address is baked into the image, so changing it means rebuilding.

### Neutral

- The spike counted "mobile reuse through React Native" in React's favour. The mobile client is native Kotlin ([ADR 0011](0011-mobile-client-kotlin-compose.md)), so that argument no longer applies; the decision stands on the other drivers.

## Confirmation

- The workflow builder runs on React Flow (`/workflows/new`, `/workflows/$id`, PR [#118](https://github.com/b45ti3n/Area/pull/118)).
- CI lints, type-checks, builds and tests `web-frontend/` on every pull request.

## Pros and cons of the options

### React (chosen)

- Good: React Flow; largest ecosystem and documentation; plain JavaScript with JSX.
- Bad: Many choices to make; more code for form bindings.

### Vue

- Good: Pleasant to write; `v-model`; good official docs.
- Bad: Vue Flow depends mainly on one maintainer; a smaller ecosystem; template syntax to learn.

### Svelte

- Good: The least code.
- Bad: Most setup friction; smallest ecosystem; content split between Svelte 4 and 5.

## Revisit when

Write a new ADR that supersedes this one if the web client needs server rendering (public pages, SEO), or if React Flow stops being maintained.
