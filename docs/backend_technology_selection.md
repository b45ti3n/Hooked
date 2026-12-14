# Back-end technology selection

| | |
|---|---|
| Milestone | Plan |
| Epic | Technology selection |
| Decided | 2026-11-30 |
| Last updated | 2026-12-07 |
| Status | Accepted, with open points listed in [section 11](#11-open-points) |
| Decision record | [ADR 0001: NestJS on Node.js (TypeScript) for the application server](adr/0001-backend-nestjs-typescript.md) |

This document explains how the application server stack was chosen: what the server must do, the criteria, the candidates, the evidence and the resulting stack. The short version of the decision is in the ADR. The overview of all the technology choices (web, mobile, persistence) is in [technology_choices.md](technology_choices.md).

## 1. Summary

**The application server is written in TypeScript, on Node.js, with the NestJS framework.**

| Layer | Choice | Status |
|---|---|---|
| Runtime | Node.js 24 LTS (version used in CI) | In place |
| Language | TypeScript, `strict` mode, ESM | In place |
| Framework | NestJS 12, monorepo mode: `api` and `worker` apps, shared `libs/` | In place |
| HTTP adapter | Express (`@nestjs/platform-express`) | In place, can be swapped (see [section 8](#8-the-resulting-stack)) |
| API description | `@nestjs/swagger`, OpenAPI served at `/api` | In place |
| Persistence | PostgreSQL 16 with Drizzle ORM and drizzle-kit migrations | In place |
| Logging | pino through `nestjs-pino` | In place: JSON logs (pretty in development), request id from `X-Request-Id`, secrets redacted, `traceId` on `500` |
| Configuration | `@nestjs/config`, environment validated with Zod at startup | In place |
| Background jobs | Queue in PostgreSQL (`FOR UPDATE SKIP LOCKED`), processed by the worker | In place: see [architecture.md](architecture.md) |
| Tests, lint, build | Vitest, oxlint (type-aware), Prettier, Nest CLI with rspack, pnpm | In place, run in CI |

Python with FastAPI scored best in the spikes and is the fallback. Go with Huma is a viable alternative that was not chosen.

## 2. What the server must do

These needs come from the subject and the [data model](data-model.md). They are the ones that separate the candidates; generic needs ("serve JSON") are left out.

| # | Need | Consequence for the stack |
|---|---|---|
| N1 | Expose an HTTP API to the web and mobile clients, with its description | Code-first OpenAPI generation, so the description cannot drift from the code |
| N2 | Accounts, login, OpenID Connect sign-in, OAuth 2.0 connection to many third-party services, tokens kept safe | Mature, maintained OAuth/OIDC libraries; encryption primitives |
| N3 | Hooks that detect Actions when no client is open (polling and webhooks), and workers that run the REActions | Background processes, scheduling and a job queue next to the HTTP API |
| N4 | A workflow is structurally valid when saved, and an event never triggers its workflow twice | Strong request validation; transactions and unique constraints in the database |
| N5 | Many services (GitHub, Discord, Gmail...), each with Actions and REActions, added by different people | A structure where every service lives in the same place and follows the same pattern |
| N6 | Workflow types (nodes, triggers, runs) used by the server and the React web client | Ideally one language for both, so the types are written once |
| N7 | Build and run everything with one Docker Compose command | Simple container image, no exotic build |
| N8 | Ship an end-to-end MVP 4 weeks after the start | The team must be productive from week 1 |

## 3. Selection criteria

| Criterion | Weight | Linked needs | How it is judged |
|---|---|---|---|
| C1. Typing and validation | Must | N1, N4 | Static types in the editor, runtime validation of every request, one schema for validation and docs |
| C2. Generated OpenAPI description | Must | N1 | Spike checkpoint 2 |
| C3. Security ecosystem | Must | N2 | OAuth 2.0 / OIDC libraries, password hashing, encryption, HTTP hardening |
| C4. Background work | Must | N3 | Scheduling, workers and queue support, ideally in the same codebase as the API |
| C5. Team velocity | Must | N8 | Languages the team already knows, boilerplate, setup time (spike ratings) |
| C6. Shared language with the web client | Should | N6 | Same language as React (TypeScript) |
| C7. Structure for a team | Should | N5 | Conventions for modules, dependency injection, one place per concern |
| C8. Runtime footprint | Nice | N7 | Memory and image size; not a bottleneck at Hooked's scale |

Raw throughput is deliberately not a criterion. Hooked's load is a few users and polling every few minutes: the bottleneck is the third-party APIs and their rate limits, not the server.

## 4. Candidates

| Candidate | Why it was considered |
|---|---|
| Node.js + Fastify | Team knows JavaScript; fast, schema-driven framework |
| Python + FastAPI | Best-known typed Python framework, built-in OpenAPI |
| Go + Huma | Static typing, tiny footprint, code-first OpenAPI |
| Node.js + NestJS | Structured, TypeScript-first framework that can run on Fastify or Express |

Rejected without a spike: Express alone (no structure, no generated docs without hand-written annotations), Spring Boot / Java and ASP.NET (heavy for a 4-week MVP, and the team does not know them).

## 5. Evidence: the spikes

Three 30-minute spikes built the same thing with the same [template](../poc/backend/spike_report_template.md): a `GET /status` route returning typed JSON, `405` on other methods, and generated Swagger documentation.

| Spike rating (/5) | Node.js (Fastify) | Python (FastAPI) | Go (Huma) |
|---|---|---|---|
| Routing ergonomics | 4 (no automatic 405) | 5 | 4 |
| Swagger / OpenAPI | 4 (official plugin) | 5 (built in) | 4 (Swagger UI page by hand) |
| Schema and typing | 3 (plain JS) | 5 (Pydantic) | 5 (compile time) |
| Setup | 5 (~5 min) | 4 (~5 min) | 3 (~10 min) |
| Team velocity | 4 | 5 | 3 |
| **Total** | **20** | **24** | **19** |
| Lines for the full spike | 54 | 44 | 72 |
| Memory (RSS) | ~75 MB | ~50 MB | ~8 MB |
| Verdict | Recommended | Recommended | Viable alternative |

Reports: [Node.js](../poc/backend/nodejs/spike_report.md), [Python](../poc/backend/python/spike_report.md), [Go](../poc/backend/golang/spike_report.md).

### What the spikes did not measure

The spikes answer C2 and part of C1 and C5. They say nothing about C3 (OAuth), C4 (background work), C6 (shared types) or C7 (structure), and **NestJS itself was not spiked**: the Node.js spike used Fastify in plain JavaScript. The decision below fills these gaps with the ecosystem and the project's needs, and lists the missing evidence in [section 11](#11-open-points).

## 6. Comparison against the project criteria

| Criterion | NestJS (TypeScript) | FastAPI (Python) | Huma (Go) | Fastify alone (JS/TS) |
|---|---|---|---|---|
| C1. Typing and validation | Yes: TypeScript + validation pipe; types erased at runtime, so validation must be explicit | Yes: Pydantic, one model validates, serializes, documents | Yes: compile time, schema from structs | Partly: JSON Schema only; TypeScript needs TypeBox or Zod on top (3/5 in the spike) |
| C2. OpenAPI | Yes: `@nestjs/swagger`, from controllers and DTOs | Yes: built in, OpenAPI 3.1 | Partly: spec built in, Swagger UI by hand | Yes: official plugin |
| C3. Security ecosystem | Yes: Passport strategies, `openid-client` (OpenID certified), helmet, throttler | Yes: Authlib, python-jose | Partly: `golang.org/x/oauth2`, more wiring by hand | Yes: same npm libraries, no structure around them |
| C4. Background work | Yes: worker app in the same monorepo, `@nestjs/schedule`, pg-boss | Partly: separate tool (Celery, arq, RQ), often with Redis | Yes: goroutines, but queue and scheduling by hand | Partly: separate process to design |
| C5. Team velocity | Yes: TypeScript known by the team; more boilerplate than FastAPI | Yes: best spike score; second language for the team | No: new language for most of the team | Yes: known language, little structure |
| C6. Shared language with React | Yes | No: types written twice, or generated from OpenAPI | No: same | Yes |
| C7. Structure for a team | Yes: modules, dependency injection, guards | Partly: free structure, dependency injection by function | Partly: free structure | No: free structure |
| C8. Footprint | Partly: highest of the four (Node.js + framework) | Yes | Yes: best by far | Partly |

**Yes**: meets the criterion. **Partly**: meets it with extra work or a known limit. **No**: does not meet it.

## 7. Decision and rationale

**NestJS on Node.js, in TypeScript.**

### Why NestJS

1. **One language with the web client (C6).** React is in TypeScript. The workflow types (nodes, triggers, runs) and API types are written once, and the whole team works in one language. With Python or Go, every API change is written twice or goes through code generation.
2. **It fixes the weakness found in the Node.js spike (C1).** The Fastify spike scored 3/5 on typing because it was plain JavaScript. NestJS is TypeScript-first and validates every request through a global pipe.
3. **The API and the workers share one codebase (C4).** The monorepo has two apps, `api` (HTTP) and `worker` (hooks and REActions), that import the same `libs/` (database schema, service definitions). Hooks and workers are first-class, not a second project.
4. **Structure for many contributors (C7, N5).** Modules, dependency injection and guards give each concern one place: one module per third-party service, one global auth guard, one database module. A new service follows the same pattern as the previous one.
5. **Generated API description (C2).** `@nestjs/swagger` builds the OpenAPI document from the controllers and DTOs. It is already served at `/api`.
6. **Security building blocks exist as maintained packages (C3).** See [section 9](#9-security).

### Why not FastAPI, which scored best

The spikes measured a `/status` route and its documentation, and on that scope FastAPI wins (24/25). Its lead is on criteria NestJS also meets once TypeScript is used (typing, docs). It loses on C6 (a second language, types written twice), C4 (background work needs a separate tool, usually with Redis) and C7. **It stays the fallback** if NestJS fails the spike in section 11.

### Why not Go

Best footprint and compile-time safety, but footprint is the least important criterion here (C8), and Go is a new language for most of the team, which is the main risk for a 4-week MVP (C5). Swagger UI is also not built into Huma.

### Why not Fastify alone

Same language and good docs, but no structure (C7) and no worker model (C4). NestJS keeps Fastify's advantages available: it can run on `@nestjs/platform-fastify`.

## 8. The resulting stack

| Concern | Choice | Why | Status |
|---|---|---|---|
| Runtime | Node.js 24 LTS | Same as the web client. Pinned in CI (`.github/workflows/ci.yml`), `.nvmrc` and `engines` | In place |
| Language | TypeScript 6, `strict`, ESM | Nest 12 packages are ESM only | In place |
| Framework | NestJS 12, monorepo mode | `apps/api`, `apps/worker`, and the libraries `database`, `engine`, `templating`, `connectors`, `oauth`, `shared` ([architecture.md](architecture.md#3-components-and-responsibilities)) | In place |
| HTTP adapter | Express | Default adapter. Nest also offers Fastify and `NodeAdapter` (faster); switching is a one-line change in `main.ts`, to do only if a measurement asks for it | In place |
| API description | `@nestjs/swagger` at `/api`, bearer auth declared | N1, C2 | In place |
| Request validation | Zod schemas through `@Body({ schema })` and a global `StandardSchemaValidationPipe`; strict objects reject unknown fields; failures become `422 validation_failed` | N4. Chosen over `class-validator` DTOs: no classes or decorator metadata, the schemas can be shared with the web client, and `@nestjs/swagger` generates the OpenAPI request bodies from them | In place |
| Database access | Drizzle ORM + `pg`, schema in `libs/database/src/schema/`, drizzle-kit migrations | Typed queries, schema in TypeScript, versioned SQL. See [data-model.md](data-model.md) | In place |
| Background jobs | Queue in PostgreSQL: the `runs` table, claimed with `FOR UPDATE SKIP LOCKED`, processed by `apps/worker` | No Redis or RabbitMQ for the MVP: one less service. Proven in the [PostgreSQL spike](../poc/database/postgreSQL/SPIKE_REPORT.md) | In place ([worker.md](worker.md)) |
| Scheduling (polling hooks) | `@nestjs/schedule` in the worker; each workflow's `hook_state` row is locked (`SKIP LOCKED`) so one instance polls it | N3 | In place ([worker.md](worker.md#polling-triggers)) |
| Authentication | Local accounts: argon2id passwords (`@node-rs/argon2`), JWT access tokens (`@nestjs/jwt`, HS256), one global guard with `@Public()` routes, emails through `@nestjs/mail`. OIDC: `openid-client`, with `jose` checking the ID token's signature | N2 | Local accounts and Google sign-in in place |
| Configuration | `@nestjs/config`, from environment variables, validated with Zod at startup | Secrets never in the repository; the API refuses to start with a missing or wrong variable | In place |
| Logging | pino (`nestjs-pino`, `pino-http`) | Structured JSON logs; tokens redacted | In place |
| Tests | Vitest (unit beside the code, e2e in `test/`), Supertest | Nest 12 default; fast | In place |
| Lint and format | oxlint `--type-aware`, Prettier | Fast type-aware linting | In place |
| Build | Nest CLI with rspack | Monorepo build per app | In place |
| Package manager | pnpm, `--frozen-lockfile` in CI | Reproducible installs | In place |

### Server layout

```mermaid
flowchart LR
  web[Web client<br/>React] -->|HTTPS + JSON| api
  mobile[Android client<br/>Kotlin] -->|HTTPS + JSON| api
  ext[Third-party services] -->|webhooks| api
  subgraph server [server/ - NestJS monorepo]
    api[apps/api<br/>HTTP API, OpenAPI, auth]
    worker[apps/worker<br/>hooks: polling + queue<br/>REActions]
    libs[libs/database<br/>Drizzle schema]
    api --- libs
    worker --- libs
  end
  api -->|SQL| db[(PostgreSQL<br/>data + job queue)]
  worker -->|SQL| db
  worker -->|OAuth tokens| ext
```

The API never calls a third-party service while answering a request that could wait: it writes a job, and the worker runs it. The two apps scale and fail independently, and only PostgreSQL connects them.

This is the layout chosen at the start, with webhooks still planned. The layout as built, with every library, who writes which table, and the scheduling and execution flows, is in [architecture.md](architecture.md).

## 9. Security

| Concern | Measure | Linked need |
|---|---|---|
| OAuth 2.0 / OIDC | `openid-client` (OpenID certified) and Passport strategies; `state` and PKCE on every flow; never a hand-written flow | N2 |
| Input validation | Global validation pipe that strips and rejects unknown fields; TypeScript types are erased at runtime, so nothing is trusted without the pipe | N4 |
| Access control | One global auth guard, routes opened explicitly (closed by default); ownership checked in services (a user only touches their workflows and connections) | N2 |
| HTTP hardening | `helmet`, `@nestjs/throttler`, CORS limited to the web client origin. None of these is on by default: they are added at bootstrap | N1 |
| Secrets at rest | Third-party tokens encrypted with AES-256-GCM (Node `crypto`), key outside the database, `key_id` for rotation; passwords with argon2; session tokens and OAuth states stored as SHA-256 hashes | N2 |
| API description | Swagger served at `/api`; to be disabled or protected in production | N1 |
| Logs | pino redaction of `authorization`, cookies and token fields | N2 |
| Supply chain | The main risk of the npm ecosystem. Lockfile and `--frozen-lockfile`, few and well-known dependencies, `pnpm audit`, Dependabot and CodeQL in CI | All |

## 10. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| NestJS was not spiked: the evidence comes from Fastify | The decision rests partly on the ecosystem, not on a test | Open point 1. The scaffold already serves Swagger, which covers part of it |
| Nest 12 is newer than most tutorials and AI assistants know (ESM only, Vitest, Standard Schema) | Time lost on outdated examples | Follow the official docs (`docs.nestjs.com/llms.txt`); `server/AGENTS.md` lists the first-party packages |
| Decorators and dependency injection are new to part of the team | Slower start | Pair on the first module; one module per service as the template; `HOWTOCONTRIBUTE.md` |
| Blocking work in the API (slow third-party calls) | Slow or stuck requests | Third-party calls happen in the worker, through the queue |
| Queue in PostgreSQL reaches its limits | Delayed REActions | Far beyond Hooked's load. If needed, move to BullMQ + Redis, which Nest supports (`@nestjs/bullmq`) |
| npm supply chain | Compromised dependency | Section 9 |
| Highest memory of the candidates | Larger containers | Accepted: not a constraint at this scale (C8) |

## 11. Open points

| # | Point | Why it matters | Owner |
|---|---|---|---|
| 1 | NestJS spike: `GET /status` + generated Swagger + one validated request body, on the same checkpoints as the other spikes | NestJS itself was not tested; also settles the validation library (class-validator or Standard Schema) | TODO |
| 2 | Measure Docker image size and memory of the server | Listed as remaining in all three spike reports | TODO |
| 3 | OAuth spike: GitHub login with `state` + PKCE, token stored encrypted in PostgreSQL | Turns the security arguments into evidence | TODO |
| 4 | Queue spike in the worker: two worker instances never take the same job | Confirms C4 with the chosen queue (raw SQL or pg-boss) | TODO |
| 5 | Align the server on Node.js 24 LTS (the web client already uses 24 in CI) | Node 22 leaves LTS support in April 2027 | Done |

## 12. When to revisit

Revisit this decision, and record it as a new ADR that supersedes ADR 0001, if:

- the NestJS spike (open point 1) fails a checkpoint that FastAPI passed and the gap cannot be closed in a day;
- the PostgreSQL queue cannot keep up with the hooks (move the queue, not the framework);
- the team composition changes so that TypeScript is no longer the shared language.
