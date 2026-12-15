# Worker

The worker (`server/apps/worker/`) runs workflows in the background, whether or not a client is open. The API never calls a third party inside a request: it only stores workflows, and the worker does the rest.

Where the worker fits among the other components is in [architecture.md](architecture.md). It does four things, each on its own clock (`worker.scheduler.ts`, with `@nestjs/schedule`):

| Every | What | Code |
|---|---|---|
| 1 second | Takes pending runs and executes them | `runs/run-executor.ts`, `runs/run-queue.ts` |
| 2 seconds | Reads the emails of the queued Outlook notifications, and dispatches them | `outlook/outlook-notifications.ts` |
| 10 seconds | Polls the triggers of enabled workflows, and queues a run for each new event | `triggers/trigger-poller.ts` |
| 1 minute | Fails the runs stuck in `running` | `runs/run-queue.ts` (`sweepStale`) |
| 1 minute | Keeps one Graph subscription per Outlook mailbox that needs one | `outlook/outlook-subscriptions.ts` |
| 1 hour | Deletes the rows nothing will read again | `cleanup/expired-rows.ts` |

A round still going when the next one is due makes that one skip, so rounds never pile up.

Besides the clocks, one worker holds the **Discord Gateway** connection: Discord pushes the events of the Discord Actions as they happen, and they become runs at once, without polling ([below](#pushed-actions-discord)). GitHub's events don't go through the worker: GitHub calls the API, which queues their runs the same way ([below](#pushed-actions-github)). Microsoft Graph calls the API for Outlook Mail, which only queues the notifications: the worker reads the emails and queues the runs ([below](#pushed-actions-outlook-mail)). Its slash commands are declared every minute, from the database (`discord/discord-commands.sync.ts`).

```mermaid
flowchart LR
  subgraph worker
    poller[Trigger poller<br/>every 10 s]
    executor[Run executor<br/>every 1 s]
    sweeper[Sweeper<br/>every 1 min]
    cleanup[Cleanup<br/>every 1 h]
  end
  poller -- "poll(params, cursor)" --> connectors[libs/connectors]
  poller -- "hook_events + pending run<br/>(one transaction)" --> runs[(runs)]
  executor -- "claim<br/>FOR UPDATE SKIP LOCKED" --> runs
  executor -- executeWorkflow --> engine[libs/engine]
  engine -- reaction handlers --> connectors
  executor -- "one row per node" --> nodeRuns[(node_runs)]
  sweeper -- "running > 30 min → failed" --> runs
  cleanup -- "delete expired rows" --> expired[(hook_events, oauth_flows,<br/>refresh_tokens, email tokens)]
```

## The queue is the `runs` table

A pending run is a job: there is no other queue (no Redis), as decided in [ADR 0001](adr/0001-backend-nestjs-typescript.md).

- **Queuing** inserts a `runs` row with `status = 'pending'` and the trigger's payload. Being an insert, it shares the transaction of what caused it, so an event is never recorded without its run, nor the reverse.
- **Claiming** takes the oldest pending run and marks it `running`, in one statement:

  ```sql
  UPDATE runs SET status = 'running', started_at = now()
  WHERE id = (SELECT id FROM runs WHERE status = 'pending'
              ORDER BY queued_at LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING id, workflow_id, trigger_payload;
  ```

  `SKIP LOCKED` makes two workers, or two claims of one worker, never take the same run.
- Each worker executes up to `WORKER_CONCURRENCY` runs at a time (4 by default).
- `RunQueue` is the only class that knows this. Waking the worker with `LISTEN`/`NOTIFY` instead of polling every second, or moving to another queue, would only change it.

## Executing a run

The executor loads the workflow's definition **as it is now** (an edit made after the run was queued applies to it), then runs it with `executeWorkflow` from `libs/engine`:

1. The trigger node publishes the payload under `trigger`.
2. Each REAction renders its `params` (`{{ … }}`, see [api.md, section 8](api.md#8-workflows)), calls its connector, and publishes its outputs under its node id. A connector of an OAuth service (Gmail) asks for the access token of the **workflow's owner** (`ConnectionTokens` from `libs/oauth`, refreshed when needed). When the owner has disconnected the service, or it needs a new consent, the node fails with `The service gmail is not connected, or needs a new consent`.
3. A condition evaluates to `{ result }` and the run follows its `then` or `else` edge.
4. The first node that fails stops the run: the run is `failed`, with `error_node_id` and `error_message`. A REAction that takes longer than 30 seconds fails with `Timed out after 30s`, and its requests still waiting are cancelled (the connector's `signal`), so it doesn't act after its node failed. Only the error's message is kept.
5. Every node that didn't run is `skipped`: the other branch, the nodes after a failure.

Each node is written to `node_runs` as soon as it finishes (`seq` is its position in the run), so `GET /runs/{id}` can show a run in progress. Skipped nodes come last and have no times. There is no `running` node status: the run's own `running` says it.

The engine (`libs/engine`) never touches the database: it returns what happened and announces each node through a callback. Writing is the worker's job. When that write fails (the database is unreachable), the run stops where it is and stays `running`; the sweeper fails it later. The REAction may already have run: it is never run again (no retry).

## Polling triggers

On each round, the poller takes every **enabled** workflow whose trigger has a poller (`workflow_triggers`), and for each one, in one transaction:

1. Locks its `hook_state` row (created on the first poll) with `SKIP LOCKED`: a workflow another worker is polling is skipped this round.
2. Calls the Action's poller with the trigger's `params` and the stored `cursor`.
3. Inserts each event into `hook_events`. Its primary key `(workflow_id, event_key)` makes an event already seen insert nothing; only new events queue a run.
4. Saves the new `cursor` and `last_polled_at`.

A poller that throws rolls the transaction back and is logged; the workflow is polled again on the next round.

The cursor starts afresh (the row is deleted) when the trigger changes (`PUT`) and when the workflow is disabled (`PATCH`). So a workflow enabled again doesn't fire for what happened while it was off.

### What survives a restart

Nothing about polling lives in the worker's memory: the cursor and `last_polled_at` are in `hook_state`, and the events already seen are in `hook_events`. A worker that stops and starts again, or another worker that takes over, reads them back and goes on from the saved cursor:

- an event already turned into a run is not run again, because its key is already in `hook_events`;
- the next event fires when it is due according to the saved cursor, not counted from when the worker started.

The cursor, the new events and their runs are saved in the same transaction: a worker that stops in the middle of a poll leaves the previous state untouched, and the next poll does that round again. Even with an outdated cursor (two workers, a replayed round), `hook_events` stops the duplicates.

The Actions and their cursors are described in [connectors.md](connectors.md#timer).

## Pushed Actions (Discord)

Discord's Actions are not polled: Discord sends every event of the servers the bot is in over its **Gateway**, a websocket the worker keeps open (`discord/discord-gateway.service.ts`, with `@discordjs/ws`, which handles the heartbeats, resuming and reconnecting).

```mermaid
flowchart LR
  discord[Discord Gateway] -- dispatch --> gateway[DiscordGateway<br/>one worker]
  gateway -- toPushEvents --> connectors[libs/connectors]
  gateway -- "PushEvent" --> dispatcher[EventDispatcher]
  dispatcher -- "may the owner watch the server?<br/>(their token, kept 5 min)" --> discordApi[Discord REST]
  dispatcher -- "hook_events + pending run<br/>(one transaction)" --> runs[(runs)]
  gateway -- "interaction answer<br/>(within 3 s)" --> discordApi
```

1. **One connection for all the workers.** The worker that takes a PostgreSQL advisory lock (`pg_try_advisory_lock`, on a connection of its own) connects; the others try again every 30 seconds, which only asks the database. A worker that dies loses its connection, so its lock, and another one takes over. With two connections, every event would arrive twice.
2. **Each dispatch becomes `PushEvent`s** (`toPushEvents`, see [connectors.md](connectors.md#discord)), scoped by server. The bot's own messages and reactions are dropped. Who is in which voice channel is kept in memory, filled from the servers' state at each new session, to tell joining from leaving.
3. **`EventDispatcher.dispatch`** (`server/libs/events/src/event-dispatcher.ts`, `@app/events`: the same for any service that pushes, in the worker and in the API) takes the enabled workflows whose trigger is a Discord Action listening to the event's type, in its server (`params.guildId`, case ignored). For each one whose filters match and whose owner may watch that server (`push.canWatch`, with the owner's token, kept 5 minutes; the owners of one event are checked together), it records the event in `hook_events` and queues a run, in one transaction. An event delivered twice (a resumed session replays the events it missed) has the same key, so it starts one run.
4. **Interactions** (slash commands, button clicks) are answered right after, as Discord wants within 3 seconds: a slash command gets the `replyText` of the workflow it started, seen only by the member who used it (or "No workflow handles this command here."); a button gets a silent acknowledgement. An interaction already seen is not answered again.

Discord does not keep events for later: what happens while no worker is connected (during a deployment) starts nothing, beyond what a resumed session replays.

**Slash commands.** A server's commands are the `command` of every enabled `slash_command` workflow of that server whose owner manages it. When the Gateway is ready, then every minute, `DiscordCommandSync` compares them with what it last declared, and replaces a server's commands (`PUT /applications/{app}/guilds/{guild}/commands`) only when they changed: a quiet minute costs one query and no call to Discord.

## Pushed Actions (GitHub)

GitHub calls a URL instead of keeping a connection open: the Hooked GitHub App sends the webhooks of every repository it is installed on to the **API**, `POST /api/v1/webhooks/github` ([api.md, section 10](api.md#10-infrastructure)). The API checks the signature, turns the delivery into a `PushEvent` scoped by repository (`toGitHubPushEvents`, see [connectors.md](connectors.md#github)), and calls the same `EventDispatcher`, which queues the runs; the worker claims and executes them like any other. The key is GitHub's delivery id, so a redelivery starts nothing. The API answers once the runs are queued: GitHub waits 10 seconds at most, so the owner checks have 5 seconds each, all at once.

```mermaid
flowchart LR
  github[GitHub] -- "POST /webhooks/github<br/>X-Hub-Signature-256" --> api[API]
  api -- toGitHubPushEvents --> connectors[libs/connectors]
  api -- PushEvent --> dispatcher[EventDispatcher]
  dispatcher -- "may the owner see the repository?<br/>(their token, kept 5 min)" --> githubApi[GitHub REST]
  dispatcher -- "hook_events + pending run<br/>(one transaction)" --> runs[(runs)]
  worker[Worker] -- claim --> runs
```

## Pushed Actions (Outlook Mail)

Microsoft Graph calls a URL when an email of a watched Inbox is created or updated (a [change notification](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks)): nothing asks Outlook what's new. A notification only names the email, and Graph wants an answer within 3 seconds, so the work is split between the API and the worker:

```mermaid
sequenceDiagram
  participant Graph as Microsoft Graph
  participant API
  participant DB as PostgreSQL
  participant W as Worker
  participant D as EventDispatcher

  Note over W,Graph: every minute, OutlookSubscriptions:<br/>subscribe, renew (3 days, renewed a day before), end
  Graph->>API: POST /webhooks/outlook_mail {subscriptionId, clientState, changeType, id}
  API->>DB: subscription by id, clientState checked
  API->>DB: push_notifications row
  API-->>Graph: 202
  W->>DB: every 2 s: notifications, FOR UPDATE SKIP LOCKED
  W->>Graph: GET /me/messages/{id}, with the owner's token
  W->>D: PushEvents, scope = owner's user id
  D->>DB: hook_events + pending run (one transaction)
  W->>DB: delete the notifications
```

1. **Subscribing** (`OutlookSubscriptions.reconcile`, every minute, by the worker holding a transaction-level advisory lock). An Outlook Mail connection that is `active`, and whose owner has an enabled workflow started by Outlook Mail, gets one Graph subscription on its Inbox (`created,updated`), for 3 days, with a random `clientState`: a `push_subscriptions` row (`service_id = outlook_mail`), Graph's id in `external_id` and the secret's SHA-256 in `secret_hash`. It is renewed when it ends within a day (or at once when Graph sends `reauthorizationRequired`), subscribed again when Graph no longer has it, and ended when no workflow needs it any more. A newly enabled workflow is watched within a minute. Without `OUTLOOK_NOTIFICATION_URL`, nothing is subscribed.
2. **Receiving** (the API, `POST /api/v1/webhooks/outlook_mail`, [api.md](api.md#10-infrastructure)). Graph first checks the URL with `?validationToken=`, answered as plain text. A notification naming a stored subscription must carry its `clientState`, or the whole delivery is refused (`401`). One naming an unknown subscription (its connection was deleted) is ignored with `202`, so Graph doesn't retry it. Change notifications become `push_notifications` rows (`payload`: `changeType`, `messageId`); lifecycle ones renew (`reauthorizationRequired`) or forget (`subscriptionRemoved`) the subscription, or are logged (`missed`).
3. **Reading** (`OutlookNotifications.drain`, every 2 seconds, through the generic `PushNotificationQueue`, `push/push-notification-queue.ts`). Up to 50 `outlook_mail` notifications, taken `FOR UPDATE SKIP LOCKED`; those of one email are grouped and read once (`GET /me/messages/{id}` with immutable ids). The email becomes `PushEvent`s ([connectors.md](connectors.md#outlook-mail)) with `scope` set to the owner's user id, and `EventDispatcher.dispatch` queues the runs of the owner's matching workflows only (`push.kind = 'owner'`). The rows are then deleted. An email deleted since, or an owner who must reconnect, drops the notification. Another failure retries it after 30 s, 1, 2, then 4 minutes, and gives up after 5 tries. Rows older than a day are dropped.

A worker that stops between dispatching and deleting reads the same notifications again; `hook_events` drops the duplicates. Graph retries a delivery the API didn't answer for up to 4 hours, so a short API outage loses nothing; a longer one, or notifications Graph drops, are lost.

## Stopping

On `SIGTERM` or `SIGINT`, the worker stops claiming runs at once, lets the runs it already claimed finish, then closes its database connection. Runs still `pending` stay for the next worker. A run can take up to 25 minutes (50 nodes of 30 seconds), so give the container enough time to stop (`stop_grace_period`) or expect the sweeper to fail what was cut off.

## Stuck runs

A worker that stops in the middle of a run (crash, deployment, or a shutdown cut short) leaves it `running`. Once a minute, any run `running` for more than 30 minutes is marked `failed` with `Worker stopped during the run`. 30 minutes is above the longest possible run (50 nodes of 30 seconds). A run the sweeper failed stays failed, even if its worker finishes it after all.

## Cleanup

Once an hour, the worker deletes:

| Table | Rows |
|---|---|
| `hook_events` | Older than 7 days (`HOOK_EVENT_RETENTION_DAYS`). A poller must not return an event older than that, see [connectors.md](connectors.md) |
| `oauth_flows` | Expired: a sign-in or a connection not finished in time |
| `login_codes` | Expired: a sign-in code the client never swapped for tokens |
| `refresh_tokens` | Whole families whose newest token has expired. Until then, the old tokens stay, so that one presented again still revokes its family |
| `email_verification_tokens` | Used or expired. Such a link gets the same answer as an unknown one |

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | (required) | The PostgreSQL database, shared with the API |
| `WORKER_CONCURRENCY` | `4` | Runs one worker executes at the same time |
| `WORKER_PORT` | `8082` | Port of the worker's HTTP endpoint (health check only) |
| `TOKEN_ENCRYPTION_KEY` | (required) | Decrypts the tokens of connected services. The same value as the API's |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | (required) | Refreshes Google access tokens. The same values as the API's ([oauth.md](oauth.md#setting-up-google)) |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | (required) | Refreshes Discord access tokens. The same values as the API's ([oauth.md](oauth.md#setting-up-discord)) |
| `DISCORD_BOT_TOKEN` | (required) | The Hooked bot: the Gateway connection and the Discord REActions act as it |
| `DISCORD_GATEWAY_ENABLED` | `true` | Whether this worker may hold the Gateway connection. The e2e tests set `false`: they call `DiscordGateway.handle` with fake dispatches |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT` | (required; tenant `common`) | Refreshes Microsoft access tokens. The same values as the API's ([oauth.md](oauth.md#setting-up-microsoft)) |
| `OUTLOOK_NOTIFICATION_URL` | (unset) | Where Graph sends the Outlook notifications: the API's `/api/v1/webhooks/outlook_mail` at a public HTTPS address. Unset (local development without a tunnel): no mailbox is subscribed, and the Outlook Mail Actions never start |

## Tests

- `libs/engine`: the engine and the condition operators, without database or network.
- `libs/connectors`: each connector, with `fetch` replaced.
- `apps/worker/test/*.e2e-spec.ts`: the queue, the executor, the poller and the sweeper on the test database (`pnpm test:e2e`), with the real connectors and `fetch` replaced.
  `triggers.e2e-spec.ts` covers the scheduling and the deduplication: one run per due event, no run twice for the same event (even with an old cursor), a worker restarted in the middle that picks up where it left off, a workflow locked by another worker, disabled workflows, a failing poller.
  `discord-events.e2e-spec.ts` covers pushed events: one run per matching workflow, none twice for the same event, other servers and types, disabled workflows, owners who don't manage the server or aren't connected, interaction answers, and declaring slash commands.
- `outlook-events.e2e-spec.ts` covers Outlook: one run per matching workflow of the mailbox's owner and none for other users, none twice for the same email (notified twice, or created then updated), `email_flagged` once, disabled workflows, deleted emails, disconnected owners, retries then giving up; and the subscriptions: only for owners with an enabled Outlook workflow, renewed before the end, subscribed again when Graph lost one, ended when no longer needed.
- `apps/api/test/outlook-webhooks.e2e-spec.ts` covers Graph's calls to the API: the validation token as plain text, notifications queued without calling Graph, unknown subscriptions ignored, a wrong `clientState` refused, bodies that aren't notifications, lifecycle events.
- `apps/api/test/github-webhooks.e2e-spec.ts` covers GitHub's deliveries through the API: one run per delivery, none for a redelivery, owners who can't see the repository, an event no Action listens to, bad signatures, a body that isn't JSON, a push larger than the JSON parser's limit, and a `ping`.

## Not covered yet

- `POST /workflows/{id}/test`. The API reads the runs the worker writes with `GET /runs` and `GET /runs/{runId}` ([api.md, section 9](api.md#9-runs)).
- Sharding the Gateway connection: one connection serves up to 2,500 servers.
- Retries: a failed run stays `failed`.
- Skipping blocked workflows: an enabled workflow whose service is not connected (`blockedBy`) still polls its trigger, and its runs fail at the node of that service.
