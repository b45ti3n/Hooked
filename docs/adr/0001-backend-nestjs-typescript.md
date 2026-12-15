# ADR 0001: Build the application server with NestJS on Node.js, in TypeScript

| | |
|---|---|
| Status | Accepted |
| Date | 2026-11-30 (recorded 2026-12-07) |
| Deciders | Hooked team |
| Full analysis | [Back-end technology selection](../backend_technology_selection.md) |
| Evidence | [`poc/backend/`](../../poc/backend/): Node.js (Fastify), Python (FastAPI), Go (Huma) spike reports |

## Context

Hooked needs an application server that:

- exposes an HTTP API, with its OpenAPI description, to a React web client and a Kotlin Android client;
- handles accounts, OpenID Connect sign-in and OAuth 2.0 connections to many third-party services, and keeps their tokens safe;
- runs hooks (polling and webhooks) and REActions in the background, even when no client is open, and never triggers a workflow twice for one event;
- grows one third-party service at a time, written by different team members;
- is part of an end-to-end MVP due 4 weeks after the start.

The web client is already decided: React with TypeScript. Persistence is decided: PostgreSQL, which also holds the job queue.

Three 30-minute spikes built the same `GET /status` route with generated Swagger documentation. Scores out of 25: FastAPI 24, Fastify (plain JavaScript) 20, Go with Huma 19. The spikes did not cover OAuth, background work, sharing types with the web client or code structure, and NestJS itself was not spiked.

## Decision drivers

