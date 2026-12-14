# Technology choices: final decision

| | |
|---|---|
| Milestone | Plan |
| Epic | Technology selection |
| Date | 2026-11-30 |
| Status | Decided, with open points listed in [section 7](#7-open-points-before-the-decision-is-final) |

## 1. Summary

| Area | Choice | Alternatives compared | Evidence |
|---|---|---|---|
| Back-end | **Node.js + NestJS (TypeScript)** | Python (FastAPI), Go (Huma), Node.js (Fastify) | [`poc/backend/`](../poc/backend/) |
| Front-end (web) | **React (Vite + TypeScript)** | Vue, Svelte | [Front-end spike report](<../poc/frontend-web/AREA Front-End Spike Report React vs Vue vs Svelte.md>) |
| Front-end (mobile) | **Kotlin (native Android)** | Flutter, React Native | [`poc/mobile-client/`](../poc/mobile-client/) (reports not filled yet) |
| Persistence | **PostgreSQL** | MongoDB, SQLite | [`poc/database/`](../poc/database/) |

The stack in one sentence: a TypeScript server (NestJS) and a TypeScript web client (React) share one language and the API types, PostgreSQL holds the data and the job queue, and the Android client is native Kotlin.

## 2. What the product needs

These needs come from the subject and drive every choice below.

1. An HTTP API used by the web and the mobile clients, with its description (OpenAPI).
2. Account creation, login, OpenID Connect sign-in and OAuth 2.0 connection to third-party services, with the tokens kept safe.
3. Hooks that detect Actions even when no client is open (polling and webhooks), and workers that run the REActions.
4. Workflows that are structurally valid when saved, and an event that never triggers its workflow twice.
5. A web workflow editor (trigger, reactions, condition branches).
6. An Android client to list, enable, disable and monitor workflows.
7. Everything built and run with one Docker Compose command.
8. A team that must ship an end-to-end MVP 4 weeks after the start.

## 3. Persistence: PostgreSQL

### Options and evidence

The three candidates ran the same three tests (same schema, same scripts):

| Question | PostgreSQL | MongoDB | SQLite |
|---|---|---|---|
| Invalid workflow rejected at save time | ✅ native (`NOT NULL`, `CHECK`, `jsonb`) | ✅ only with a `$jsonSchema` validator declared by a setup script | ✅ only with `STRICT` tables |
| Event received twice stored once | ✅ `UNIQUE` + `ON CONFLICT DO NOTHING RETURNING id` | ✅ unique index + upsert | ✅ `UNIQUE` + `ON CONFLICT` |
| No event for a missing workflow | ✅ foreign key | ❌ no foreign keys | ⚠️ only after `PRAGMA foreign_keys = ON`, per connection |
| Two workers never take the same job | ✅ in parallel (`FOR UPDATE SKIP LOCKED`) | ✅ `find_one_and_update` | ⚠️ no duplicate, but one writer at a time (`database is locked`) |
| Multi-object transactions | ✅ | ❌ standalone server: `Transaction numbers are only allowed on a replica set member` | ✅ |

Spike reports: [PostgreSQL](../poc/database/postgreSQL/SPIKE_REPORT.md), [MongoDB](../poc/database/mongoDB/SPIKE_REPORT.md), [SQLite](../poc/database/SQLite/SPIKE_REPORT.md).

### Security

| Criterion | PostgreSQL | MongoDB | SQLite |
|---|---|---|---|
| Authentication | Users and passwords (SCRAM-SHA-256) | Users and passwords, but off by default outside the Docker image | None: whoever reads the file reads everything |
| Fine-grained access | Roles, `GRANT` per table, Row-Level Security | Roles per database and collection | None |
| Token encryption | `pgcrypto` or application-level | Client-side field encryption (complex) | Application-level only |
| Encryption at rest, audit | Disk encryption, `pgaudit` | Enterprise edition only | Not built in |

### Decision

**PostgreSQL**, accessed from NestJS with **Drizzle ORM** (typed queries, schema written in TypeScript) and **drizzle-kit** for versioned SQL migrations. PostgreSQL, because it is the only candidate that gives every guarantee Hooked needs at the database level, without opt-in settings and without an extra service for the job queue. Hooked data (users, services, workflows, events, jobs) is relational, so MongoDB's document model brings little. SQLite stays an option for quick local experiments, not for the main store.

## 4. Back-end: Node.js + NestJS

The full comparison, the resulting stack and the risks are in [backend_technology_selection.md](backend_technology_selection.md). The decision is recorded in [ADR 0001](adr/0001-backend-nestjs-typescript.md).

### Options and evidence

Three spikes built the same `GET /status` route with generated Swagger documentation:

| Criterion (spike rating /5) | Node.js (Fastify) | Python (FastAPI) | Go (Huma) |
|---|---|---|---|
| Routing ergonomics | 4 (no automatic 405) | 5 | 4 |
| Swagger / OpenAPI | 4 (official plugin) | 5 (built in) | 4 (Swagger UI page by hand) |
| Schema and typing | 3 (plain JS, no static types) | 5 (Pydantic) | 5 (compile time) |
| Setup | 5 | 4 | 3 |
| Team velocity | 4 (team knows JS/TS) | 5 | 3 |
| Verdict | Recommended | Recommended | Viable alternative |

Reports: [Node.js](../poc/backend/nodejs/spike_report.md), [Python](../poc/backend/python/spike_report.md), [Go](../poc/backend/golang/spike_report.md).

### Why NestJS and not FastAPI, which scored best

The spikes only measured a `/status` route and its documentation. On that scope FastAPI wins. The choice is made on criteria that matter more for the whole project:

1. **One language with the web client.** React is written in TypeScript, so the API types (a workflow, a node, a run) can be shared between the server and the web client, and the whole team works in one language.
2. **TypeScript fixes the main weakness found in the Node.js spike.** The spike used plain JavaScript and scored 3/5 on typing. NestJS is TypeScript-first, with request validation through DTOs (`class-validator`) and `ValidationPipe`.
3. **Structure for a team.** Modules, dependency injection and guards give every developer the same place for each concern (one module per service: GitHub, Discord, Gmail...).
4. **The Fastify findings still apply.** NestJS can run on Fastify (`@nestjs/platform-fastify`), so the speed and schema-driven serialization measured in the spike remain available.
5. **Swagger.** `@nestjs/swagger` generates the OpenAPI description from the controllers and DTOs, which covers the "API description" item of the end checklist.

### Security

| Criterion | NestJS (Node.js) | Notes |
|---|---|---|
| OAuth 2.0 / OpenID Connect | `@nestjs/passport` strategies, `openid-client` (OpenID certified) | Use a library, never a hand-written flow: `state`, PKCE and token validation |
| Input validation | DTO + `class-validator` + global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`) | TypeScript types disappear at runtime, so validation must be explicit |
| Access control | Guards on every route, closed by default | One global auth guard, routes opened explicitly |
| HTTP hardening | `helmet`, `@nestjs/throttler` (rate limiting), CORS restricted to the web client | Not on by default: must be added at bootstrap |
| Supply chain | Main risk of the npm ecosystem | Lockfile, `npm ci`, Dependabot, CodeQL, `npm audit` in CI, few and well-known dependencies |
| Token and password storage | Node `crypto` (AES-256-GCM) for OAuth tokens, argon2 for passwords | Encryption key outside the database (environment variable or Docker secret) |

### Decision

**NestJS on Node.js, in TypeScript.** Python (FastAPI) is the strongest alternative and is kept as the fallback if the NestJS spike in section 7 fails.

## 5. Front-end (web): React

### Options and evidence

The front-end spike built the same dropdown feature in React, Vue and Svelte ([report](<../poc/frontend-web/AREA Front-End Spike Report React vs Vue vs Svelte.md>)).

| Criterion | React | Vue | Svelte |
|---|---|---|---|
| Documentation | Strongest, most third-party content | Good, less content | Good, but much content predates Svelte 5 |
| Ease of use for the team | Easiest (plain JS + JSX) | Easy, template directives to learn | Runes vs legacy syntax confusion |
| Setup friction in the spike | None | None | High (Flowbite + Tailwind) |
| Workflow editor library | React Flow (reference) | Vue Flow (port, one main maintainer) | Svelte Flow |
| Usage (Stack Overflow 2025) | ~45% | ~18% | Lowest |

### Security

- React escapes everything rendered by default, which blocks most XSS. `dangerouslySetInnerHTML` is forbidden in the codebase.
- Tokens: the session is kept in an `HttpOnly`, `Secure`, `SameSite` cookie set by the server, not in `localStorage`, so a script injected in the page cannot read it.
- OAuth tokens of third-party services never reach the browser: the server holds them.
- Same supply-chain rules as the back-end (lockfile, Dependabot, `npm audit`).

### Decision

**React with Vite and TypeScript**, with React Router, TanStack Query for API calls, React Hook Form for trigger and reaction parameters, and React Flow for the workflow editor. TypeScript is shared with the NestJS server.

## 6. Front-end (mobile): Kotlin

### Options and evidence

Three candidates were planned: Kotlin, Flutter and React Native, with the same two checkpoints (run on an Android emulator, call `GET /status` and display it). **The three spike reports are not filled in yet** (see section 7).

### Why Kotlin

1. **The subject asks for an Android client.** Kotlin is Google's recommended language for Android, with Jetpack Compose for the UI. No cross-platform layer is needed for a single platform.
2. **Native access to platform security.** Android Keystore and Jetpack Security keep the session token encrypted on the device. AppAuth for Android handles OAuth and OpenID Connect through the system browser (Custom Tabs), with PKCE, as recommended for native apps (RFC 8252).
3. **Typed and safe by default.** Null safety in the type system, coroutines for network calls, Retrofit or Ktor with `kotlinx.serialization` for typed API models.
4. **Small scope.** The mobile client lists, enables, disables and monitors workflows. It does not need the workflow editor, so sharing UI code with the web client brings little.

### Trade-off accepted

The front-end spike chose React partly for "mobile reuse" through React Native. Choosing Kotlin gives that up: the mobile client cannot share code with the web client. The OpenAPI description generated by NestJS reduces the cost: the Kotlin API client can be generated from it instead of written by hand.

### Decision

**Native Kotlin with Jetpack Compose**, pending the spike reports.

## 7. Open points before the decision is final

| # | Point | Why it matters | Owner |
|---|---|---|---|
| 1 | Fill in the Kotlin, Flutter and React Native spike reports | The mobile choice has no recorded evidence yet | TODO |
| 2 | NestJS spike: `GET /status` + generated Swagger + one validated DTO, on the same checkpoints as the other back-end spikes | NestJS itself was not tested, only Fastify | TODO |
| 3 | Measure Docker image size and memory of the back-end candidates | Listed as remaining in all three back-end spike reports | TODO |
| 4 | OAuth spike: GitHub login with `state` + PKCE, token stored encrypted in PostgreSQL | Turns the security arguments into evidence | TODO |
| 5 | Update the front-end spike decision: "mobile reuse" no longer applies with Kotlin | Keeps the documents consistent | TODO |

## 8. Consequences

- **One Docker Compose file** with four services: `db` (PostgreSQL, no published port, named volume), `server` (NestJS), `web` (React build served by a web server), and the Android build that produces the installable APK.
- **The job queue lives in PostgreSQL** (`FOR UPDATE SKIP LOCKED`, or a library built on it such as pg-boss). No Redis or RabbitMQ for the MVP.
- **Business rules live in two places.** PostgreSQL enforces the shape (types, required fields, uniqueness, foreign keys). NestJS enforces the meaning (the trigger and reactions exist, the user owns the services they use).
- **Secrets** (database password, OAuth client secrets, token encryption key) come from environment variables or Docker secrets, never from the repository.
- **CI** runs the linters, the tests, `npm audit`, Dependabot and CodeQL for the TypeScript and Kotlin code.
