# ADR 0010: Generate the web client's API types from the server's OpenAPI description

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-07 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [`web-frontend/README.md`, API client](../../web-frontend/README.md#api-client) |
| Evidence | `web-frontend/src/api/client.ts`, `server/openapi.json`, `server/apps/api/src/openapi.spec.ts`; PR [#92](https://github.com/b45ti3n/Area/pull/92), [#117](https://github.com/b45ti3n/Area/pull/117), [#125](https://github.com/b45ti3n/Area/pull/125) |
| Related | [ADR 0001](0001-backend-nestjs-typescript.md) (shared types), [ADR 0004](0004-zod-schemas-for-validation-and-openapi.md) (where the description comes from) |

## Context

ADR 0001 chose TypeScript for the server partly so that "the API types are written once" for the server and the React client. It did not say how. There are two clients, and the Android one is in Kotlin ([ADR 0011](0011-mobile-client-kotlin-compose.md)): whatever carries the contract must work for both.

The server generates an OpenAPI description from its Zod schemas, commits it as `server/openapi.json` and fails CI when it is stale ([ADR 0004](0004-zod-schemas-for-validation-and-openapi.md)). The web client lives in its own package (`web-frontend/`), with its own lockfile and Docker build.

## Decision drivers

1. A change to the API shows up as a type error in the web client.
2. One contract for both clients, readable by Kotlin as well.
3. The web client stays an independent package: its build does not need the server's code.
4. A thin runtime: typed `fetch`, nothing more.

## Considered options

1. **Types generated from OpenAPI with openapi-typescript, called through openapi-fetch**
2. A shared TypeScript package with the server's Zod schemas, imported by the web client
3. A full generated client (openapi-generator, orval)
4. Hand-written types and `fetch` wrappers

## Decision

**The OpenAPI description is the contract. The web client's types are generated from it.**

- `pnpm api:generate` runs openapi-typescript on the server's description (`/api/docs-json`, or a file) and writes `src/api/schema.d.ts`, committed and never edited by hand.
- `src/api/client.ts` creates an openapi-fetch client typed by those paths: a path, parameter or body the server doesn't declare is a compile error. It sends `credentials: 'include'` for the refresh cookie ([ADR 0005](0005-auth-jwt-and-rotating-refresh-tokens.md)).
- Routes described in [api.md](../api.md) but not yet in the OpenAPI description are typed by hand in `src/api/pendingPaths.ts`, and removed from it as the server covers them.
- The Kotlin client can generate its models from the same `openapi.json`.

### Why

- **Works for both clients** (driver 2): OpenAPI is language-neutral; a shared TypeScript package would serve only the web client.
- **The description cannot drift** from the server (driver 1): it is generated from the code and checked in CI, so types generated from it are as accurate as the server.
- **Independent packages** (driver 3): the web client needs only a JSON file, not the server's source, its dependencies or its Zod version.
- **openapi-fetch is a thin wrapper** (driver 4) over `fetch`, a few kilobytes, with no generated runtime code. openapi-generator and orval generate a whole client to maintain and review.

## Consequences

### Positive

- Renaming a field on the server, then regenerating, breaks the web build where the field is used.
- The contract is reviewable in pull requests (`openapi.json` and `schema.d.ts` diffs).

### Negative

- Regenerating is a manual step: a server change merged without `pnpm api:generate` leaves the web client on the old types until someone runs it.
- The types are only as precise as the description: a route described loosely gives loose types. `pendingPaths.ts` is hand-written and can drift until the routes are covered.
- openapi-typescript needs the TypeScript compiler API that TypeScript 7 no longer ships: `.pnpmfile.cjs` gives it its own TypeScript 5.
- Runtime responses are not validated in the browser: the types are trusted.

### Neutral

- This replaces the idea of sharing source types between server and web client implied by [ADR 0001](0001-backend-nestjs-typescript.md); the benefit it promised (one definition, errors on both sides) is kept through the generated file.

## Confirmation

- `src/api/client.ts` compiles against the generated `schema.d.ts`; CI type-checks the web client.
- `pendingPaths.ts` is empty once the server's description covers every route of `api.md`.

## Pros and cons of the options

### openapi-typescript + openapi-fetch (chosen)

- Good: Language-neutral contract; tiny runtime; independent packages.
- Bad: Manual regeneration; no runtime validation.

### Shared Zod package

- Good: Exact same schemas; runtime validation possible in the browser.
- Bad: Web-only; couples the two packages' builds and Zod versions; the Kotlin client still needs OpenAPI.

### Full generated client

- Good: Ready-made functions per route; works for Kotlin too.
- Bad: Large generated code to review; harder to customize (auth refresh, errors).

### Hand-written types

- Good: No tooling.
- Bad: Drifts silently from the server; the bug the generated types exist to prevent.

## Revisit when

Write a new ADR that supersedes this one if forgotten regenerations cause real bugs (then generate in CI and fail on a diff), or if the web client needs runtime validation of responses.
