# Core architecture

How the Hooked server is built: its components, what each one is responsible for, and how they work together to schedule and execute workflows.

This page is the map. Each component has its own page for the details, linked from here:

| To know… | Read |
|---|---|
| Every route, its body and its errors | [api.md](api.md) |
| How the worker polls, queues and executes | [worker.md](worker.md) |
| How a service is implemented | [connectors.md](connectors.md) |
| How a user connects a service | [oauth.md](oauth.md) |
| Every table and column | [data-model.md](data-model.md) |
| Why NestJS, PostgreSQL and the rest | [backend_technology_selection.md](backend_technology_selection.md), [ADR 0001](adr/0001-backend-nestjs-typescript.md) |

Every statement on this page describes the code on `dev`. The file paths are relative to `server/`.

## Contents

1. [The system in one picture](#1-the-system-in-one-picture)
2. [Architectural principles](#2-architectural-principles)
3. [Components and responsibilities](#3-components-and-responsibilities)
4. [Who writes what](#4-who-writes-what)
5. [Flows](#5-flows)
6. [Guarantees and failures](#6-guarantees-and-failures)
7. [Extending the server](#7-extending-the-server)
8. [Deployment](#8-deployment)
9. [How the architecture is tested](#9-how-the-architecture-is-tested)
10. [Limits and next steps](#10-limits-and-next-steps)
11. [Glossary](#11-glossary)

## 1. The system in one picture

A user builds a **workflow**: a **trigger** (an Action of a service, such as "every day at 8:00"), then **REActions** (such as "send an email"), with optional **conditions** that choose a branch. The server watches the trigger and, each time it fires, runs the workflow in the background, whether or not a client is open.

```mermaid
flowchart LR
  web["Web client<br/>React, port 8081"]
  mobile["Android client<br/>Kotlin"]
  subgraph server["server/ (NestJS monorepo)"]
    api["apps/api<br/>HTTP API, port 8080"]
    worker["apps/worker<br/>scheduler + executor"]
  end
  db[("PostgreSQL<br/>data + job queue")]
  mail["SMTP<br/>(Mailpit in development)"]
  third["Third-party services<br/>Gmail, Discord"]
  google["Google OAuth 2.0"]

  web -- "HTTPS + JSON" --> api
  mobile -- "HTTPS + JSON" --> api
  api -- SQL --> db
  worker -- SQL --> db
  api -- "account emails" --> mail
  api -- "code exchange" --> google
  worker -- "REActions" --> third
  worker -- "token refresh" --> google
```

Two processes, one database:

- **The API** answers the clients. It stores accounts, workflows and service connections, and reads the history of runs. It never runs a workflow.
- **The worker** has no client. It watches the triggers, executes the runs, and cleans up. It never answers a client.
- **PostgreSQL** is the only link between them. It holds the data and the job queue at once.

## 2. Architectural principles

These rules shape every component. Each one is enforced by the code, not only by convention.

| # | Principle | How it is enforced |
|---|---|---|
| P1 | **A request never runs a workflow.** The API only writes what must happen; the worker does it. A slow or broken third party never slows down or breaks a request. | The API has no access to the engine's executor or to the connectors' reactions. The only third-party call made during a request is the OAuth code exchange of the callback ([oauth.md](oauth.md)), which the flow requires. |
| P2 | **PostgreSQL is the only shared state.** No Redis, no message broker, nothing kept in memory between two rounds. | The queue is the `runs` table, the trigger cursors are in `hook_state`. Any worker can stop at any time; another one picks up from the database ([worker.md](worker.md#what-survives-a-restart)). |
| P3 | **The engine is pure.** It knows nothing of the database, of HTTP or of NestJS. | `libs/engine` has no database import. It gets the reactions and the tokens as functions, and reports each node through a callback. It is tested without any database. |
| P4 | **The catalogue says what exists; the connectors do it.** | The catalogue (`apps/api/src/modules/catalog/catalog.data.ts`) is what clients see and what workflows are validated against. A test (`catalog-connectors.spec.ts`) fails if a REAction or a polled Action of the catalogue has no connector, or the reverse. |
| P5 | **A workflow is checked before it is stored.** The executor never meets a definition it cannot run. | `POST`, `PUT` and `/validate` run the same validator against the catalogue: node types, services, params schemas, `{{ … }}` references, graph shape, 50 nodes at most ([api.md, section 8](api.md#8-workflows)). |
| P6 | **Secure by default.** | Every route requires a valid token unless it is marked `@Public()` (one global guard). Another user's resource answers `404`, never `403`, so ids can't be probed. Third-party tokens are encrypted at rest (AES-256-GCM). Logs redact secrets. A `500` reveals nothing internal, only a `traceId`. |
| P7 | **Exactly one run per event.** | Every event has a key. `hook_events` has the primary key `(workflow_id, event_key)`: an event already seen inserts nothing and queues nothing. |

## 3. Components and responsibilities

The server is a NestJS monorepo (`nest-cli.json`): two **apps** that are deployed, and **libraries** they share.

### 3.1 Dependencies

An arrow means "imports". There is no cycle, and no library imports an app.

```mermaid
flowchart TD
  api["apps/api"]
  worker["apps/worker"]
  engine["libs/engine"]
  templating["libs/templating"]
  connectors["libs/connectors"]
  oauth["libs/oauth"]
  database["libs/database"]
  shared["libs/shared"]

  api --> engine
  api --> templating
  api --> connectors
  api --> oauth
  api --> database
  api --> shared
  worker --> engine
  worker --> connectors
  worker --> oauth
  worker --> database
  worker --> shared
  engine --> templating
  engine -- "types only" --> connectors
  oauth --> connectors
  oauth --> database
```

The API imports `libs/engine` only for the **shape** of a definition (`definitionSchema`, its types) and the condition operators, and `libs/templating` to check the `{{ … }}` references: both to validate workflows. It never calls `executeWorkflow` (P1).

### 3.2 Responsibilities

| Component | Responsible for | Never does | Details |
|---|---|---|---|
| `apps/api` | The HTTP contract: accounts, sign-in, the catalogue, workflows (CRUD, validation, enable/disable), service connections, the history of runs, health check | Run a workflow, poll a trigger | [api.md](api.md) |
| `apps/worker` | Polling triggers, queuing runs, executing them, failing stuck runs, deleting expired rows | Answer a client | [worker.md](worker.md) |
| `libs/engine` | Running one workflow once: walk the graph from the trigger, render params, call reactions, evaluate conditions, decide which nodes are skipped. Also the definition schema and the condition operators | Read or write the database, know about HTTP | [Section 5.4](#54-execution-flow) |
| `libs/templating` | The `{{ node.field }}` language: parsing, resolving a reference against the values of a run, rendering params | Anything else: it has no dependency | [api.md, section 8](api.md#8-workflows) |
| `libs/connectors` | One connector per service: its Action pollers and its REAction handlers. The `ConnectorRegistry` finds them by id | Know about workflows, runs or the database | [connectors.md](connectors.md) |
| `libs/oauth` | Third-party tokens: the providers (Google), token encryption, `ConnectionTokens.getAccessToken` (decrypt, refresh when expired, mark `needs_reauth` when access is lost) | Decide which workflow runs | [oauth.md](oauth.md) |
| `libs/database` | The Drizzle schema (the single source of truth for tables), the connection pool, the `DATABASE` injection token | Business rules | [data-model.md](data-model.md) |
| `libs/shared` | What both apps need to start the same way: the root `.env` path, the logger settings (JSON logs, request ids, redaction) | Business rules | [backend_technology_selection.md](backend_technology_selection.md) |

### 3.3 Inside the API

One NestJS module per resource, in `apps/api/src/modules/` (and `services/`):

| Module | Routes | Role |
|---|---|---|
| `auth` | `/auth/*` | Register, confirm the email, sign in, refresh and log out. Holds the **global guard** |
| `users` | `/users/me` | The signed-in user |
| `catalog` | `/catalog` (public) | Services, Actions, REActions and condition operators, as data |
| `workflows` | `/workflows/*` | CRUD, validation, enable/disable, `blockedBy`, last run |
| `services` | `/services/*` | Subscriptions and OAuth connections of the user |
| `runs` | `/runs`, `/runs/{id}` | The history the worker wrote, only for the caller's workflows |
| `health` | `/api/health/live` | Liveness for Docker |
| `mail` | (none) | Account emails through `@nestjs/mail` |

Each module follows the same layers: **controller** (HTTP: routes, OpenAPI description, validated input) → **service** (rules, errors) → **repository** (SQL with Drizzle, nothing else). A controller never touches the database, a repository never throws an HTTP error.

Cross-cutting concerns are applied once for every route:

| Concern | Where | Effect |
|---|---|---|
| Prefix and CORS | `app.setup.ts` | Every route is under `/api/v1` (except the health check). Only `WEB_URL` may call from a browser, with credentials |
| Request id and logs | `libs/shared/src/logger.ts` | Each request gets an `X-Request-Id`, written on every log line and returned. Secrets are redacted |
| Authentication | `auth/guards/auth.guard.ts` (`APP_GUARD`) | Every route needs `Authorization: Bearer <jwt>` unless it is `@Public()`. The JWT is checked without reading the database |
| Rate limiting | `common/guards/rate-limit.guard.ts` | Only on routes marked `@RateLimited()` (sign-in, registration): per IP and per email, `429` with `Retry-After` |
| Validation | `common/pipes/schema-validation.pipe.ts` (`APP_PIPE`) | Bodies and query strings are checked with Zod. Unknown fields are refused. `422 validation_failed` with one entry per problem |
| Errors | `common/filters/problem-details.filter.ts` (`APP_FILTER`) | Every error becomes `{ status, code, title, … }`. A `500` carries only a `traceId`; the full error is logged under it |
| API description | `openapi.ts` | Swagger UI at `/api/docs`, generated from the same Zod schemas |

### 3.4 Inside the worker

The worker is a NestJS application with no public route. Four clocks drive it (`worker.scheduler.ts`):

| Every | Component | Does |
|---|---|---|
| 1 second | `RunExecutor` + `RunQueue` | Claims pending runs, up to `WORKER_CONCURRENCY` at a time, and executes them with the engine |
| 10 seconds | `TriggerPoller` | Polls the trigger of every enabled workflow, and queues a run for each new event |
| 1 minute | `RunQueue.sweepStale` | Fails the runs left `running` for more than 30 minutes |
| 1 hour | `ExpiredRows` | Deletes expired `hook_events`, `oauth_flows`, `refresh_tokens` and email tokens |

A round still going when the next one is due makes that one skip: rounds never pile up.

## 4. Who writes what

Each table has one owner that creates its rows. Knowing it tells where to look when a value is wrong.

| Table | Written by | Read by |
|---|---|---|
| `users`, `user_credentials`, `identities` | API (`auth`, `users`) | API |
| `email_verification_tokens`, `refresh_tokens` | API (`auth`) | API. The worker deletes the expired ones |
| `workflows` | API (`workflows`) | API; worker (definition and owner, at execution) |
| `workflow_triggers` | API, in the same transaction as the workflow | Worker (which workflows to poll, with which params) |
| `hook_state` | Worker (cursor, `last_polled_at`) | Worker. The API **deletes** the row when the trigger changes or the workflow is disabled, so polling starts afresh |
| `hook_events` | Worker | Worker. Deleted after 7 days |
| `runs` | Worker (queue, claim, end) | API (`GET /runs`, last run of a workflow) |
| `node_runs` | Worker, one row as each node finishes | API (`GET /runs/{id}`) |
| `subscriptions` | API (`services`) | API |
| `connections` | API (OAuth callback). The worker updates the tokens on refresh, or sets `needs_reauth` | API (`blockedBy`, `GET /services`); worker (tokens) |
| `oauth_flows` | API (authorize, callback) | API. The worker deletes the expired ones |

`workflow_triggers` is a copy of the trigger node of a workflow (service, action, params). It exists so the worker can find "every enabled workflow whose trigger is `timer.schedule`" with an index, instead of reading every definition.

## 5. Flows

### 5.1 The life of a workflow

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant C as Client
  participant A as API
  participant DB as PostgreSQL
  participant W as Worker

  U->>C: Builds the workflow
  C->>A: POST /workflows {name, definition}
  A->>A: Validate against the catalogue
  A->>DB: INSERT workflows + workflow_triggers (one transaction, disabled)
  A-->>C: 201, with blockedBy
  U->>C: Turns it on
  C->>A: PATCH /workflows/{id} {enabled: true}
  A->>DB: Is every service it uses connected?
  alt A service is not connected
    A-->>C: 409 connection_required
  else All connected
    A->>DB: UPDATE workflows SET enabled = true
    A-->>C: 200
  end
  loop Every 10 seconds
    W->>DB: Poll the trigger, queue a run per new event
  end
  loop Every second
    W->>DB: Claim a pending run, execute it, record each node
  end
  C->>A: GET /runs?workflowId=…
  A->>DB: Runs of the caller's workflows
  A-->>C: History, newest first
```

A new workflow is **disabled**: it starts doing something only once the user turns it on, and only when every service it uses is connected. Disabling is always allowed.

### 5.2 Run states

A run is a row of `runs`. Its status only moves forward:

```mermaid
stateDiagram-v2
  [*] --> pending: the poller queues it (new event)
  pending --> running: a worker claims it (FOR UPDATE SKIP LOCKED)
  running --> succeeded: every node that ran succeeded
  running --> failed: a node failed, or the definition is not valid
  running --> failed: the sweeper, after 30 minutes
  succeeded --> [*]
  failed --> [*]
```

A run the sweeper failed stays failed, even if its worker finishes it after all. Each node of a run ends `succeeded`, `failed` or `skipped`; there is no `running` node, the run's own status says it.

### 5.3 Scheduling flow

How an event of a third party becomes a pending run. One transaction per workflow:

```mermaid
sequenceDiagram
  autonumber
  participant S as WorkerScheduler
  participant P as TriggerPoller
  participant DB as PostgreSQL
  participant R as ConnectorRegistry
  participant Q as RunQueue

  S->>P: pollAll() every 10 s
  P->>R: polledActions()
  P->>DB: Enabled workflows whose trigger is polled (workflow_triggers)
  loop Each workflow
    P->>DB: BEGIN, lock its hook_state row (SKIP LOCKED)
    alt Locked by another worker
      P-->>P: Skip it this round
    else Locked here
      P->>R: getPoller(service, action)
      P->>P: poller(params, cursor, now) returns events + new cursor
      loop Each event
        P->>DB: INSERT hook_events (workflow_id, event_key) ON CONFLICT DO NOTHING
        alt New key
          P->>Q: enqueue(workflow, payload) in the same transaction
        else Key already seen
          P-->>P: Nothing
        end
      end
      P->>DB: UPDATE hook_state SET cursor, last_polled_at
      P->>DB: COMMIT
    end
  end
```

What this gives:

- **All or nothing.** The events, their runs and the new cursor are committed together. A poller that throws, or a worker that dies in the middle, leaves the previous state; the next round does it again.
- **No duplicate.** Even when a round is replayed with an old cursor, `hook_events` refuses a key it already has.
- **No double polling.** Two workers never poll the same workflow at once: the second one skips the locked row.
- **Nothing in memory.** A restarted worker reads the cursor back and goes on from it (proven by `triggers.e2e-spec.ts`).

The poller is the connector's business: the Timer compares the clock with its cursor `{ lastFiredAt }`; a polled third-party Action would ask the service for what changed since its cursor. The scheduler doesn't know the difference ([connectors.md](connectors.md#contract)).

### 5.4 Execution flow

How a pending run is executed:

```mermaid
sequenceDiagram
  autonumber
  participant S as WorkerScheduler
  participant X as RunExecutor
  participant Q as RunQueue
  participant DB as PostgreSQL
  participant E as Engine (executeWorkflow)
  participant C as Connector
  participant T as ConnectionTokens

  S->>X: claimAvailable() every second
  X->>Q: claim()
  Q->>DB: UPDATE runs SET status = 'running' … FOR UPDATE SKIP LOCKED
  X->>Q: workflowOf(run): owner + definition as it is now
  X->>E: executeWorkflow(definition, triggerPayload, options)
  loop Each node, following the edges
    alt Trigger
      E->>E: Publish the payload under "trigger"
    else Condition
      E->>E: Evaluate, take the "then" or "else" edge
    else REAction
      E->>E: Render params ({{ … }})
      E->>C: handler(params, {accessToken, signal})
      opt The service uses OAuth
        C->>T: accessToken()
        T->>DB: Decrypt, then refresh with the provider if expired
      end
      C-->>E: outputs, or an error, or a 30 s timeout
    end
    E->>Q: onNodeFinished(node, seq)
    Q->>DB: INSERT node_runs
  end
  E->>Q: onNodeFinished for each skipped node
  E-->>X: RunResult {status, error?}
  X->>Q: finish(run, result)
  Q->>DB: UPDATE runs SET status, error_node_id, error_message, finished_at
```

The rules of the engine:

1. It starts at the trigger node and follows the edges. A condition has two edges, `then` and `else`; any other node has at most one.
2. Each node publishes its outputs under its id. A later node reads them with `{{ trigger.subject }}` or `{{ node_1.messageId }}`.
3. **The first node that fails stops the run.** The run is `failed` with that node's id and message.
4. A REAction that takes more than **30 seconds** fails with `Timed out after 30s`. Its pending requests are cancelled (the connector passes `signal` to `fetch`), so it can't act after its node failed.
5. Every node that didn't run is `skipped`: the other branch of a condition, the nodes after a failure.
6. Each node is written to `node_runs` **as soon as it finishes**, so `GET /runs/{id}` shows a run in progress.

The definition is read **when the run starts**, not when it was queued: an edit made in between applies to it.

### 5.5 How values flow between nodes

Take this workflow: every Monday at 8:00, send an email; if the email was sent, post its id on Discord.

```json
{
  "nodes": [
    { "id": "trigger", "type": "trigger", "service": "timer", "action": "schedule",
      "params": { "days": ["monday"], "time": "08:00", "timezone": "Europe/Paris" } },
    { "id": "mail", "type": "reaction", "service": "gmail", "reaction": "send_email",
      "params": { "to": "team@example.com", "subject": "Week of {{ trigger.date }}", "body": "Hello!" } },
    { "id": "check", "type": "condition", "left": "{{ mail.messageId }}", "operator": "is_not_empty" },
    { "id": "notify", "type": "reaction", "service": "discord", "reaction": "send_message",
      "params": { "webhookUrl": "https://discord.com/api/webhooks/…", "content": "Sent {{ mail.messageId }}" } }
  ],
  "edges": [
    { "from": "trigger", "to": "mail" },
    { "from": "mail", "to": "check" },
    { "from": "check", "to": "notify", "branch": "then" }
  ]
}
```

The context of the run grows node by node:

| After | Context |
|---|---|
| `trigger` | `{ trigger: { firedAt, date: "2026-12-14", time: "08:00", weekday: "monday" } }` |
| `mail` | adds `mail: { messageId, threadId }`. Its input was rendered to `subject: "Week of 2026-12-14"` |
| `check` | adds `check: { result: true }`, and the run takes the `then` edge |
| `notify` | adds `notify: { messageId }` |

The validator has already checked, when the workflow was saved, that `mail.messageId` exists in the outputs of `send_email` and that `mail` comes before `check`. At run time, a reference that has no value still fails its node, with the path of the missing value.

### 5.6 Life of an HTTP request

```mermaid
flowchart LR
  req([Request]) --> log["pino-http<br/>X-Request-Id"]
  log --> cors["CORS<br/>WEB_URL only"]
  cors --> guard["AuthGuard<br/>JWT or @Public()"]
  guard --> rate["RateLimitGuard<br/>if @RateLimited()"]
  rate --> pipe["SchemaValidationPipe<br/>Zod"]
  pipe --> ctrl[Controller]
  ctrl --> svc[Service]
  svc --> repo[Repository]
  repo --> db[(PostgreSQL)]
  svc -. "ApiError" .-> filter["ProblemDetailsFilter<br/>{status, code, title}"]
  ctrl --> res([Response])
  filter --> res
```

The user's id comes only from the verified JWT (`@CurrentUser()`), never from the body or the URL. Every repository query of a user's resource filters on it, which is what makes another user's resource a `404`.

### 5.7 Connecting a service

A REAction of Gmail acts in the account of the **workflow's owner**. The owner connects Gmail once, with OAuth 2.0 (authorization code with PKCE): the API stores the tokens encrypted in `connections`, and the worker asks `ConnectionTokens` for a working access token each time a node needs it. The whole flow, its security and the refresh are in [oauth.md](oauth.md).

What it means for the architecture:

- The API writes the connection; the worker only reads it and refreshes it.
- Both processes need the same `TOKEN_ENCRYPTION_KEY` and Google client.
- When access is lost (the user revoked it, the refresh token expired), the connection becomes `needs_reauth`; the node fails with `The service gmail is not connected, or needs a new consent`, and the workflow shows it in `blockedBy`.

## 6. Guarantees and failures

What happens when something goes wrong, and which part of the design handles it.

| Situation | What happens | Handled by |
|---|---|---|
| The worker crashes in the middle of a run | The run stays `running`. After 30 minutes, the sweeper fails it with `Worker stopped during the run`. The REAction that already ran isn't run again | `RunQueue.sweepStale` |
| The worker crashes in the middle of a poll | The transaction is rolled back: no event, no run, no cursor change. The next round redoes it | `TriggerPoller.poll` (one transaction) |
| The worker restarts | It reads the cursors back from `hook_state` and goes on. No event is lost or repeated | P2, P7 |
| The worker is stopped (`SIGTERM`) | It stops claiming at once, finishes the runs it holds, then closes. Pending runs wait for the next worker | `RunExecutor.beforeApplicationShutdown` |
| Two workers run at the same time | They never claim the same run, nor poll the same workflow | `FOR UPDATE SKIP LOCKED` on `runs` and `hook_state` |
| The same event is returned twice | Only the first one queues a run | Primary key of `hook_events` |
| A third party is slow | The node fails after 30 seconds and its requests are cancelled. The other runs go on | Engine timeout, `signal` |
| A third party answers an error | The node fails with a readable message; the run is `failed` with that node | The connector, the engine |
| The access token expired | It is refreshed before the call, transparently | `ConnectionTokens` |
| The user revoked the access | The connection becomes `needs_reauth`, the node fails, the workflow is `blockedBy` the service | `ConnectionTokens` |
| Google is down during a refresh | The node fails, but the connection is **not** marked lost | `ConnectionTokens` (only `invalid_grant` means lost) |
| The workflow is edited after a run was queued | The run uses the new definition | `RunQueue.workflowOf` reads it at start |
| The trigger is changed, or the workflow disabled | The cursor is deleted: polling starts afresh, and nothing that happened meanwhile fires | `WorkflowsRepository` deletes `hook_state` |
| The workflow is deleted | Its runs and its history go with it (`ON DELETE CASCADE`). A run in progress stops when it can't record its next node | Foreign keys |
| A stored definition can't be read | The run fails with `The workflow definition is not valid` without calling anything | `RunExecutor.execute` |
| The database is down | Requests answer `500` with a `traceId`. The worker's rounds fail, are logged, and are tried again on the next tick | `ProblemDetailsFilter`, `WorkerScheduler.once` |
| A bug in the API | The client gets `500 internal_error` and a `traceId`, nothing internal. The full error is in the logs under that id | `ProblemDetailsFilter` |

What the server does **not** guarantee: a REAction runs **at most once** per run, never retried. If its node fails after the third party acted (a timeout after the email left), the run is `failed` and is not repeated.

## 7. Extending the server

### Adding a service

1. **The connector**: a file in `libs/connectors/src/<service>/` exporting a `Connector` (its `serviceId`, its `auth` if it needs an account, its Action pollers, its REAction handlers). Follow [connectors.md](connectors.md#adding-a-connector).
2. **Register it** in the `CONNECTORS` list of `connector.registry.ts`.
3. **Describe it** in the catalogue (`catalog.data.ts`): names, params as JSON Schema, outputs. This is what clients show and what workflows are validated against.
4. **OAuth**, if needed: a provider in `libs/oauth` ([oauth.md](oauth.md)).
5. **Run the tests.** `catalog-connectors.spec.ts` fails until the catalogue and the connector match.

Nothing else changes: the validator, the API, the scheduler and the engine work from the catalogue and the registry.

### Adding an API feature

Create a module in `apps/api/src/modules/<name>/` with its controller, service, repository and Zod DTOs, then import it in `app.module.ts`. It is authenticated, validated, logged and documented in Swagger without anything more.

### Changing the queue

`RunQueue` is the only class that knows the queue is the `runs` table. Waking the worker with `LISTEN`/`NOTIFY`, or moving to another queue, changes only that class.

## 8. Deployment

`docker compose up` starts everything, in this order:

```mermaid
flowchart LR
  pg[("postgres<br/>healthy")] --> migrate["migrate<br/>drizzle migrations, then exits"]
  migrate --> api["api :8080"]
  migrate --> worker["worker"]
  mailpit["mailpit :8025"] --> api
  web["web :8081"]
```

- **`migrate`** applies the migrations of `server/drizzle/` and exits. The API and the worker start only once it succeeded, so they never run on an old schema.
- **`api`** and **`worker`** are two targets of the same `server/Dockerfile`, built from the same code.
- **Configuration** comes from environment variables, from the root `.env`. Each app validates its variables with Zod at startup and **refuses to start** when one is missing or wrong. The variables are listed in [`.env.example`](../.env.example) and in [worker.md](worker.md#configuration).

**Scaling.** Several workers can run side by side: `SKIP LOCKED` shares the runs and the polls between them. Several API instances can too, as the API keeps nothing in memory, except the rate-limit counters, which each instance counts on its own.

## 9. How the architecture is tested

The layers are tested where their logic is, from the fastest to the most complete:

| Layer | Tests | With |
|---|---|---|
| `libs/templating`, `libs/engine` | Rendering, references, every condition operator, branches, failures, timeouts, skipped nodes | Plain functions, no database |
| `libs/connectors` | Each Action and REAction | `fetch` replaced |
| `libs/oauth` | Encryption, refresh, `needs_reauth`, provider errors | A fake Google |
| Catalogue ↔ connectors | Every REAction and polled Action exists on both sides | `catalog-connectors.spec.ts` |
| `apps/api` (e2e) | Every route against a real database: auth, workflows, services, runs, CORS, health, the OpenAPI contract | `pnpm test:e2e`, database `hooked_test` |
| `apps/worker` (e2e) | The queue, the executor, the poller (deduplication, locking, restart), the sweeper, the cleanup | `pnpm test:e2e`, real connectors with `fetch` replaced |

The CI (`.github/workflows/ci.yml`) runs the lint, the typecheck, the build, the unit tests, then the e2e tests on a PostgreSQL service, on every pull request.

## 10. Limits and next steps

Known and accepted for the MVP:

| Limit | Consequence | Next step |
|---|---|---|
| Every Action is polled | An event is seen up to 10 seconds late | Webhooks (`POST /webhooks/github`, `POST /webhooks/outlook_mail`, [api.md, section 10](api.md#10-infrastructure)) |
| The executor polls the queue every second | Up to 1 second before a run starts | `LISTEN`/`NOTIFY`, inside `RunQueue` only |
| No retry | A failed run stays failed | A retry policy per REAction |
| A blocked workflow still polls | Its runs fail at the node of the disconnected service | Skip blocked workflows in the poller |
| No test run | The builder can't try a workflow on demand | `POST /workflows/{id}/test`; runs already have `test: false` |
| Rate limits are counted in memory | Each API instance counts on its own, and counters restart with it | A shared store if the API is scaled out |
| `/api/health/ready` isn't built | Only liveness is checked | A worker heartbeat to check |

## 11. Glossary

| Term | Meaning |
|---|---|
| **Action** | Something that happens in a service and can start a workflow ("new email", "every Monday at 8:00"). The trigger of a workflow is one Action |
| **REAction** | Something the server does in a service ("send an email") |
| **Workflow** | A graph of nodes: one trigger, REActions and conditions, linked by edges. Stored as JSON in `workflows.definition` |
| **Node** | One step of a workflow: `trigger`, `reaction` or `condition` |
| **Run** | One execution of a workflow, for one event. A row of `runs`, with one `node_runs` row per node |
| **Connector** | The code of one service: its pollers and handlers (`libs/connectors`) |
| **Catalogue** | The description of every service for the clients (`GET /catalog`), and the reference the validator checks against |
| **Poller** | The function that detects an Action: given params and a cursor, returns the new events and the next cursor |
| **Cursor** | What a poller remembers between two polls (for the Timer, the last time it fired). Stored in `hook_state` |
| **Event key** | The id of one occurrence of an Action. Never runs twice, thanks to `hook_events` |
| **Context** | The outputs of the nodes already run, by node id. What `{{ … }}` reads from |
| **Connection** | A user's link to a service that needs an account, with its encrypted tokens |
| **`blockedBy`** | The services a workflow uses that the user hasn't connected: the workflow can't be enabled |
| **Sweeper** | The worker's job that fails runs stuck in `running` |
| **`SKIP LOCKED`** | PostgreSQL option: a row another transaction holds is skipped instead of waited for. What lets several workers share the work |
