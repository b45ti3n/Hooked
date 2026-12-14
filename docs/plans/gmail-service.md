# Plan: a complete Gmail service, with pushed Actions

| | |
|---|---|
| Status | Draft, for review |
| Date | 2026-12-14 |
| Branch | `feat/gmail-service` |
| Decision | Gmail Actions are pushed: `users.watch` publishes to Cloud Pub/Sub, the worker reads it with a **streaming pull**. No Gmail polling. |
| Related | [ADR 0007](../adr/0007-pushed-actions-gateway-and-webhooks.md), [connectors.md](../connectors.md), [worker.md](../worker.md), [oauth.md](../oauth.md) |

## 1. Goal

Gmail today has two REActions (`send_email`, `reply_to_email`) and no Action. After this work it has:

- **Actions** (pushed, `detection: 'webhook'`): `new_email`, `email_sent`, `email_starred`, `email_labeled`, `email_trashed`.
- **REActions**: the two existing ones, plus `forward_email`, `create_draft`, `add_label`, `remove_label`, `mark_as_read`, `mark_as_unread`, `star_email`, `archive_email`, `trash_email`, `create_label`.
- **Options**: `labels` (the user's labels, for `x-options`).

## 2. How an email becomes a run

```mermaid
sequenceDiagram
  participant Gmail
  participant PubSub as Cloud Pub/Sub<br/>(topic + pull subscription)
  participant Sub as GmailPubSubSubscriber<br/>(every worker)
  participant Sync as GmailMailboxSync
  participant DB as PostgreSQL
  participant D as EventDispatcher

  Note over Gmail,PubSub: once a day per mailbox, GmailWatches calls users.watch(topic)
  Gmail->>PubSub: {emailAddress, historyId}
  PubSub-->>Sub: streaming pull (gRPC)
  Sub->>Sync: handleNotification(emailAddress, historyId)
  Sync->>DB: gmail_watches rows of that address, FOR UPDATE
  Sync->>Gmail: history.list(startHistoryId = stored), with the owner's token
  Sync->>Gmail: messages.get for each added or relabelled message
  Sync->>D: PushEvents, scope = owner's user id
  D->>DB: hook_events + pending run (one transaction)
  Sync->>DB: history_id = response historyId
  Sub-->>PubSub: ack
```

1. **Watching.** For every Gmail connection whose owner has at least one enabled workflow with a Gmail trigger, the worker calls `users.watch` with the AREA topic, and calls it again every 24 hours. A watch lasts 7 days. Mailboxes nobody listens to any more get `users.stop`, and their row is deleted.
2. **Receiving.** Every worker opens a streaming pull on the same subscription. Pub/Sub spreads the messages across them, so no leader lock is needed, unlike the Discord Gateway. Pub/Sub keeps unacked messages for 7 days, so a notification that arrives during a deployment is delivered after it.
3. **Syncing.** A notification only says "this mailbox changed up to `historyId`". The worker reads `history.list` from the stored `history_id`, fetches the messages concerned, turns them into `PushEvent`s, dispatches them, then stores the new `history_id`. Notifications can arrive late, out of order or merged; reading from the stored cursor covers all of these.
4. **Dispatching.** This reuses the `EventDispatcher` and its `hook_events` deduplication. A redelivered notification, or two workers syncing the same range, produce the same keys and start nothing twice.

The only timer is the watch reconciliation (§6.2). It reads the database every minute and calls Gmail at most once a day per mailbox. Gmail is never asked what's new.

## 3. Contract change: owner-scoped push sources

Discord and GitHub route an event by a trigger param (`guildId`, `repo`) and check that the owner may watch it (`canWatch`). A Gmail mailbox belongs to one AREA user, the owner of the connection. There's nothing to choose in a param and nothing to check: the events were read with the owner's own token.

`PushSource` becomes a union:

```ts
// libs/connectors/src/connector.types.ts
export type PushSource =
  | {
      /** Shared scopes (a Discord server, a GitHub repository): routed by a trigger param. */
      kind: 'param';
      scopeParam: string;
      canWatch(scope: string, context: OwnerContext, access?: string): Promise<boolean>;
    }
  | {
      /** The owner's own account (a Gmail mailbox): `PushEvent.scope` is the owner's user id. */
      kind: 'owner';
    };
```

- `discord.connector.ts`, `github.connector.ts`: add `kind: 'param'`.
- `libs/events/src/event-dispatcher.ts`: for `kind: 'owner'`, filter candidates with `eq(workflows.userId, event.scope)` instead of the `params ->> scopeParam` comparison, and skip `canWatch`. Everything else stays the same (listener match, `hook_events`, `enqueueRun`).
- `catalog-connectors.spec.ts`: the "routes by a param every pushed Action has" test only applies to `kind: 'param'`.
- `ActionListener.access` stays meaningful only for `kind: 'param'`. Document that.

## 4. Scopes

`users.watch` and `history.list` work with `gmail.readonly`, but the new REActions (labels, read state, archive, trash, drafts) need **`gmail.modify`**. It also covers reading and sending, so:

```ts
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.modify'];
```

- `docs/oauth.md` "Data access": replace `gmail.readonly` and `gmail.send` with `gmail.modify`.
- **Existing connections** were granted `readonly` + `send` and would get a 403 on the new REActions. Migration `0008` sets `status = 'needs_reauth'` on every `connections` row with `service_id = 'gmail'`, so the clients show "reconnect". (Decision needed, see §11.)
- `gmailFetch` turns a 403 `insufficientPermissions` into `Reconnect Gmail to allow this action`, as a safety net.

## 5. Database

Migration `0007_gmail_watches.sql` (generated with drizzle-kit from `libs/database/src/schema/connections.ts`):

```ts
export const gmailWatches = pgTable(
  'gmail_watches',
  {
    connectionId: uuid('connection_id')
      .primaryKey()
      .references(() => connections.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** From users.getProfile, lower case: what Pub/Sub notifications name. */
    emailAddress: text('email_address').notNull(),
    /** Gmail history ids are uint64: kept as text, compared as numeric. */
    historyId: text('history_id').notNull(),
    watchExpiresAt: timestamp('watch_expires_at', { withTimezone: true }).notNull(),
    watchedAt: timestamp('watched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('gmail_watches_email_idx').on(t.emailAddress)],
);
```

- The email isn't unique: two AREA users can connect the same Gmail account, and each gets its own row and cursor.
- Deleting a connection deletes its row, so a disconnected mailbox's late notifications find no row and are acked.
- `docs/data-model.md`: add the table.

## 6. Code

### 6.1 Connector (`libs/connectors/src/gmail/`): no database, as the contract requires

Split the current single file the way Discord and GitHub are split:

| File | What |
|---|---|
| `gmail.connector.ts` | Assembles `gmailConnector`: `auth`, `reactions`, `listeners`, `push: { kind: 'owner' }`, `options` |
| `gmail.api.ts` | `gmailFetch` (moved), id checks (`toMessageId`, new `toLabelId`: `^[A-Za-z0-9_-]{1,64}$`), error mapping |
| `gmail.mime.ts` | `buildMessage`, `encodeHeader`, `toHeaderValue` (moved), plus parsing a `format=full` message: headers, text body (`text/plain`, or `text/html` stripped), attachment names |
| `gmail.reactions.ts` | All REActions (§7.2) |
| `gmail.watch.ts` | `watchMailbox(topic, ctx)` → `{ historyId, expiration }`, `stopMailbox(ctx)`, `getProfile(ctx)` → `{ emailAddress, historyId }` |
| `gmail.history.ts` | `readHistory(startHistoryId, ctx)`: pages through `history.list` (`historyTypes=messageAdded,labelAdded,labelRemoved`), fetches each message concerned once (`messages.get?format=full`), returns `{ events: PushEvent[], historyId }`, or throws `HistoryExpiredError` on 404 |
| `gmail.events.ts` | The `PushEvent` types and the pure mapping from a history record + message to `PushEvent`s |
| `gmail.actions.ts` | The listeners (§7.1) |
| `gmail.options.ts` | `labels`: `users.labels.list`, system labels first (`INBOX`, `STARRED`, `IMPORTANT`, `SENT`, `SPAM`, `TRASH`), then user labels by name |

`PushEvent` types (`GMAIL_EVENTS`):

| Type | From | Key | `data` |
|---|---|---|---|
| `message_added` | `messagesAdded` | `added:<messageId>` | message summary (below) |
| `labels_added` | `labelsAdded` | `label+:<messageId>:<labelId>:<history record id>` (one event per label) | summary + `labelId` |
| `labels_removed` | `labelsRemoved` | `label-:<messageId>:<labelId>:<history record id>` | summary + `labelId` |

Message summary: `messageId`, `threadId`, `from` (raw header), `fromName`, `fromAddress`, `to`, `cc`, `subject`, `snippet`, `body` (truncated to 20,000 characters), `date` (ISO, from `internalDate`), `labelIds` (array, used by the filters), `labels` (comma-joined, for templates), `hasAttachments`, `attachmentNames` (comma-joined), `url` (`https://mail.google.com/mail/?authuser=<email>#all/<messageId>`).

`scope` is the owner's user id. The worker sets it, because the connector doesn't know user ids: `readHistory` returns events with `scope: ''` and the worker fills it in.

Safeguards in `readHistory`:
- A message deleted between the notification and `messages.get` (404) is skipped.
- Messages whose `internalDate` is older than 7 days are skipped, the same rule as pollers (`hook_events` retention). This prevents a flood after long downtime.
- At most 500 messages per sync. Past that, return the cursor reached so far: the next notification, or the next reconciliation, continues from it.
- Every request gets `ctx.signal` (60 s for a whole sync).

### 6.2 Worker (`apps/worker/src/gmail/`)

| File | What |
|---|---|
| `gmail-watches.ts` | `GmailWatches.reconcile()`: the watch lifecycle, run every minute by `WorkerScheduler` (`@Interval(GMAIL_WATCH_INTERVAL_MS)`, through `once('gmail-watch', …)`) |
| `gmail-mailbox-sync.ts` | `GmailMailboxSync.handleNotification({ emailAddress, historyId })`: the cursor, the history, the dispatch |
| `gmail-pubsub.subscriber.ts` | `GmailPubSubSubscriber`: opens the streaming pull on bootstrap and closes it on shutdown, decodes and validates messages (zod), calls the sync, acks or nacks |

**`GmailWatches.reconcile()`**, in one query plus calls only where needed:
1. `wanted` = active `gmail` connections whose user has an enabled workflow with `workflow_triggers.service_id = 'gmail'`.
2. Wanted with no row: `getProfile` + `watchMailbox`, then insert a row with `history_id` = the watch's `historyId`. That is the baseline: nothing earlier fires.
3. Wanted with `watched_at < now() - 24 h`: `watchMailbox` again, updating `watch_expires_at` and `watched_at`, but **not** `history_id`.
4. Rows no longer wanted (no enabled workflow, or a connection that isn't `active`): best-effort `stopMailbox`, then delete the row. Re-enabling later starts from a new baseline, matching how `hook_state` is reset for polled triggers.
5. `ConnectionRequiredError` skips that connection (`ConnectionTokens` already marks it `needs_reauth`). Other errors are logged, and the connection is retried on the next round.
6. Rows are taken `FOR UPDATE SKIP LOCKED`, so two workers never watch the same mailbox in the same round.

A newly enabled workflow is therefore watched within a minute. That's acceptable; the API could later `NOTIFY` the worker to cut the delay.

**`GmailMailboxSync.handleNotification`**:
1. Select the `gmail_watches` rows with that `email_address`. None means ack and return.
2. For each row, in a transaction: `SELECT … FOR UPDATE` (waits, so the same mailbox is never synced twice at the same time). If `history_id::numeric >= notification.historyId`, an earlier sync already covered it, so stop.
3. `readHistory(row.historyId, { accessToken: () => tokens.getAccessToken(row.userId, 'gmail'), signal })`.
4. For each event, set `scope = row.userId` and `await dispatcher.dispatch('gmail', event)`.
5. Update `history_id` to the returned one, then commit.
6. `HistoryExpiredError`: set `history_id` from `getProfile` and log a warning that changes were lost.
7. `ConnectionRequiredError`: commit nothing. The reconciliation removes the row.

If the process stops between dispatch and commit, the cursor isn't saved and the same range is read again; `hook_events` drops the duplicates.

**`GmailPubSubSubscriber`**:
- `@google-cloud/pubsub`, `subscription(name, { flowControl: { maxMessages: 10 } })`, with the credentials and project from config (not ADC files, so env is read only through `ConfigService`).
- Started only when `GMAIL_PUSH_ENABLED=true`, like `DISCORD_GATEWAY_ENABLED`.
- **Ack** after `handleNotification` resolves, and also for undecodable messages, unknown addresses and `ConnectionRequiredError`: retrying won't help.
- **Nack** on any other error. Pub/Sub redelivers with the subscription's retry policy; a dead-letter topic after 10 attempts is configured in GCP (§8).
- Logs `error` events of the stream; the client library reconnects by itself.

`worker.module.ts` adds the three providers. `test-worker.ts` exposes `gmailSync` and `gmailWatches`, and never starts the subscriber.

### 6.3 API

- `apps/api/src/modules/catalog/services/gmail.catalog.ts`: move Gmail out of `catalog.data.ts` the way Discord and GitHub were moved, then add the Actions and REActions below. Bump `CATALOG.version` to `1.2.0` and update the service description ("Reacts to and acts on emails of your Google account.").
- Nothing else: the API doesn't receive Gmail events.

## 7. Catalogue

### 7.1 Actions (all `detection: 'webhook'`, all outputs = the message summary minus `labelIds`)

An empty filter matches anything; text filters are "contains, case ignored".

| Action | Listens to | Params | Matches when |
|---|---|---|---|
| `new_email` | `message_added` | `from`, `to`, `subject`, `keyword` (subject, snippet or body), `label` (`x-options: labels`, default `INBOX`), `hasAttachment` (`any`/`yes`/`no`) | The message has `label`, and has neither `DRAFT` nor `SENT`. Excluding `SENT` keeps AREA's own `send_email` from triggering it (loop guard). `SPAM` and `TRASH` only match when they are the chosen label |
| `email_sent` | `message_added` | `to`, `subject` | `SENT` is among the message's labels |
| `email_starred` | `labels_added` | `from`, `subject` | `labelId = STARRED` |
| `email_labeled` | `labels_added` | `label` (required, `x-options: labels`), `from`, `subject` | `labelId = label` |
| `email_trashed` | `labels_added` | `from`, `subject` | `labelId = TRASH` |

`email_labeled` adds a `labelId` output and `labelName` (resolved by `readHistory` from `labels.list`, fetched once per sync when there are label events).

### 7.2 REActions

| REAction | Params | Gmail call | Outputs |
|---|---|---|---|
| `send_email` (exists) | `to`, `subject`, `body`, **new** optional `cc`, `bcc` | `messages.send` | `messageId`, `threadId` |
| `reply_to_email` (exists) | `messageId`, `body`, **new** `replyAll` (boolean) | `messages.get` + `messages.send` | `messageId`, `threadId` |
| `forward_email` | `messageId`, `to`, `note` | `messages.get?format=full` + `messages.send` (inline forward, original headers quoted) | `messageId`, `threadId` |
| `create_draft` | `to`, `subject`, `body` | `drafts.create` | `draftId`, `messageId` |
| `add_label` / `remove_label` | `messageId`, `labelId` (`x-options: labels`) | `messages.modify` | `messageId`, `labels` |
| `mark_as_read` / `mark_as_unread` | `messageId` | `messages.modify` (`UNREAD`) | `messageId` |
| `star_email` | `messageId` | `messages.modify` (`STARRED`) | `messageId` |
| `archive_email` | `messageId` | `messages.modify` (remove `INBOX`) | `messageId` |
| `trash_email` | `messageId` | `messages.trash` (never `delete`: that's permanent and needs the full-access scope) | `messageId` |
| `create_label` | `name` | `labels.create` (409 → return the existing one) | `labelId`, `name` |

As today, REAction params are plain strings with no pattern, so `{{ trigger.messageId }}` fits; the connector checks every id before it goes into a path, and refuses line breaks in every header value.

## 8. Configuration and Google Cloud setup

New worker env (`apps/worker/src/config/env.ts`, root `.env.example`, both `docker-compose.yml`):

| Variable | Default | Meaning |
|---|---|---|
| `GMAIL_PUSH_ENABLED` | `false` | Whether this worker watches mailboxes and pulls notifications. When `true`, the three below are required (zod `superRefine`) |
| `GMAIL_PUBSUB_TOPIC` | | `projects/<project>/topics/<topic>`: given to `users.watch` |
| `GMAIL_PUBSUB_SUBSCRIPTION` | | `projects/<project>/subscriptions/<sub>`: what the worker pulls |
| `GMAIL_PUBSUB_CREDENTIALS` | | The worker's service account key, as one-line JSON. A secret, like `DISCORD_BOT_TOKEN` |

`false` by default keeps `docker compose up` working for teammates without a GCP setup; their Gmail triggers then never fire, which `docs/worker.md` must say.

One-time setup, to add to `docs/oauth.md#setting-up-google`, in the same GCP project as the OAuth client:
1. Enable the **Cloud Pub/Sub API**.
2. Create the topic `area-gmail`. On it, grant **Pub/Sub Publisher** to `gmail-api-push@system.gserviceaccount.com`.
3. Create the subscription `area-gmail-worker` on it: **Pull**, ack deadline 60 s, retention 7 days, exponential retry 10 s–600 s, a dead-letter topic `area-gmail-dead` after 10 attempts.
4. Create a service account `area-worker`, grant it **Pub/Sub Subscriber** on the subscription, create a JSON key, and put it in `GMAIL_PUBSUB_CREDENTIALS`.

Local development uses the same real topic: Gmail can't publish to the Pub/Sub emulator. Each developer can get their own subscription, so two laptops don't steal each other's messages. This is the tunnel-free advantage of pull.

## 9. Tests

| Where | What |
|---|---|
| `libs/connectors/src/gmail/gmail.events.spec.ts` | History records + messages → `PushEvent`s: keys, one event per label, summary fields, body parsing (plain, HTML only, multipart, attachments) |
| `gmail.actions.spec.ts` | Each listener's filters, `new_email` ignoring `SENT`/`DRAFT`/`SPAM`, default `INBOX` |
| `gmail.history.spec.ts` (`fetch` mocked) | Paging, 404 → `HistoryExpiredError`, vanished message skipped, old messages skipped, 500 cap returns the partial cursor |
| `gmail.reactions.spec.ts` (replaces `gmail.connector.spec.ts`) | Each REAction's request, id checks, header injection refused, 403 scope message |
| `gmail.options.spec.ts` | Label ordering |
| `libs/events` (unit) and `discord-events.e2e-spec.ts` | Owner-scoped dispatch: only the owner's workflows, no `canWatch`. Discord still routes by param |
| `catalog-connectors.spec.ts` | Still green with the owner-scoped rule |
| `apps/worker/test/gmail-events.e2e-spec.ts` (new) | `handleNotification` with `fetch` mocked: one run per matching workflow, none twice (same notification twice, overlapping ranges), cursor already ahead does nothing, other users' workflows untouched, disabled workflows, disconnected owner, expired history resets the cursor, two AREA users on one address each get their run |
| `apps/worker/test/gmail-watches.e2e-spec.ts` (new) | Reconcile: watches only wanted mailboxes, sets the baseline, renews after 24 h without touching `history_id`, stops and deletes unwanted rows, skips `needs_reauth` |
| `env.spec.ts` | `GMAIL_PUSH_ENABLED=true` without the three variables is refused |

The subscriber itself is a thin adapter: it's tested by a unit test with a fake `Subscription` (ack on success or unknown address, nack on error), not against GCP.

## 10. Steps (one PR each, each green on its own)

1. **Owner-scoped push sources**: `PushSource` union, dispatcher branch, spec updates. No behaviour change.
2. **Gmail connector split + `gmail.modify` + new REActions + `labels` options**: catalogue entries for the REActions, migration `0008` (reauth), `oauth.md` scopes.
3. **`gmail_watches` table**: schema, migration `0007`, `data-model.md`.
4. **Connector push side**: `gmail.watch.ts`, `gmail.history.ts`, `gmail.events.ts`, `gmail.actions.ts`, catalogue Actions, `push: { kind: 'owner' }`.
5. **Worker**: `GmailWatches`, `GmailMailboxSync`, `GmailPubSubSubscriber`, scheduler entry, env, compose, `@google-cloud/pubsub` dependency, e2e tests.
6. **Docs**: `connectors.md` (Gmail section), `worker.md` ("Pushed Actions (Gmail)", configuration table, "what survives a restart"), `oauth.md` (Pub/Sub setup), `deployment.md` (secrets), and **ADR 0013 "Gmail Actions through Pub/Sub streaming pull"**, which records the options compared (push subscription to the API, IMAP IDLE, forwarding) and links to ADR 0007.
7. **Clients**: check that the web and mobile editors handle a pushed Action with no scope param and the `labels` options. They should, since both are generic, but verify.

Merging steps 2 and 3 is safe; steps 4–5 depend on 1 and 3.

## 11. Decisions for you

1. **Scope switch to `gmail.modify`**: it forces every user to reconnect Gmail once (migration `0008`). The alternative is to keep `readonly` + `send` and drop the label, read-state, archive, trash and draft REActions. Recommended: switch. The app is in Testing mode and few users are connected.
2. **`GMAIL_PUSH_ENABLED` defaults to `false`**: friendlier for local setups without GCP, but a forgotten flag in production means silent Gmail triggers. The alternative is `true` with required variables, like Discord. Recommended: `false` in `.env.example`, `true` set explicitly in `deploy/docker-compose.yml`.
3. **The 7-day / 500-message replay cap**: after a long outage, old emails won't start runs. Recommended as is.

## 12. Risks

- **Google verification**: `gmail.modify` is restricted, like `gmail.readonly` already is. Leaving Testing mode needs a CASA security assessment either way, so this doesn't change the situation.
- **Notifications are best effort**: Gmail may drop some. A missed notification is only recovered by the next one for that mailbox, which can be hours away on a quiet mailbox. If that matters, the reconciliation could also run `readHistory` for mailboxes with no notification in 6 hours. That is a catch-up safety net rather than the detection mechanism, but it is polling-shaped, so it is left out unless you want it.
- **Per-user quota** (15,000 units per user per minute): `history.list` costs 2 and `messages.get` 5. A burst of 500 messages costs about 2,500 units, well within it.
- **Loops**: `new_email` ignores `SENT`, so a workflow that emails its own address does not retrigger itself. `email_labeled` + `add_label` with the same label creates no new history record, so it can't loop either.
