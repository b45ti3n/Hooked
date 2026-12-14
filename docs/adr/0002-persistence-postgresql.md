# ADR 0002: Store all the data in PostgreSQL

| | |
|---|---|
| Status | Accepted |
| Date | 2026-11-30 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [Technology choices, section 3](../technology_choices.md#3-persistence-postgresql) |
| Evidence | [`poc/database/`](../../poc/database/): PostgreSQL, MongoDB and SQLite spike reports |
| Related | [ADR 0001](0001-backend-nestjs-typescript.md) (Drizzle ORM and drizzle-kit), [ADR 0003](0003-job-queue-in-postgresql.md) (the queue) |

## Context

AREA stores users, credentials, service connections with their tokens, workflows, trigger cursors, seen events and the history of runs. Two properties of the product depend on the database more than on the code:

- **A workflow is valid when it is saved.** A broken one must not reach the worker.
- **An event never triggers its workflow twice**, even when the worker restarts, a poll is replayed or two workers run.

The worker and the API also need somewhere to exchange work (the job queue), and the MVP must run with one `docker compose up`.

The three candidates ran the same three tests on the same schema: reject an invalid workflow, store an event received twice once, and let two workers take jobs without taking the same one.

## Decision drivers

1. Integrity enforced by the database itself: types, `NOT NULL`, `CHECK`, foreign keys, unique keys, without opt-in settings.
2. Transactions across several tables (an event, its run and the new cursor are written together).
3. Concurrent workers on one queue without a duplicate.
4. Security: authentication, roles, a path to encryption at rest.
5. As few services as possible to run and to learn.
6. A schema that can change safely over time (versioned migrations).

## Considered options

1. **PostgreSQL**
2. MongoDB
3. SQLite

## Decision

**All the data lives in one PostgreSQL 16 database**, accessed from the server through Drizzle ORM, with drizzle-kit migrations in `server/drizzle/` (see [ADR 0001](0001-backend-nestjs-typescript.md)). The same database holds the job queue ([ADR 0003](0003-job-queue-in-postgresql.md)).

Rules that follow from it, written in [data-model.md](../data-model.md):

- Only standard PostgreSQL types, no extension.
- A workflow is a `jsonb` document (`workflows.definition`), so a new service needs no migration; the server validates the JSON, the database enforces what is relational (owner, enabled flag, foreign keys).
- `hook_events` has the primary key `(workflow_id, event_key)`: deduplication is a constraint, not a check in the code.
- A merged migration is never edited; a change is a new migration.

### Why

- **PostgreSQL passed every test natively** (drivers 1, 2, 3). MongoDB has no foreign keys, and its transactions fail on a standalone server (`Transaction numbers are only allowed on a replica set member`). SQLite needs `PRAGMA foreign_keys = ON` on every connection and allows one writer at a time (`database is locked` with two workers).
- **`FOR UPDATE SKIP LOCKED`** lets several workers share one queue in parallel (driver 3), which removes the need for a broker (driver 5).
- **The data is relational.** Users own workflows, workflows have runs, runs have node runs, connections belong to users. MongoDB's document model brings little, and the one part that is a document (the workflow definition) fits in `jsonb`.
- **Security** (driver 4): SCRAM-SHA-256 authentication, roles and grants, Row-Level Security if needed later. SQLite has no authentication at all.

## Consequences

### Positive

- Integrity bugs are refused by the database even when the code forgets a check.
- "Exactly one run per event" is a primary key, so it holds across restarts and across several workers (proven by `triggers.e2e-spec.ts`).
- One stateful service to run, back up and secure. The e2e tests run against a real PostgreSQL in CI.

### Negative

- A server to run in development (Docker Compose) instead of a file.
- The workflow definition is JSON: the database cannot check its inside. The API's validator is the only guard, so every write path must go through it.
- PostgreSQL reads `POSTGRES_PASSWORD` only on its first start; changing it means resetting the volume in development.

### Neutral

- SQLite stays fine for quick local experiments, not for the main store.

## Confirmation

- The PostgreSQL spike passed the three tests.
- `pnpm db:migrate` turns an empty database into the full schema.
- CI runs the e2e tests (`pnpm test:e2e`) on a PostgreSQL service on every pull request.

## Pros and cons of the options

### PostgreSQL (chosen)

- Good: Every integrity guarantee at the database level, without opt-in settings.
- Good: Multi-table transactions; `SKIP LOCKED` for a queue; `jsonb` for the one document-shaped part.
- Good: Mature security (roles, SCRAM, RLS, `pgaudit`).
- Bad: A server to run; schema changes need migrations.

### MongoDB

- Good: Flexible documents; unique index and upsert deduplicate events.
- Bad: No foreign keys; validation only with a `$jsonSchema` declared by a setup script.
- Bad: Transactions need a replica set, so more infrastructure for the queue and the poller.
- Bad: Authentication off by default outside the Docker image; encryption at rest is enterprise only.

### SQLite

- Good: No server; one file.
- Bad: One writer at a time: several workers block each other.
- Bad: Foreign keys only with a per-connection pragma; no authentication or access control.

## Revisit when

Write a new ADR that supersedes this one if a need appears that PostgreSQL cannot serve without an extension we refuse to run, or if the volume of runs and events outgrows one database (archive or partition first, change the store last).