1. Static types and runtime validation of every request, with the OpenAPI description generated from the code.
2. Maintained OAuth 2.0 / OpenID Connect and security libraries.
3. Background workers and scheduling in the same codebase as the API.
4. Team velocity: a language the team already knows.
5. One language with the web client, so the API and workflow types are written once.
6. A structure that gives every concern, and every third-party service, one place.
7. Runtime footprint (least important: Hooked's load is small).

## Considered options

1. **NestJS on Node.js, TypeScript**
2. Python + FastAPI
3. Go + Huma
4. Fastify alone on Node.js (JavaScript or TypeScript)

## Decision

**We build the application server with NestJS on Node.js, in TypeScript (`strict`, ESM).**

The server is a NestJS monorepo with two apps that share libraries:

- `apps/api`: the HTTP API, authentication and the OpenAPI description (`@nestjs/swagger`);
- `apps/worker`: the hooks (polling, webhook processing) and the REActions, fed by a job queue in PostgreSQL;
- `libs/`: the Drizzle database schema and the code both apps need.

Supporting choices, kept with this decision because they come from it: Drizzle ORM and drizzle-kit for PostgreSQL, pino for logs, `@nestjs/config` for configuration, Vitest for tests, oxlint and Prettier for code quality, pnpm with a frozen lockfile. The HTTP adapter stays Express until a measurement justifies Fastify or `NodeAdapter`.

### Why

- **One language with React** (driver 5). The workflow model and the API types are shared instead of written twice in two languages. FastAPI and Go both lose this.
- **TypeScript removes the weakness found in the Node.js spike** (driver 1). The Fastify spike scored 3/5 on typing only because it was plain JavaScript. NestJS adds a global validation pipe and generates the OpenAPI document from controllers and DTOs.
- **The API and the workers are one project** (driver 3). FastAPI needs a separate tool for background work (Celery, arq or RQ, usually with Redis); Fastify and Go leave the design to us.
- **Structure for a team** (driver 6). Modules, dependency injection and guards: one module per third-party service, one global auth guard, one database module.
- **Security libraries exist and are maintained** (driver 2): `openid-client`, Passport strategies, `helmet`, `@nestjs/throttler`, Node `crypto` for token encryption, argon2 for passwords.

FastAPI won the spikes, but on criteria TypeScript and NestJS also meet (typing, generated docs). It loses on drivers 3, 5 and 6, which weigh more over the whole project than a `/status` route does.

## Consequences

### Positive

- The web client and the server share types; an API change shows up as a type error on both sides.
- The OpenAPI description is generated, so it stays in sync with the code. It also lets the Kotlin client generate its API client instead of writing it by hand.
- Each new third-party service follows the same module pattern, which `HOWTOCONTRIBUTE.md` can document once.
- The API stays fast: slow third-party calls run in the worker, not in a request.
- No extra infrastructure for the MVP: PostgreSQL is the only service besides the server and the web client.

### Negative

- NestJS was not spiked: part of the decision rests on its ecosystem, not on a test (see Confirmation).
- More boilerplate than FastAPI (decorators, modules, DTOs) and a learning curve for team members who have not used dependency injection.
- TypeScript types are erased at runtime: every request must go through the validation pipe, or it is not validated at all.
- The npm ecosystem has the largest supply-chain risk of the candidates. We keep few, well-known dependencies, a frozen lockfile, `pnpm audit`, Dependabot and CodeQL.
- Highest memory use of the candidates (the Fastify spike measured ~75 MB, Go ~8 MB). Accepted at Hooked's scale.
- Nest 12 is ESM only and newer than most tutorials: the team follows the official documentation.

### Neutral

- FastAPI stays the documented fallback.
- If the PostgreSQL queue becomes a bottleneck, Nest supports BullMQ with Redis (`@nestjs/bullmq`) without changing the framework.

## Confirmation

The decision is confirmed when these are done (tracked in [section 11 of the selection document](../backend_technology_selection.md#11-open-points)):

1. A NestJS spike passes the same checkpoints as the other back-end spikes (`GET /status`, `405`, generated Swagger) plus one validated request body. This also settles the validation library: DTO classes with `class-validator`, or a Standard Schema library such as Zod, provided the OpenAPI document stays generated.
2. An OAuth spike signs in with GitHub using `state` and PKCE, and stores the token encrypted in PostgreSQL.
3. Two worker instances never take the same job from the PostgreSQL queue.

CI already checks the scaffold on every pull request: `pnpm run lint`, `build` and `test` for `server/`.

## Pros and cons of the options

### NestJS on Node.js, TypeScript (chosen)

- Good: Same language as the web client; shared types.
- Good: API and worker in one monorepo; scheduling and queues supported.
- Good: Structure (modules, dependency injection, guards) for a team and for many services.
- Good: Generated OpenAPI through `@nestjs/swagger`.
- Limit: Not spiked directly; more boilerplate; validation must be explicit.
- Bad: Largest footprint; npm supply-chain risk.

### Python + FastAPI

- Good: Best spike score (24/25): built-in OpenAPI 3.1, automatic 405, one Pydantic model for validation, serialization and docs.
- Good: Smallest code for the spike (44 lines), ~50 MB memory.
- Bad: Second language next to the TypeScript web client; types written twice.
- Limit: Background work needs a separate tool, usually with Redis.
- Limit: No imposed structure; async discipline needed (a blocking call in an `async` handler stalls the server).

### Go + Huma

- Good: Compile-time types; OpenAPI 3.1 generated from structs; automatic 405.
- Good: Smallest footprint (~8 MB memory, 5.6 MB binary).
- Bad: New language for most of the team: the main risk for a 4-week MVP.
- Limit: Swagger UI not built in; more boilerplate (72 lines for the spike); toolchain pinning.

### Fastify alone

- Good: Same language as the web client; fast; official Swagger plugin; 5-minute setup.
- Limit: No automatic 405; plain JavaScript scored 3/5 on typing, TypeScript needs TypeBox or Zod on top.
- Bad: No structure and no worker model: both would be designed by hand. NestJS can run on Fastify, so its advantages remain available.

## Revisit when

Write a new ADR that supersedes this one if the NestJS spike fails a checkpoint that FastAPI passed and the gap cannot be closed in a day, or if the team composition changes so that TypeScript is no longer the shared language.
