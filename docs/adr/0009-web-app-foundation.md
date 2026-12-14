# ADR 0009: Base the web client on TanStack Router, React Aria Components, Tailwind CSS and i18next

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-09 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [`web-frontend/README.md`](../../web-frontend/README.md#app-structure) |
| Evidence | PR [#99](https://github.com/b45ti3n/Area/pull/99) (app shell), [#103](https://github.com/b45ti3n/Area/pull/103) (themes), [#118](https://github.com/b45ti3n/Area/pull/118) (builder) |
| Supersedes in part | The library list of [Technology choices, section 5](../technology_choices.md#5-front-end-web-react) (React Router, TanStack Query, React Hook Form) |
| Related | [ADR 0008](0008-web-client-react-vite-typescript.md) |

## Context

React ([ADR 0008](0008-web-client-react-vite-typescript.md)) leaves routing, components, styling and translation to us. The planning document named React Router, TanStack Query and React Hook Form. When the app shell was built, the needs were clearer:

- Most pages need a session; the router must redirect to sign-in before rendering them.
- The project must pass an **accessibility audit (WCAG AA)**: keyboard, focus, screen readers, on every control including dialogs, menus, switches and comboboxes.
- The interface is in **English and French**, and the API returns error **codes** for the client to translate ([api.md](../api.md#errors)).
- The product has its own look ("Hooked", light and dark sea themes), shared with the mobile app.
- The workflow inspector's forms are **generated from the catalogue's JSON Schema**, not written by hand.

## Decision drivers

1. Accessibility built into every component, not added later.
2. Typed routes and params, with protected routes in one place.
3. Our own visual identity and themes, without fighting a library's design.
4. Translation of every string, including error codes.
5. Few libraries, each with one job.

## Considered options

1. **TanStack Router + React Aria Components + Tailwind CSS + i18next**
2. React Router + a styled component library (MUI or similar) + react-intl
3. React Router + Radix primitives with copied components (shadcn/ui) + Tailwind

## Decision

| Concern | Choice | Where |
|---|---|---|
| Routing | TanStack Router, file-based; pages needing a session under `src/routes/_authenticated/` | `src/routes/`, `routeTree.gen.ts` generated and committed |
| Components | React Aria Components, wrapped in our own kit | `src/components/ui/` |
| Styling | Tailwind CSS v4, design tokens and themes as CSS variables | `src/index.css` |
| Translation | i18next + react-i18next, English and French, language from the browser or the user's choice | `src/i18n/` |
| Workflow canvas | React Flow (`@xyflow/react`) | `src/workflows/` |

Not adopted from the plan: **TanStack Query** (API calls go through the typed client of [ADR 0010](0010-web-api-client-from-openapi.md) and small hooks), **React Hook Form** (params forms are generated from the catalogue's JSON Schema).

### Why

- **React Aria Components** (driver 1) give unstyled components with Adobe's accessibility behaviour (focus management, keyboard, ARIA) already tested across screen readers. We style them ourselves, so the audit starts from accessible parts.
- **TanStack Router** (driver 2) types every path and param at compile time, and a layout route (`_authenticated`) guards every page that needs a session.
- **Tailwind** (driver 3) styles React Aria's states (`data-focus-visible`, `data-selected`…) directly, and the themes are CSS variables switched at the root. A styled kit like MUI would bring its own look to override.
- **i18next** (driver 4) handles both the interface strings and the translation of API error codes.
- **shadcn/ui** was close, but its Radix primitives are less complete for the widgets we need (comboboxes with autocompletion, for Discord params) and copying component sources adds code we must maintain anyway.

## Consequences

### Positive

- A route that doesn't exist, or a missing param, is a type error.
- One component kit (`src/components/ui/`) for the whole app, accessible by construction.
- The same color tokens are reused by the Android app's theme.

### Negative

- React Aria Components are unstyled: every component needs our own styles before use.
- TanStack Router is less known than React Router; its generated route tree must be committed.
- Without TanStack Query, caching and refetching are written by hand where needed.
- More libraries to keep up to date (router, Aria, Tailwind, i18next) than one all-in-one kit.

### Neutral

- [Technology choices, section 5](../technology_choices.md#5-front-end-web-react) still lists React Router, TanStack Query and React Hook Form: it should link to this ADR.

## Confirmation

- The accessibility audit (WCAG AA, listed in the [README](../../README.md#documentation)) passes on the main screens.
- Every page under `_authenticated` redirects to sign-in without a session (tests in `src/routes/`).

## Pros and cons of the options

### TanStack Router + React Aria + Tailwind + i18next (chosen)

- Good: Accessibility first; typed routes; our own design; EN/FR.
- Bad: Unstyled components to style; less familiar router.

### React Router + MUI + react-intl

- Good: Most familiar; a complete styled kit.
- Bad: Material look to override for the brand; heavier; routes not typed.

### React Router + shadcn/ui (Radix) + Tailwind

- Good: Popular; Tailwind-based; good-looking defaults.
- Limit: Copied sources to maintain; fewer complex widgets than React Aria; routes not typed.

## Revisit when

Write a new ADR that supersedes this one if the accessibility audit shows React Aria cannot meet a criterion, or if server-state caching grows enough to justify TanStack Query.
