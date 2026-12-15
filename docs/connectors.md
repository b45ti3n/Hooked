# Connectors

A connector is the code behind one service of the [catalogue](api.md#6-catalogue). The catalogue describes what a service offers; the connector does it. The code is in `server/libs/connectors/`, shared by the API and the worker (`import { ConnectorRegistry } from '@app/connectors'`).

## Contract

Every connector has the same shape (`connector.types.ts`), so the worker can run any of them without knowing the service:

```ts
type ReactionHandler = (
  params: Record<string, unknown>,
  context: { accessToken(): Promise<string>; signal: AbortSignal },
) => Promise<Record<string, unknown>>;

type ActionPoller = (
  params: Record<string, unknown>,
  cursor: unknown,
  now: Date,
) => Promise<{ events: { key: string; payload: Record<string, unknown> }[]; cursor: unknown }>;

type PushEvent = { type: string; key: string; scope: string; data: Record<string, unknown> };

type ActionListener = {
  events: string[];                                       // the PushEvent types it listens to
  access?: string;                                        // what the owner needs in the scope, for canWatch: 'admin'
  match(params: Record<string, unknown>, event: PushEvent): { key: string; payload: Record<string, unknown> } | null;
};

type OwnerContext = { accessToken(): Promise<string>; signal: AbortSignal };

type Connector = {
  serviceId: string;                          // the service's id in the catalogue: 'discord'
  auth?: { provider: 'google' | 'discord' | 'github' | 'microsoft'; scopes: string[] }; // only for services connected with OAuth
  actions?: Record<string, ActionPoller>;     // one poller per polled Action id: { schedule: ... }
  listeners?: Record<string, ActionListener>; // one listener per pushed Action id: { new_message: ... }
  push?:                                      // present exactly when `listeners` is
    | {
        kind: 'param';                        // a shared scope a trigger names (a server, a repository)
        scopeParam: string;                   // the trigger param an event's `scope` must equal, case ignored: 'guildId'
        canWatch(scope: string, context: OwnerContext, access?: string): Promise<boolean>;
      }
    | { kind: 'owner' };                      // the owner's own account (a mailbox): `scope` is the owner's user id
  options?: Record<string, (query: Record<string, string>, context: OwnerContext) => Promise<{ value: string; label: string }[]>>;
  reactions: Record<string, ReactionHandler>; // one handler per REAction id: { send_message: ... }
};
```

| Part | Meaning |
|---|---|
| `serviceId` | Must match the `id` of a service in the catalogue |
| `auth` | Present when the user connects the service with OAuth 2.0 (catalogue `auth.type = oauth2`): the provider that issues the tokens, and the scopes the Actions and REActions need. The connection asks for these scopes and is refused when the user unticks one ([oauth.md](oauth.md)) |
| `reactions` | One handler per REAction of the service, under the REAction's `id` |
| Handler input | The node's `params`, as saved in the workflow and validated against the catalogue's JSON Schema, with every `{{ … }}` replaced by its value ([api.md, section 8](api.md#8-workflows)) |
| Handler context | `accessToken()`: a working access token of the workflow owner's connection to the node's service, refreshed when needed. Only connectors with `auth` call it. It throws `The service gmail is not connected, or needs a new consent` when the owner has no active connection, which fails the node |
| Handler signal | `signal`: aborted when the node times out (30 seconds). The handler passes it to every request (`fetch(url, { signal })`), so a request still waiting is cancelled and the REAction never acts in the service after its node failed |
| Handler output | The REAction's `outputs`, with the keys declared in the catalogue. Later nodes reference them: `{{ n2.messageId }}` |
| Handler failure | The handler throws. The node is marked as failed |
| `actions` | One poller per Action detected by polling, under the Action's `id` |
| Poller input | The trigger's `params`, the `cursor` the poller returned last time (`null` on the first poll after the workflow was enabled or its trigger changed), and the current time |
| Poller output | The new events and the cursor to keep. Each event has a `key`, unique for the workflow (the same key never starts two runs), and a `payload` with the Action's `outputs`, which becomes `trigger` in the run |
| Poller failure | The poller throws. Nothing is recorded, and the worker polls again on its next round |
| Event age | Keys are kept 7 days (see [worker.md](worker.md#cleanup)): a poller never returns an event older than that, or it would start a second run. Moving its `cursor` forward is enough |
| `listeners` | One listener per Action the service **pushes** (catalogue `detection: 'webhook'`): nothing is polled. Something outside the connector (the worker's Discord Gateway connection, the API's webhook route for GitHub) receives the service's events and turns them into `PushEvent`s. `key` is unique for the occurrence and stays the same when the service delivers it again; `scope` routes it, in lower case |
| Listener input | The trigger's `params` and an event of one of its `events` types in the workflow's scope: for `push.kind = 'param'`, `scope` equals `params[push.scopeParam]`, case ignored; for `push.kind = 'owner'`, `scope` is the id of the workflow's owner |
| Listener output | The trigger event, `key` and `payload` as for a poller, or `null` when the event doesn't pass the trigger's filters |
| `push.kind` | `param`: the events belong to a scope anyone could name in a trigger (a Discord server, a GitHub repository), so they are routed by `push.scopeParam` and checked with `push.canWatch`. `owner`: the events come from the owner's own account, read with their own token (an Outlook mailbox); whoever reads them sets `scope` to the owner's user id, and nothing needs checking. Its Actions need no scope param |
| `push.canWatch` | (`param` only) Whether the workflow's owner may watch a scope, asked with their connection, with the `access` the listener asks for (`undefined` for the service's default). Without it, naming someone else's scope (a Discord server id, a GitHub repository) in a trigger would read its events. The dispatcher keeps the answer 5 minutes |
| `options` | The choices of the catalogue's `x-options` params, read with the owner's connection: `GET /services/{serviceId}/options/{optionsId}` ([api.md, section 7](api.md#get-servicesserviceidoptionsoptionsid)). `query` holds the params named by `x-options-params`. Throws `OptionsQueryError` for a bad query (`422`), `PermissionDeniedError` when the owner lacks a permission (`403`) |
| App secrets | Secrets of Hooked itself, not of a user (the Discord bot token), come from the environment through `ConnectorsModule` (`CONNECTOR_SECRETS`) when the registry is built. A connector never reads `process.env` |

The catalogue and the connectors must agree: every Action and REAction of the catalogue has its code, and every poller, listener and handler has its catalogue entry; polled Actions have pollers and pushed ones listeners; every pushed Action of a `param` source requires its scope param; every `x-options` has its options provider; a service has `auth` exactly when the catalogue says `oauth2`, with the same provider. `catalog-connectors.spec.ts` (in `server/apps/api/src/modules/catalog/`) fails when they don't.

## Lifecycle

```mermaid
sequenceDiagram
  participant App as API / worker start
  participant Registry as ConnectorRegistry
  participant Worker
  participant Connector
  participant Service as Third-party service

  App->>Registry: 1. Registration: every connector, once
  Worker->>Registry: 2. Lookup: getReaction(node.service, node.reaction)
  Registry-->>Worker: the handler
  Worker->>Connector: 3. Run: handler(node.params, { accessToken })
  Connector->>Service: HTTP request
  Service-->>Connector: response
  Connector-->>Worker: outputs, or an error
```

1. **Registration.** When the app starts, `ConnectorRegistry` lists every connector once. Two connectors for the same service stop the app with an error.
2. **Lookup.** To run a REAction node, the worker asks the registry for the handler with the node's `service` and `reaction`. An unknown service or REAction is an error, not a silent skip.
3. **Run.** The worker renders the node's `params` (`renderParams` from `@app/templating`) and calls the handler with the result, and with `accessToken()` bound to the workflow's owner and the node's service (`ConnectionTokens.getAccessToken` from `@app/oauth`). A missing value fails the node before the handler is called. It saves the outputs in the node's run (`node_runs`), or marks the node as failed when the handler throws.

## Rules

- **A connector never reads or writes the database.** It gets everything as arguments, tokens included, and returns a result. The worker owns the database (runs, hook state, events). This keeps connectors small and testable without a database.
- **A connector checks its inputs before calling anything.** Params come from users.
- **Every request gets `context.signal`.** Without it, a request that outlives the timeout still goes through: the node says `failed` while the email was sent.
- **A connector only calls its own service.** When a URL comes from the user, it is checked against the service's hosts. This blocks server-side request forgery (SSRF): a user cannot make the server call an internal address.
- **An id that goes into a path is checked first.** A Discord id must be digits only: `../../users/@me` would change the request.
- **An app-wide credential only acts where the owner may.** The Discord bot is shared by every user, so every Discord node first checks, with the owner's own token, that they manage the server it acts in.
- **No line break in a value that goes into a header.** A templated value such as `{{ trigger.subject }}` comes from outside; a line break in an email header would start another header (`Bcc: …`). The connector refuses it.
- **No token or secret in errors or outputs.** Errors and outputs are stored in `node_runs` and shown to the user.

## Connectors

| Service | Auth | Actions | REActions | File |
|---|---|---|---|---|
| Timer | None | `schedule`, `every_n_minutes` | | `timer/timer.connector.ts` |
| Discord | OAuth 2.0 with Discord: `identify`, `guilds`, and the Hooked bot added to a server | `new_message`, `message_edited`, `message_deleted`, `reaction_added`, `reaction_removed`, `member_joined`, `member_left`, `slash_command`, `button_clicked`, `voice_joined`, `voice_left` (pushed) | `send_message`, `send_dm`, `edit_message`, `delete_message`, `pin_message`, `add_reaction`, `kick_member`, `ban_member`, `timeout_member` | `discord/` |
| GitHub | The Hooked GitHub App: a user access token, and the App installed on the repositories | `push`, `ref_created`, `ref_deleted`, `pull_request_opened`, `pull_request_closed`, `pull_request_merged`, `pull_request_updated`, `pull_request_labeled`, `review_requested`, `review_submitted`, `issue_opened`, `issue_closed`, `issue_reopened`, `issue_assigned`, `issue_labeled`, `new_comment`, `release_published`, `workflow_run_completed`, `repo_starred`, `repo_forked`, `deployment_status`, `dependabot_alert`, `code_scanning_alert`, `secret_scanning_alert`, `discussion_created` (pushed) | `create_issue`, `comment`, `close_issue`, `reopen_issue`, `add_labels`, `remove_label`, `assign`, `create_pull_request`, `merge_pull_request`, `request_review`, `create_branch`, `create_or_update_file`, `create_release`, `dispatch_workflow`, `repository_dispatch`, `create_repo`, `create_gist`, `fork_repo`, `star_repo`, `add_collaborator` | `github/` |
| Gmail | OAuth 2.0 with Google: `gmail.readonly`, `gmail.send` | | `send_email`, `reply_to_email` | `gmail/gmail.connector.ts` |
| Outlook | OAuth 2.0 with Microsoft: `Mail.ReadWrite`, `Mail.Send` | `new_email`, `email_flagged` (pushed) | `send_email`, `reply_to_email`, `forward_email`, `create_draft`, `move_email`, `delete_email`, `mark_as_read`, `mark_as_unread`, `flag_email` | `outlook/` |

### Timer

Built in: no third party. The worker polls both Actions every 10 seconds (see [worker.md](worker.md)); they decide from their cursor whether their time has come.

- **`schedule`**: starts at `time` on each of `days`, in `timezone`.
  - Params: `days` (one or more of `monday` … `sunday`), `time` (`HH:MM`), `timezone` (an IANA zone such as `Europe/Paris`, or `UTC`; the catalogue lists them all).
  - Outputs: `firedAt` (the scheduled time, ISO, UTC), and as read on a clock in `timezone`: `date` (`YYYY-MM-DD`), `time` (`HH:MM`), `weekday` (`monday` … `sunday`).
  - The first poll after the workflow is enabled only records the time: a time already past doesn't fire. When polls were missed (the worker was down), only the latest missed time fires, once. Daylight saving time follows the zone (computed with `croner`).
  - The event key is `firedAt`.
- **`every_n_minutes`**: starts every `minutes` (5 to 1440), counted from the first poll, then from the last start.
  - Outputs: `firedAt`, the time it started. Missed intervals start it once.

### Discord

Acts as the **Hooked bot**, a single Discord application shared by every user (`DISCORD_BOT_TOKEN`). The user connects Discord with OAuth (`POST /services/discord/connection/authorize`): the consent page also asks for `bot` and `applications.commands` with the bot's permissions, so it adds the bot to a server the user picks ([oauth.md](oauth.md#setting-up-discord)). Connecting again adds it to another server. The connection's own token (`guilds` scope) is used only to know which servers the owner manages.

The code is split by concern in `server/libs/connectors/src/discord/`:

| File | What |
|---|---|
| `discord.connector.ts` | Assembles the connector: `createDiscordConnector({ botToken })` |
| `discord.api.ts` | `discordFetch` (`https://discord.com/api/v10`, as the bot or the owner), and the checks of ids, text, reasons |
| `discord.permissions.ts` | The owner's servers and permissions (`GET /users/@me/guilds` with their token), `assertOwnerCan` |
| `discord.reactions.ts` | The REActions |
| `discord.events.ts` | Gateway dispatches to `PushEvent`s |
| `discord.actions.ts` | The listeners: the filters of each Action |
| `voice-states.ts` | Who is in which voice channel, to tell joining from leaving |
| `discord.options.ts` | The `guilds`, `channels` and `voice_channels` choices |
| `discord.bot.ts` | The Gateway intents, the bot's permissions, answering interactions, declaring slash commands |

**Who may act where.** The bot is in every user's servers, so each node checks first, with the owner's token, that the owner is the server's owner, an administrator, or has **Manage Server** in it. Kicking, banning and timing out also need **Kick Members**, **Ban Members** or **Timeout Members**. The channel-based REActions also read the channel with the bot and refuse one that is not in `guildId`. Pushed Actions get the same check from the worker before an event reaches a workflow (`push.canWatch`). A refusal is a `PermissionDeniedError`: `You must have the Manage Server permission in the Discord server …`.

**Actions**, all pushed by the Gateway (see [worker.md](worker.md#pushed-actions-discord)). Every one takes `guildId` (the server, `x-options: guilds`); an empty filter matches anything:

| Action | Params besides `guildId` | Outputs | Key |
|---|---|---|---|
| `new_message` | `channelId`, `keyword` (contained, case ignored), `authorId`, `ignoreBots` (default true: bots and webhooks left out) | `messageId`, `channelId`, `guildId`, `authorId`, `authorName`, `authorIsBot`, `content`, `createdAt`, `messageUrl` | `message:<id>` |
| `message_edited` | Same | Same, with the new `content`, and `editedAt` | `edit:<id>:<editedAt>` |
| `message_deleted` | `channelId` | `messageId`, `channelId`, `guildId`. The text is gone: Discord doesn't send it | `delete:<id>` |
| `reaction_added`, `reaction_removed` | `channelId`, `emoji` (Unicode, or `name:id`) | `messageId`, `channelId`, `guildId`, `userId`, `emoji` | Gateway session and sequence |
| `member_joined`, `member_left` | | `guildId`, `userId`, `username`, `isBot`, `at` | `join:<user>:<joinedAt>`; session and sequence |
| `slash_command` | `command` (`^[-_a-z0-9]{1,32}$`), `description`, `replyText` | `interactionId`, `guildId`, `channelId`, `userId`, `username`, `command`, `text` | `interaction:<id>` |
| `button_clicked` | `buttonId` | `interactionId`, `guildId`, `channelId`, `userId`, `username`, `messageId`, `buttonId` | `interaction:<id>` |
| `voice_joined`, `voice_left` | `voiceChannelId` (`x-options: voice_channels`) | `guildId`, `userId`, `username`, `channelId` | Session and sequence |

- The bot's own messages, reactions and voice moves start nothing, so a workflow that posts on `new_message` can't loop.
- `message_edited` ignores the updates Discord sends without an edit (a link preview being added).
- A member moving from one voice channel to another gives `voice_left` for the first and `voice_joined` for the second. Muting or deafening gives nothing.
- `slash_command` adds the command to the server (one optional `text` option), as long as an enabled workflow uses it. The member gets `replyText` (or `Workflow started.`) as a message only they see.
- `button_clicked` fires for the buttons `send_message` posts with `buttonLabel` and `buttonId`.

**REActions**, all as the bot. Ids (`guildId`, `channelId`, `messageId`, `userId`) are digits only. Outputs in brackets:

- **`send_message`** {`guildId`, `channelId`, `content`, `embedTitle`, `embedDescription`, `embedColor` (`#RRGGBB`), `embedUrl`, `replyToMessageId`, `buttonLabel` + `buttonId`}: posts text, an embed or both, optionally as a reply and with one button. Content or an embed title or description is required. `allowed_mentions` lets users and roles be pinged, never `@everyone` or `@here`, whatever a template puts in the text. [`messageId`, `channelId`]
- **`send_dm`** {`guildId`, `userId`, `content`, embed}: a private message to a member of the server (`GET /guilds/{g}/members/{u}` first; a non-member is refused). [`messageId`, `channelId`]
- **`edit_message`** {`guildId`, `channelId`, `messageId`, `content`}: replaces the text of a message the bot sent. [`messageId`]
- **`delete_message`**, **`pin_message`** {`guildId`, `channelId`, `messageId`, `reason`}. [`messageId`]
- **`add_reaction`** {`guildId`, `channelId`, `messageId`, `emoji`}: `👍`, `name:id` or `<:name:id>`, URL-encoded into the path. [`messageId`]
- **`kick_member`** {`guildId`, `userId`, `reason`}, **`ban_member`** {…, `deleteMessageHours` 0–168}, **`timeout_member`** {…, `minutes` 1–40320}. [`userId`, and `until` for a timeout]
- `reason` goes to the server's audit log (`X-Audit-Log-Reason`): one line, at most 512 characters.
- Fails with `Discord answered <status>: <Discord's message>` (for example `403: Missing Permissions` when the bot's role is too low), and with `The Discord bot is not configured` without `DISCORD_BOT_TOKEN`.

### GitHub

Through the **Hooked GitHub App**, one App shared by every user. The user connects GitHub with OAuth (`POST /services/github/connection/authorize`), which gives Hooked a user access token of the App, and installs the App on the repositories Hooked may use ([oauth.md](oauth.md#setting-up-github)). Every Action and REAction acts as the user, and GitHub only lets it do what **both** the user and the App may do, in the repositories the App is installed on. Public repositories can still be read, starred and forked without it.

The code is in `server/libs/connectors/src/github/`:

| File | What |
|---|---|
| `github.connector.ts` | Assembles the connector; `canAccessRepo`, the `push.canWatch` check |
| `github.api.ts` | `githubFetch` (`https://api.github.com`, as the user), and the checks of repositories, refs, paths and workflows |
| `github.events.ts` | Webhook deliveries to `PushEvent`s (`toGitHubPushEvents`) |
| `github.actions.ts` | The listeners: the filters of each Action |
| `github.reactions.ts` | The REActions |
| `github.options.ts` | The `repos` and `workflows` choices |

**How events arrive.** GitHub sends the webhooks of every installation of the App to one URL, `POST /api/v1/webhooks/github` ([api.md, section 10](api.md#10-infrastructure)). The API checks the signature, turns the delivery into at most one `PushEvent` scoped by repository (`owner/name` in lower case), and hands it to the same `EventDispatcher` as Discord's (`@app/events`), which records it and queues the runs. Nothing is polled. The key is `delivery:<X-GitHub-Delivery>`: a redelivery starts nothing.

**Who may watch what.** Before an event reaches a workflow, the dispatcher reads the owner's permissions on the repository with their own token (`GET /repos/{owner}/{repo}`; kept 5 minutes). Seeing the repository is enough, as on GitHub: no GitHub Action asks for more (a listener's `access` could ask for `write` or `admin`).

**No loops.** What Hooked itself made in a user's name (an issue, a pull request, a comment: GitHub marks it `performed_via_github_app`) starts nothing. Pushes, branches and releases carry no such mark (see [Not covered yet](#not-covered-yet)).

**Actions.** Every one takes `repo` (`owner/name`, `x-options: repos`), and every one outputs `repo`, `repoUrl` and `sender` (the login of who did it). An empty text filter matches anything, and text filters ignore case:

| Action | GitHub event | Filters besides `repo` | Outputs besides the common ones |
|---|---|---|---|
| `push` | `push` to `refs/heads/*`, not a deleted branch | `branch` | `ref`, `branch`, `before`, `after`, `forced`, `commitCount`, `headCommitId`, `headCommitMessage`, `headCommitUrl`, `headCommitAuthor`, `pusher`, `compareUrl` |
| `ref_created`, `ref_deleted` | `create`, `delete` | `refType` (`any`, `branch`, `tag`) | `refType`, `ref` |
| `pull_request_opened`, `pull_request_closed` (not merged), `pull_request_merged` | `pull_request` `opened`, `closed` | `baseBranch` | `number`, `title`, `body`, `url`, `author`, `baseBranch`, `headBranch`, `headSha`, `draft`; `mergedBy` and `mergeCommitSha` when merged |
| `pull_request_updated` | `pull_request` `synchronize`, `edited` | `baseBranch` | Same, and `change` (`commits` or `edited`) |
| `pull_request_labeled` | `pull_request` `labeled` | `label` | Same, and `label` |
| `review_requested` | `pull_request` `review_requested` | `reviewer` (login or team slug) | Same, and `reviewer`, `reviewerIsTeam` |
| `review_submitted` | `pull_request_review` `submitted` | `reviewState` (`any`, `approved`, `changes_requested`, `commented`) | Same, and `reviewer`, `reviewState`, `reviewBody`, `reviewUrl` |
| `issue_opened`, `issue_closed`, `issue_reopened` | `issues` | | `number`, `title`, `body`, `url`, `author`, `state`, `labels` (comma-separated); `stateReason` when closed |
| `issue_assigned`, `issue_labeled` | `issues` `assigned`, `labeled` | `assignee`, `label` | Same, and `assignee` or `label` |
| `new_comment` | `issue_comment` `created` | `on` (`any`, `issue`, `pull_request`), `keyword` | `number`, `title`, `isPullRequest`, `commentId`, `body`, `url`, `author` |
| `repo_starred` | `star` `created` | | `starredAt`, `stars` |
| `repo_forked` | `fork` | | `fork`, `forkUrl`, `forks` |
| `discussion_created` | `discussion` `created` | `category` | `number`, `title`, `body`, `url`, `author`, `category` |

There is no "watch" Action: GitHub's `watch` event fires when someone **stars** a repository, and subscribing to a repository's notifications sends no webhook at all.

**REActions**, all as the user. `repo` is `owner/name` (`x-options: repos`, any repository you can see for `star_repo`), and `number` is the number of an issue or a pull request, which share their numbers. Lists (`labels`, `assignees`, `reviewers`) are comma-separated. Outputs in brackets:

- **`create_issue`** {`title`, `body`, `labels`, `assignees`}, **`close_issue`** {`number`, `reason`: `completed` or `not_planned`}, **`reopen_issue`** {`number`}. [`number`, `url`, `state`]
- **`comment`** {`number`, `body`}: on an issue or a pull request. [`commentId`, `url`]
- **`add_labels`** {`number`, `labels`}, **`remove_label`** {`number`, `label`}. [`labels`: all of them after]
- **`assign`** {`number`, `assignees`}. [`assignees`]
- **`create_pull_request`** {`title`, `head`, `base` (default: the default branch), `body`, `draft`}. [`number`, `url`, `state`]
- **`merge_pull_request`** {`number`, `method`: `merge`, `squash` or `rebase`, `commitTitle`}. [`sha`, `merged`]
- **`request_review`** {`number`, `reviewers`, `teamReviewers`}: one of them at least. [`url`, `reviewers`]
- **`create_branch`** {`branch`, `from` (default: the default branch)}: at the last commit of `from`. [`branch`, `sha`, `url`]
- **`create_or_update_file`** {`path`, `content`, `message`, `branch`}: writes a whole text file of at most 1 MB in one commit, reading the current file first to replace it. [`created`, `commitSha`, `url`]
- **`create_repo`** {`name`, `description`, `org` (default: the user's account), `private` (default true), `autoInit` (default true)}. [`repo`, `url`, `cloneUrl`]
- **`star_repo`** {`repo`}. [`repo`]
- **`add_collaborator`** {`username`, `permission`: `pull`, `triage`, `push` (default), `maintain` or `admin`}: an invitation, which they accept. [`invited`: false when they already had access, `invitationUrl`]
- A repository, a branch or tag, a path and a login are checked before any call, then encoded into the URL segment by segment: `../../user` is refused.
- Fails with `GitHub answered <status>: <GitHub's message>` (`422: Validation Failed: A pull request already exists for …`), and `GitHub answered 401: the access token was refused`.

### Gmail

Acts in the workflow owner's Gmail account through the [Gmail API](https://developers.google.com/workspace/gmail/api/reference/rest), with their access token. The owner connects Gmail first (`POST /services/gmail/connection/authorize`); until then the workflow is blocked (`blockedBy`), and a run fails at the Gmail node.

- **`send_email`**: sends a plain text email from the connected account.
  - Params: `to` (one address, or several separated by commas), `subject`, `body`. `to` and `subject` must be one line.
  - Outputs: `messageId`, `threadId`.
  - The email is built as RFC 2822 text (`text/plain; charset=UTF-8`, body in base64, subject RFC 2047-encoded when not ASCII) and sent with `POST /users/me/messages/send`.
- **`reply_to_email`**: answers an email of the account, in its conversation.
  - Params: `messageId` (a Gmail message id, letters and digits), `body`.
  - Outputs: `messageId`, `threadId` of the reply.
  - Reads the original's headers first (`GET /users/me/messages/{id}?format=metadata`). Sends to its `Reply-To`, or its `From`. The subject becomes `Re: <subject>` unless it already starts with `Re:`. `In-Reply-To` and `References` point to the original, and the reply goes into the same `threadId`.
- Fails with `Gmail refused the access token` (401), `Gmail has no email with id …` (404 on the read), or `Gmail answered <status>`.

### Outlook

Acts in the workflow owner's mailbox through [Microsoft Graph](https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview), with their access token: a work, school or personal Microsoft account ([oauth.md](oauth.md#setting-up-microsoft)). The service id is `outlook`.

The code is in `server/libs/connectors/src/outlook/`:

| File | What |
|---|---|
| `outlook.connector.ts` | Assembles the connector: `auth`, `listeners`, `push: { kind: 'owner' }`, `options`, `reactions` |
| `outlook.api.ts` | `graphFetch` (the owner's token, `Prefer` header, Graph errors turned into messages), `toGraphId` |
| `outlook.events.ts` | `fetchMessage`, and `toOutlookPushEvents`: an email Graph notified about → `PushEvent`s |
| `outlook.subscriptions.ts` | Create, renew and delete a Graph subscription on the owner's Inbox |
| `outlook.actions.ts` | The listeners |
| `outlook.reactions.ts` | The REActions |
| `outlook.options.ts` | `folders`: the mailbox's top-level folders, by name |

**Ids.** Every request asks Graph for **immutable ids** (`Prefer: IdType="ImmutableId"`): an email keeps its id when it moves between folders, so `{{ trigger.messageId }}` still works after `move_email`, and a sent email keeps its draft's id. An id is checked (`[A-Za-z0-9_=+-]`) and encoded before it goes into a path.

**Actions** (pushed, see [worker.md](worker.md#pushed-actions-outlook)). Both watch the owner's Inbox; there is no mailbox to choose, so they have no required param. Text filters are "contains", case ignored, and an empty filter matches anything.

- **`new_email`**: an email arrived in the Inbox.
  - Params: `from` (address or name), `subject`, `keyword` (subject or body), `hasAttachment` (`any`, `yes`, `no`), `importance` (`any`, `low`, `normal`, `high`).
  - Outputs: `messageId`, `conversationId`, `subject`, `from`, `fromName`, `to`, `cc` (addresses separated by commas), `preview`, `body` (plain text, at most 20,000 characters), `receivedAt`, `importance`, `hasAttachments`, `isRead`, `categories`, `webLink`.
  - Key: `received:<id>`. Drafts don't start it, nor emails received more than 7 days ago (moved back into the Inbox), nor emails Hooked sent with `send_email` (they carry an `X-Hooked` header): a workflow that emails its own address doesn't start itself.
- **`email_flagged`**: an email of the Inbox is flagged for follow-up.
  - Params: `from`, `subject`. Outputs: the same, and `flagDueAt` (ISO, empty without a due date).
  - Key: `flagged:<id>`: once per email, however often a flagged email changes afterwards.

**REActions**:

- **`send_email`** {`to`, `cc`, `bcc` (addresses separated by commas, each `ada@example.com` or `Ada <ada@example.com>`), `subject`, `body` (plain text), `importance` (`low`, `normal`, `high`)}: creates a draft (`POST /me/messages`, with the `X-Hooked` header) and sends it (`POST /me/messages/{id}/send`), which gives back its id, unlike `sendMail`. [`messageId`, `conversationId`]
- **`reply_to_email`** {`messageId`, `body`, `replyAll` (default false)}: `createReply` (or `createReplyAll`) then `send`, in the email's conversation. [`messageId`, `conversationId`]
- **`forward_email`** {`messageId`, `to`, `comment`}: `createForward` then `send`, with the attachments. [`messageId`, `conversationId`]
- **`create_draft`** {`to` (optional), `cc`, `bcc`, `subject`, `body`, `importance`}: saved in Drafts. [`messageId`, `webLink`]
- **`move_email`** {`messageId`, `folder`: a folder id (`x-options: folders`) or a well-known name such as `archive`, `inbox`, `junkemail`}. [`messageId`]
- **`delete_email`** {`messageId`}: moves it to Deleted Items, where it can be restored; never a permanent delete. [`messageId`]
- **`mark_as_read`**, **`mark_as_unread`**, **`flag_email`** {`messageId`}: `PATCH /me/messages/{id}`. [`messageId`]
- Fails with `Outlook refused the access token` (401), `Outlook refused: reconnect Outlook to allow this action` (403), or `Outlook answered <status>: <Graph's message>`.

## Adding a connector

1. Write `<service>/<service>.connector.ts` in `server/libs/connectors/src/`, one folder per service: a `Connector` whose `serviceId` and REAction ids match the catalogue.
2. Add it to the list built in the `ConnectorRegistry` constructor (`connector.registry.ts`). A connector that needs an app secret is a factory (`createDiscordConnector({ botToken })`); the secret goes in `ConnectorSecrets` and `ConnectorsModule`.
3. Describe the service in the catalogue (`server/apps/api/src/modules/catalog/catalog.data.ts`) if it is not there yet, with its `icon` (a logo and a tile colour, in `catalog.icons.ts`): the clients draw it on the service and on its nodes. Logos are never drawn by hand: add the brand's icon from [selfh.st/icons](https://icon-sets.iconify.design/selfhst/) to `LOGOS` in `catalog.logos.spec.ts` and run `pnpm icons:generate`, which writes it into `catalog.logos.ts`.
4. For an OAuth service, set `auth` with its provider and scopes, and call `context.accessToken()` in the handlers. A new provider is added to `@app/oauth` (`OAuthProviders`).
5. For Actions the service pushes, add `listeners` and `push`, and something that receives the events and calls `EventDispatcher.dispatch(serviceId, event)` from `@app/events` (the worker's Discord Gateway connection, the API's webhook route, the worker's Outlook notification reader). Use `push: { kind: 'owner' }` when the events come from the owner's own account, read with their token: `scope` is then their user id. A service that pushes only after Hooked subscribes per account keeps its subscriptions in `push_subscriptions`, and when its webhook must answer fast, queues its notifications in `push_notifications` for a handler run by the worker's `PushNotificationQueue` (Outlook does both, see [worker.md](worker.md#pushed-actions-outlook)).
6. For a param that refers to something in the user's account (a channel, a folder), give it `x-options` (and `x-options-params` for the params it depends on) in the catalogue, and add the matching provider to the connector's `options`. The web builder then shows a list fed by `GET /services/{serviceId}/options/{optionsId}`: no frontend change, it reads all of this from the catalogue.
7. Write `<service>/<service>.connector.spec.ts` beside it (or one spec per file, as `discord/` does). Replace `fetch` with a mock (`vi.stubGlobal('fetch', ...)`): tests never call the real service.

## Not covered yet

- **GitHub loops through pushes, branches and releases.** What Hooked does in a user's name is marked on issues, pull requests and comments, never on commits, refs or releases: a workflow that writes a file on `push` to the same branch starts itself again.
- **GitHub deliveries missed while the API was down.** GitHub doesn't retry; they can be redelivered from the App's settings (**Advanced**), or with `POST /app/hook/deliveries/{id}/attempts`.
- **A user who revokes the App on GitHub.** The connection stays `active` until a call is refused; the `github_app_authorization` webhook could mark it `needs_reauth` at once.
- **Outlook: emails outside the Inbox.** The subscription watches the Inbox only: emails sorted into another folder by a rule, and sent emails, start nothing. `move_email` lists top-level folders only, though any folder id works.
- **Outlook: `email_flagged` after 7 days.** Its key is kept 7 days ([worker.md](worker.md#cleanup)): a flagged email that changes again after that (read, moved) starts it a second time.
- **Outlook: emails missed by Graph.** A notification Graph drops (`missed`) or sends while the API is down for more than 4 hours starts nothing; nothing catches up with the mailbox's history.
- **Gmail's `new_email` Action.** Gmail only has REActions: a Gmail trigger needs a poller on the account's history.
