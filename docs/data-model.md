# Data model

Database: PostgreSQL. 17 tables, grouped in four stories.

| Story | Tables |
|---|---|
| Sign in to Hooked | `users`, `user_credentials`, `email_verification_tokens`, `identities`, `refresh_tokens` |
| Connect a service | `connections`, `subscriptions`, `oauth_flows`, `push_subscriptions` |
| Define an automation | `workflows`, `workflow_triggers` |
| Run it | `hook_state`, `hook_events`, `runs`, `node_runs`, `push_notifications` |

```mermaid
erDiagram
  users ||--o| user_credentials : has
  users ||--o{ email_verification_tokens : has
  users ||--o{ identities : has
  users ||--o{ refresh_tokens : has
  users ||--o{ login_codes : has
  users ||--o{ connections : has
  users ||--o{ subscriptions : has
  connections |o--o| subscriptions : used_by
  connections ||--o{ push_subscriptions : watched_by
  connections ||--o{ push_notifications : queues
  users |o--o{ oauth_flows : starts
  users ||--o{ workflows : owns
  workflows ||--|| workflow_triggers : has
  workflows ||--o| hook_state : has
  workflows ||--o{ hook_events : has
  workflows ||--o{ runs : has
  runs ||--o{ node_runs : has

  users {
    uuid id PK
    text email UK "unique on lower(email)"
    text locale
    timestamptz email_verified_at "null until confirmed"
  }
  user_credentials {
    uuid user_id PK
    text password_hash
  }
  email_verification_tokens {
    uuid id PK
    uuid user_id FK
    text token_hash UK
    timestamptz expires_at
    timestamptz used_at
  }
  identities {
    uuid id PK
    uuid user_id FK
    text provider
    text subject
  }
  refresh_tokens {
    uuid id PK
    uuid user_id FK
    uuid family_id
    text token_hash UK "SHA-256, hex"
  }
  login_codes {
    text code_hash PK "SHA-256, hex"
    uuid user_id FK
    text client
    timestamptz expires_at "60 seconds"
  }
  connections {
    uuid id PK
    uuid user_id FK
    text service_id
    text access_token_enc
    text key_id
    timestamptz connected_at "latest consent"
  }
  subscriptions {
    uuid id PK
    uuid user_id FK
    text service_id
    uuid connection_id FK
  }
  push_subscriptions {
    uuid id PK
    text service_id
    uuid connection_id FK
    text resource "unique per connection"
    text external_id "the service's, unique per service"
    text secret_hash "SHA-256, hex"
    jsonb cursor
    timestamptz expires_at
  }
  push_notifications {
    bigserial id PK
    text service_id
    uuid connection_id FK
    jsonb payload
    int attempts
    timestamptz not_before
  }
  oauth_flows {
    text state_hash PK "SHA-256, hex"
    text purpose
    text service_id "connect flows only"
    uuid user_id FK
    timestamptz expires_at
  }
  workflows {
    uuid id PK
    uuid user_id FK
    boolean enabled
    jsonb definition
  }
  workflow_triggers {
    uuid workflow_id PK
    text service_id
    text action_id
  }
  hook_state {
    uuid workflow_id PK
    jsonb cursor
  }
  hook_events {
    uuid workflow_id PK
    text event_key PK
  }
  runs {
    uuid id PK
    uuid workflow_id FK
    text status
    jsonb trigger_payload
  }
  node_runs {
    uuid run_id PK
    text node_id PK
    int seq
    text status
  }
```

Only the key columns are shown. The full definitions are in the Drizzle schema (`server/libs/database/src/schema/`) and the generated migrations (`server/drizzle/`).

## How to read it

| Symbol | Meaning |
|---|---|
| `PK` | Primary key, identifies the row |
| `FK` | Foreign key, points to another table |
| `UK` | Unique, no duplicates |
| `\|\|--o{` | One to many (one user has many workflows) |
| `\|\|--o\|` | One to zero or one (one user has at most one password) |

## Design choices

