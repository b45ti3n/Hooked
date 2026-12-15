# ADR 0007: Receive Discord and GitHub Actions as pushed events, not by polling

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-12 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [Worker: pushed Actions (Discord)](../worker.md#pushed-actions-discord), [Worker: pushed Actions (GitHub)](../worker.md#pushed-actions-github), [Connectors](../connectors.md) |
| Evidence | `apps/worker/test/discord-events.e2e-spec.ts`, `apps/api/test/github-webhooks.e2e-spec.ts`; PR [#136](https://github.com/b45ti3n/Area/pull/136), [#139](https://github.com/b45ti3n/Area/pull/139) |
| Related | [ADR 0003](0003-job-queue-in-postgresql.md) (the queue and `hook_events`), [ADR 0006](0006-oauth-provider-clients-and-token-encryption.md) (connections) |

## Context

The first trigger (the Timer) is polled: every 10 seconds the worker asks each Action's poller what is new since its cursor. That model does not fit Discord and GitHub:

- Discord's REST API can list a channel's recent messages, but offers no feed of reactions, member joins and leaves, voice changes or edits. Slash commands and button clicks only arrive pushed, and must be answered within 3 seconds.
- GitHub has many event types per repository; polling each repository of each user quickly hits the rate limit (5,000 requests per hour per user).

Both services offer push: Discord sends every event of the servers a bot is in over its **Gateway** (a WebSocket); GitHub sends **webhooks** for every repository a **GitHub App** is installed on.

## Decision drivers

1. Events arrive in seconds; interactions are answered within Discord's 3 seconds.
2. No duplicate run, the same guarantee as polled Actions.
3. Within the providers' rate limits, whatever the number of users.
4. One path from "an event happened" to "a run is queued" for every pushed service.
5. Works with several worker instances.
6. A user only triggers workflows on what they may see (their server, their repository).

## Considered options

1. **Push: one Discord Gateway connection in the worker, and a GitHub App sending webhooks to the API**
2. Poll the REST APIs, like the Timer
3. Discord: the full `discord.js` client instead of `@discordjs/ws` and `@discordjs/rest`
4. GitHub: an OAuth App, creating a webhook on each repository the user chooses

## Decision

**Discord and GitHub Actions are pushed. Both go through one `EventDispatcher` (`libs/events`), which records the event in `hook_events` and queues a run in one transaction.**

- **Discord.** One worker holds the Gateway connection, with `@discordjs/ws` (heartbeats, resume, reconnect). Which worker is decided by a PostgreSQL advisory lock (`pg_try_advisory_lock`): the others retry every 30 seconds, and take over when the holder dies. A single AREA bot, shared by all users, is added to a server by the user's OAuth consent. REST calls use `@discordjs/rest`.
- **GitHub.** One GitHub App: users authorize it (a user access token) and install it on their repositories. GitHub sends the webhooks to the API, `POST /api/v1/webhooks/github`, which checks the `X-Hub-Signature-256` HMAC with `GITHUB_WEBHOOK_SECRET` (constant-time comparison). The delivery id is the event key.
- **Permissions.** Before an event reaches a workflow, the owner's own token is used to check they may watch that server or repository (`push.canWatch`, cached 5 minutes).

### Why

- **Latency and interactions** (driver 1): the Gateway delivers in real time; slash commands can be answered in time.
- **Rate limits** (driver 3): one connection or one webhook endpoint serves every user. Polling grows with users × repositories.
- **Same guarantee as polling** (drivers 2, 4): the event key in `hook_events` stops a resumed Gateway session or a GitHub redelivery from starting a second run.
- **One Gateway connection** (driver 5): two connections would receive every event twice. The advisory lock needs no new infrastructure ([ADR 0003](0003-job-queue-in-postgresql.md)).
- **`@discordjs/ws` and `@discordjs/rest` rather than `discord.js`**: we need the raw dispatches and a few REST calls, not a cache of every guild and member in memory.
- **A GitHub App rather than an OAuth App**: one webhook configuration for every installation, fine-grained permissions chosen per repository by the user, and no webhook to create or clean up per repository.

## Consequences

### Positive

- Discord and GitHub workflows start within seconds; the Timer stays polled. Adding another pushed service means writing its `toPushEvents` and reusing the dispatcher.
- No new service: the lock and the deduplication are in PostgreSQL.

### Negative

- **Discord does not keep events**: what happens while no worker is connected (a deployment) starts nothing, beyond what a resumed session replays.
- **GitHub must reach the API**: production needs a public HTTPS URL; local development needs a forwarder (smee.io or a tunnel).
- **The webhook route calls GitHub during a request** (the owner checks), an exception to "a request never calls a third party" ([architecture.md, P1](../architecture.md#2-architectural-principles)). It is bounded: 5 seconds per check, within GitHub's 10-second limit.
- One shared bot token and one App: a leak of `DISCORD_BOT_TOKEN` controls the bot in every user's server. It lives only in the server's environment.
- Privileged Discord intents (members, message content) must stay enabled for the bot; a bot in more than 100 servers needs Discord's verification to keep them. One Gateway connection serves up to 2,500 servers before sharding.

### Neutral

- The API and the worker both produce runs; the worker still executes all of them.

## Confirmation

- `discord-events.e2e-spec.ts`: one run per matching workflow, none twice for the same event, other servers ignored, owners without permission ignored, interaction answers, slash command sync.
- `github-webhooks.e2e-spec.ts`: one run per delivery, none for a redelivery, bad signatures refused, owners who can't see the repository ignored.

## Pros and cons of the options

### Push: Gateway + GitHub App webhooks (chosen)

- Good: Real time; within rate limits at any scale; interactions possible.
- Bad: Lost Discord events during downtime; public URL needed for GitHub; one more long-lived connection to supervise.

### Polling REST APIs

- Good: Same model as the Timer; works without a public URL.
- Bad: Most Discord Actions have nothing to poll, and interactions can't be polled. GitHub rate limits grow with users and repositories.

### Full `discord.js` client

- Good: Higher-level API, caches, many examples.
- Bad: Keeps every guild and member in memory; more than the worker needs.

### GitHub OAuth App with per-repository webhooks

- Good: No App installation step.
- Bad: A webhook to create, track and delete on every repository; broad OAuth scopes instead of per-repository permissions.

## Revisit when

Write a new ADR that supersedes this one if lost Discord events during deployments become a user problem (then a dedicated, always-on Gateway process), if the bot passes 2,500 servers (sharding), or if a service offers both and polling proves more reliable.
