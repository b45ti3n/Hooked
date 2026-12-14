# ADR 0003: Run the job queue and the trigger state in PostgreSQL, with no broker

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-10 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [Worker](../worker.md), [Core architecture](../architecture.md) |
| Evidence | [PostgreSQL spike](../../poc/database/postgreSQL/SPIKE_REPORT.md) (two workers, no duplicate); `apps/worker/test/*.e2e-spec.ts`; PR [#115](https://github.com/b45ti3n/Area/pull/115), [#121](https://github.com/b45ti3n/Area/pull/121) |
| Related | [ADR 0001](0001-backend-nestjs-typescript.md) (open point 3), [ADR 0002](0002-persistence-postgresql.md) |

## Context

Workflows run in the background, whether or not a client is open. The server is split in two NestJS apps ([ADR 0001](0001-backend-nestjs-typescript.md)): the **API** answers clients and never runs a workflow, the **worker** polls triggers and executes runs. They need a way to hand work to each other, and the worker needs to remember, between two polls, what it has already seen.

The subject requires that an event never triggers its workflow twice. Workers restart (deployments, crashes) and may run as several instances.

ADR 0001 left open which queue to use: raw SQL on a table, pg-boss, or BullMQ with Redis.

## Decision drivers

1. No duplicate run, even with two workers, a replayed poll or a restart.
2. An event and its run are recorded together, or not at all.
3. Nothing held in a process's memory: any worker can stop at any time and another picks up.
4. No extra service for the MVP.
5. A run's state and history are visible to the API with plain queries (`GET /runs`).
6. Easy to replace later if the load grows.

## Considered options

1. **A queue hand-written on the `runs` table, claimed with `FOR UPDATE SKIP LOCKED`**
2. pg-boss (a queue library on PostgreSQL)
3. BullMQ with Redis (`@nestjs/bullmq`)
4. A message broker (RabbitMQ)

## Decision

**The queue is the `runs` table. PostgreSQL is the only state the API and the worker share.**

- **Queuing** inserts a `runs` row with `status = 'pending'`, in the same transaction as what caused it (a new event in `hook_events`).
- **Claiming** is one statement: `UPDATE runs SET status = 'running' WHERE id = (SELECT … FOR UPDATE SKIP LOCKED LIMIT 1)`. Each worker runs up to `WORKER_CONCURRENCY` runs at a time.
- **Trigger cursors** live in `hook_state`, one row per workflow, locked with `SKIP LOCKED` while it is polled, so two workers never poll the same workflow.
- **Deduplication** is the primary key `(workflow_id, event_key)` of `hook_events`.
- **Clocks** come from `@nestjs/schedule` in the worker: claim every second, poll every 10 seconds, sweep stuck runs every minute, clean expired rows every hour.
- **`RunQueue` is the only class that knows the queue is a table.** Moving to another queue changes that class only.

### Why

- **One transaction covers the event, its run and the new cursor** (drivers 1, 2). With a queue outside PostgreSQL (Redis, RabbitMQ), "record the event" and "queue the run" are two systems: a crash between them loses or duplicates a run unless we add an outbox.
- **`SKIP LOCKED` already gives safe concurrent claims** (driver 1), proven by the PostgreSQL spike and the worker e2e tests.
- **The queue is the history** (driver 5). A run row is the job, its status and its record at once; the API reads it directly. With BullMQ or pg-boss, the run would be stored twice: once as a job, once as history.
- **No new service** (driver 4). Redis would be a second stateful service to run, secure and back up, for a load of a few users and a poll every few seconds.
- **pg-boss would work**, but it keeps jobs in its own tables. We would still need `runs` for the history and `hook_events` for deduplication, and we would need to keep both in sync. The hand-written queue is a few dozen lines in one class.

## Consequences

### Positive

- A worker that dies in the middle of a poll leaves nothing half done: the transaction rolls back and the next round redoes it.
- A restarted worker reads its cursors back from `hook_state` and goes on (proven by `triggers.e2e-spec.ts`).
- Several workers can run side by side without any configuration.
- Pushed events (Discord, GitHub, [ADR 0007](0007-pushed-actions-gateway-and-webhooks.md)) use the same path: `hook_events` + a pending run, in one transaction.

### Negative

- The executor polls the table every second: a run can wait up to one second before it starts.
- We wrote what a library gives for free: stuck-run sweeping (30 minutes), concurrency limits, graceful shutdown. Retries and back-off are not built: a failed run stays failed.
- The queue adds write load to the main database. At AREA's scale this is negligible.

### Neutral

- `LISTEN`/`NOTIFY` can remove the one-second delay; it changes only `RunQueue`.
- If the load grows past what one PostgreSQL serves, BullMQ with Redis replaces `RunQueue` without changing the framework.

## Confirmation

- `apps/worker/test/triggers.e2e-spec.ts`: one run per due event, none twice even with an old cursor, a worker restarted in the middle, a workflow locked by another worker.
- `apps/worker/test/runs.e2e-spec.ts`: two claims never take the same run, no more runs at once than the concurrency, no claim once shutdown has begun, the sweeper fails a run left `running` for 30 minutes.

## Pros and cons of the options

### Hand-written queue on `runs` (chosen)

- Good: Same transaction as the event; the job is the history; no new service.
- Good: Small and fully under our control, behind one class.
- Bad: Polling delay; retries, back-off and stuck-job handling written by us.

### pg-boss

- Good: On PostgreSQL, so no new service; retries, scheduling and expiry built in.
- Limit: Its own job tables, next to `runs` and `hook_events`: two records to keep in sync.
- Limit: One more dependency for what one SQL statement does.

### BullMQ with Redis

- Good: Mature, fast, retries and rate limits built in; first-party Nest module.
- Bad: A second stateful service; queuing is no longer in the event's transaction.
- Bad: The history still needs its own table.

### RabbitMQ

- Good: Real broker, routing, acknowledgements.
- Bad: Heaviest to run and learn; same transaction problem as Redis; nothing AREA needs at its scale.

## Revisit when

Write a new ADR that supersedes this one if measured queue latency or database load becomes a problem, or if retries with back-off become a requirement that is cheaper to get from a library than to write.