- **Identity and access are separate.** `identities` answers "who is this person" (OIDC) and holds no token. `connections` answers "what did the user allow Hooked to do on a service" (OAuth2) and holds encrypted tokens.
- **A workflow is a JSON document** (`workflows.definition`, nodes in execution order). Adding a service needs no migration. The server validates the JSON.
- **`workflow_triggers` is a derived copy** of the trigger, so hooks can search it with an index. It is written in the same transaction as the workflow.
- **`hook_events` prevents duplicates.** Inserting the same `(workflow_id, event_key)` twice fails, so an event never triggers twice. Keys are kept 7 days, then the worker deletes them, along with the other expired rows ([worker.md](worker.md#cleanup)).
- **Only standard PostgreSQL types.** No extension and no custom type. Emails are stored as `text` and kept unique without regard to case by a unique index on `lower(email)`; the server also saves them in lower case. Hashes are stored as `text`: a SHA-256 written in lower-case hexadecimal (64 characters).
- **An email is confirmed by a single-use token.** `email_verification_tokens` keeps the SHA-256 of the token sent by email, valid 24 hours. Using it sets `used_at` and `users.email_verified_at` in one statement, so it works once even under concurrent requests. A new token deletes the unused ones of the same user. Sign-in with a password requires `email_verified_at`.
- **An OAuth flow is bound to what it was started for.** A `connect` flow keeps its `service_id` (a CHECK makes it required for `connect` and absent for `login`), and the callback refuses a flow started for another service, even at the same provider: one service's consent must never connect another.
- **Pushed services with subscriptions share two tables.** Some services only push the events of an account after Hooked subscribes to it, with the owner's token, for a few days at a time (Microsoft Graph today; Google Calendar channels, Gmail watches or Twitch EventSub later). `push_subscriptions` keeps one row per subscription: the service's id of it (what its notifications name), the hash of the secret its notifications carry, when it ends, and a `cursor` for services that read changes from one. Some of these services also want an answer within seconds while handling a notification takes a call to them: the API stores it in `push_notifications` with a `payload` of the service's, and the worker handles and deletes it ([worker.md](worker.md#pushed-actions-outlook-mail)), a queue like `runs`. Both are keyed by `service_id`; deleting the connection deletes its rows. A new service of this kind needs no new table.
- **Tokens are never stored in clear text.** Third party tokens are encrypted (`*_enc`, with `key_id` to support key rotation). Session tokens and OAuth states are stored as hashes. No token appears in `runs`, `node_runs` or logs.

## Changing the schema

The schema is written in TypeScript with Drizzle ORM, one file per story, in `server/libs/database/src/schema/` (`auth.ts`, `connections.ts`, `workflows.ts`, `runs.ts`). drizzle-kit turns it into SQL migrations in `server/drizzle/`. The configuration is in `server/drizzle.config.ts` and reads `DATABASE_URL` from the root `.env`.

Commands, from `server/`:

| Command | What it does |
|---|---|
| `pnpm db:generate` | Compares the TypeScript schema with the last snapshot (`server/drizzle/meta/`) and writes the difference as a new numbered SQL file |
| `pnpm db:migrate` | Applies the migrations that the database has not run yet. Applied migrations are recorded in `drizzle.__drizzle_migrations` |

To change a table:

1. Edit the schema file.
2. Run `pnpm db:generate` and read the new SQL file.
3. Run `pnpm db:migrate`.
4. Commit the schema change, the new SQL file and `server/drizzle/meta/` together.

Rules:

- **Never edit or delete a migration that has been merged.** Other databases have already run it and would not see the change. Write a new migration instead.
- **Always commit `server/drizzle/meta/`.** Without it, the next `db:generate` starts again from zero.
- **Read the SQL before migrating.** When a column is renamed, drizzle-kit asks whether it is a rename or a drop followed by an add. A wrong answer deletes data.
- **Do not use `drizzle-kit push` on shared databases.** It changes the database without writing a migration, so nothing is recorded.

## Known limits

- No email confirmation at registration.
- No history of workflow versions: editing a workflow replaces its definition.
- No automatic retry: a failed run stays `failed`.
- A run executes the workflow's definition as it is when the worker takes the run, not when it was queued: an edit in between applies to it.
- One connection per service and per user.
