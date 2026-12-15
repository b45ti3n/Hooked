# Hooked server

The application server of Hooked: a NestJS monorepo in TypeScript with two applications, the **API** and the **worker**, that share PostgreSQL and a set of libraries.

How the pieces fit together is in [docs/architecture.md](../docs/architecture.md). The root [README](../README.md) explains how to run the whole stack.

## Layout

| Folder | What |
|---|---|
| `apps/api/` | HTTP API on `API_PORT` (8080): auth, catalogue, services, workflows, runs, GitHub webhooks, health |
| `apps/worker/` | Background process on `WORKER_PORT` (8082): trigger polling, Discord Gateway, run execution, hourly cleanup |
| `libs/connectors/` | One connector per service (Timer, Discord, GitHub, Gmail): its Actions and REActions |
| `libs/database/` | Drizzle schema of the PostgreSQL database |
| `libs/engine/` | Workflow executor and condition evaluator, with no database or HTTP dependency |
| `libs/events/` | Dispatches pushed events (Discord, GitHub) and queues their runs |
| `libs/oauth/` | OAuth 2.0 providers (Google, Discord, GitHub), token encryption and refresh |
| `libs/templating/` | `{{ node.key }}` templates that pass values between nodes |
| `libs/shared/` | Environment loading and logging |
| `drizzle/` | Generated SQL migrations |
| `openapi.json` | OpenAPI description generated from the code |

## Setup

Requires Node.js 24 (see `.nvmrc`) and pnpm (`corepack enable`).

```bash
cp ../.env.example ../.env             # if not done yet: fill in the secrets it lists
docker compose up -d postgres mailpit  # from the repository root
pnpm install
pnpm db:migrate
```

The server reads the repository's root `.env`, which Docker Compose and the web client share. Both apps validate it at start-up and refuse to start when a required variable is missing. Every variable is described in [`.env.example`](../.env.example).

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | Start the API and the worker together, with hot reload |
| `pnpm dev:api` | Start the API with hot reload |
| `pnpm dev:worker` | Start the worker with hot reload |
| `pnpm build` | Build both apps into `dist/` |
| `pnpm start` | Run both built apps together |
| `pnpm start:api` · `pnpm start:worker` | Run a built app |
| `pnpm lint` | Lint with oxlint (type-aware) |
| `pnpm typecheck` | Type-check with `tsc` |
| `pnpm format` | Format with Prettier |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm test:cov` | Unit tests with coverage |
| `pnpm test:e2e` | End-to-end tests against the database in `TEST_DATABASE_URL` |
| `pnpm db:migrate` | Apply the migrations |
| `pnpm icons:generate` | Regenerate the services' brand logos (`catalog.logos.ts`) from selfh.st/icons |
| `pnpm db:generate` | Write a migration after a change in `libs/database/src/schema/` |
| `pnpm openapi:generate` | Rewrite `openapi.json` from the code |

## Database

The schema is written in TypeScript in `libs/database/src/schema/`, and drizzle-kit turns each change into a SQL migration in `drizzle/`. Commit both. The tables and how to change them are described in [docs/data-model.md](../docs/data-model.md).

## Tests

Unit tests sit beside the code as `*.spec.ts`. The end-to-end tests are in `apps/api/test/` and `apps/worker/test/`. They run against a real PostgreSQL database, which they empty and migrate themselves. Create that database once:

```bash
docker compose exec postgres createdb -U hooked hooked_test   # from the repository root
```

Connectors never call the real services in tests: `fetch` is mocked.

## API contract

The API is documented with OpenAPI: Swagger UI at `/api/docs`, JSON at `/api/docs-json`. The description is committed as `openapi.json`:

- `apps/api/src/openapi.spec.ts` fails when `openapi.json` is stale. Run `pnpm openapi:generate` after changing a route.
- The contract e2e tests check the responses against it.

Every route, with its errors, is described in [docs/api.md](../docs/api.md).

## Docker

The `Dockerfile` has one target per image: `api`, `worker` and `migrate`, which applies the migrations and exits. The root `docker-compose.yml` builds them locally, and the CD workflow builds them for production ([docs/deployment.md](../docs/deployment.md)).

## Adding a service

Follow [Adding a connector](../docs/connectors.md#adding-a-connector).
