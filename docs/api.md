# HTTP API

| | |
|---|---|
| Milestone | Plan |
| Status | Draft. Built routes are described in [`server/openapi.json`](../server/openapi.json), generated from the code |
| Last updated | 2026-12-11 |
| Related | [Data model](data-model.md), [Back-end technology selection](backend_technology_selection.md) |

This document is the contract between the server and the two clients. It lists every route, what it takes, what it returns and how it fails. The OpenAPI description served by the server (`/api/docs-json`, committed as `server/openapi.json`) must match it; when they disagree, one of them is fixed. Two tests hold the server to that description: `apps/api/src/openapi.spec.ts` fails when `server/openapi.json` is not the one the code generates (`pnpm openapi:generate` rewrites it), and the contract tests (`apps/api/test/*-contract.e2e-spec.ts`) fail when a response doesn't match it.

Sequence diagrams of the sign-in and service connection flows: [Hooked sign-in flows](https://claude.ai/artifact/MQrghkymH3tGMfQ2XQAwoZ).

## 1. Conventions

### Base URL

The web client and the API are served from two origins: the web client at `WEB_URL` (`http://localhost:8081` by default), the API at its own address (`http://localhost:8080` by default, `API_PORT`). On the API:

| Path | What |
|---|---|
| `/api/v1/...` | API, version 1 |
| `/api/docs` | Browsable documentation (Swagger UI) |
| `/api/docs-json` | OpenAPI description |
| `/api/health/...` | Health checks (not versioned) |

The web client calls the API with `credentials: 'include'`, so the API answers CORS requests from `WEB_URL` only, with `Access-Control-Allow-Credentials: true`; any other origin gets no `Access-Control-Allow-Origin` and the browser blocks the response. The two origins must stay on the same site (same registrable domain, the port doesn't count), otherwise the browser doesn't send the `SameSite=Strict` refresh cookie.

The mobile client calls `<server address>/api/v1/...`, where the server address is compiled into the app (`MOBILE_SERVER_URL` in `.env`). CORS doesn't apply to it.

### Format

- JSON bodies, `camelCase` fields.
- Ids are UUIDs, except catalogue ids (`gmail`, `new_email`) and node ids inside a workflow (`node_1`).
- Dates are ISO 8601 in UTC: `2026-12-07T13:27:25Z`.

### Authentication

| Token | Lifetime | Where it travels |
|---|---|---|
| Access token (JWT) | 15 min | `Authorization: Bearer <token>` on every authenticated request |
| Refresh token (random, stored hashed) | 30 days, rotated on every use | Web: `httpOnly`, `Secure`, `SameSite=Strict` cookie `area_refresh`, `Path=/api/v1/auth`. Mobile: response and request body |

The client says which one it is (`"client": "web"` or `"mobile"`) when it signs in. The server stores it in `refresh_tokens.client` and decides from it whether to set the cookie or return the token in the body.

Routes marked **Public** in the tables need no token. All others return `401 unauthenticated` without a valid access token.

### Language

Clients send `Accept-Language` (`en` or `fr`). It sets the language of the catalogue's names and descriptions. Other server messages are not translated: the clients translate the error `code` (see below). Emails use `users.locale`.

### Errors

Every error is `application/problem+json` (RFC 9457) with a stable `code`. Clients show a translated message chosen by `code`, never `title` or `detail`, which are in English and meant for developers.

```json
{
  "status": 409,
  "code": "service_in_use",
  "title": "Service is used by workflows",
  "detail": "2 workflows use gmail.",
  "workflowIds": ["4b0c…", "9e12…"]
}
```

Validation errors (`422`) add an `errors` list, one entry per problem, with a JSON Pointer to the field:

```json
{
  "status": 422,
  "code": "validation_failed",
  "title": "Request is not valid",
  "errors": [
    { "path": "/password", "code": "too_short", "params": { "min": 10 } }
  ]
}
```

Codes in `errors[].code`:

| `code` | `params` | When |
|---|---|---|
| `required` | | The field is missing |
| `invalid_type` | | Wrong JSON type (a number instead of a string…) |
| `invalid_format` | `format` (`email`…) | The string doesn't have the expected format |
| `invalid_value` | `allowed`: the accepted values | Not one of the accepted values |
| `too_short` | `min` | Fewer characters than `min` |
| `too_long` | `max` | More characters than `max` |
| `unknown_field` | | A field the route doesn't take |
| `invalid` | | Any other problem |

Codes used by every route:

| Status | `code` | When |
|---|---|---|
| 400 | `bad_request` | Malformed JSON, wrong content type |
| 401 | `unauthenticated` | Missing, invalid or expired access token |
| 403 | `forbidden` | Signed in, but not allowed |
| 404 | `not_found` | Unknown id, or an id that belongs to another user (never 403, so ids cannot be probed) |
| 422 | `validation_failed` | Body or query parameters do not match the schema |
| 429 | `rate_limited` | Too many requests; `Retry-After` header says when to retry |
| 500 | `internal_error` | Bug; the response has a `traceId` to find the logs |

Route-specific codes are listed with each route. Any other 4xx status has the code of its standard name, in snake case (`409` → `conflict`, `410` → `gone`), so the code never says something else than the status.

### Pagination

Long lists use a cursor: `?limit=20&cursor=<opaque>`. The response is `{ "items": [...], "nextCursor": "..." }`; `nextCursor` is `null` on the last page. `limit` is 1 to 100, 20 by default.

### Rate limits

Routes under `/auth` that take an email or a password are limited per IP and per email, each route counted apart:

| Route | Per IP | Per email |
|---|---|---|
| `POST /auth/register` | 10 a minute | 3 an hour (each request sends an email) |
| `POST /auth/login` | 10 a minute | 10 every 15 minutes |

The email is counted trimmed and in lower case, as it is stored. Past a limit, the route answers `429 rate_limited` with `Retry-After`, in seconds. The counters live in the API's memory: they restart with it, and each API instance has its own.

## 2. All routes

**MVP** marks the routes needed for milestone 2: an account, a connected service and a workflow with a trigger, two reactions and a condition, running end to end.

| Method | Path | Auth | MVP | Purpose |
|---|---|---|---|---|
| **Local account** | | | | |
| POST | `/auth/register` | Public | ✓ | Create an account, send the confirmation email |
| POST | `/auth/verify-email` | Public | ✓ | Confirm the email with the emailed token |
| POST | `/auth/verify-email/resend` | Public | | Send the confirmation email again |
| POST | `/auth/password/forgot` | Public | | Send a password reset email |
| POST | `/auth/password/reset` | Public | | Set a new password with the emailed token |
| POST | `/auth/login` | Public | ✓ | Sign in with email and password |
| POST | `/auth/refresh` | Refresh token | ✓ | New access token, rotated refresh token |
| POST | `/auth/logout` | Refresh token | ✓ | Revoke the refresh token |
| **OIDC sign-in** | | | | |
| GET | `/auth/providers` | Public | ✓ | Sign-in providers to show as buttons |
| POST | `/auth/oidc/{provider}/authorize` | Public | ✓ | Start an OIDC sign-in, get the provider URL |
| GET | `/auth/oidc/{provider}/callback` | Public | ✓ | Provider redirect, for sign-in and linking |
| POST | `/auth/oidc/exchange` | Public | ✓ | Swap the one-time code for tokens |
| **Signed-in user** | | | | |
| GET | `/users/me` | Bearer | ✓ | Profile |
| PATCH | `/users/me` | Bearer | | Change the language |
| PUT | `/users/me/password` | Bearer | | Set or change the password |
| POST | `/users/me/identities/{provider}/authorize` | Bearer | | Link a sign-in provider to this account |
| DELETE | `/users/me/identities/{identityId}` | Bearer | | Unlink a sign-in provider |
| GET | `/users/me/export` | Bearer | | Download all personal data (SEC-GDPR) |
| DELETE | `/users/me` | Bearer | | Delete the account (SEC-GDPR) |
| **Catalogue** | | | | |
| GET | `/catalog` | Public | ✓ | Services, Actions, REActions and condition operators |
| **Services of the user** | | | | |
| GET | `/services` | Bearer | ✓ | Subscription and connection state of every service |
| PUT | `/services/{serviceId}/subscription` | Bearer | ✓ | Subscribe to a service that needs no account |
| DELETE | `/services/{serviceId}/subscription` | Bearer | | Unsubscribe |
| POST | `/services/{serviceId}/connection/authorize` | Bearer | ✓ | Start an OAuth 2.0 connection, get the provider URL |
| GET | `/services/{serviceId}/connection/callback` | Public | ✓ | Provider redirect: store the tokens |
| DELETE | `/services/{serviceId}/connection` | Bearer | | Disconnect and revoke at the provider |
| GET | `/services/{serviceId}/options/{optionsId}` | Bearer | | Choices for a parameter (channels, folders…) |
| **Workflows** | | | | |
| GET | `/workflows` | Bearer | ✓ | List the user's workflows |
| POST | `/workflows` | Bearer | ✓ | Create a workflow |
| POST | `/workflows/validate` | Bearer | | Check a definition without saving it |
| GET | `/workflows/{workflowId}` | Bearer | ✓ | One workflow with its definition |
| PUT | `/workflows/{workflowId}` | Bearer | ✓ | Replace the name and definition |
| PATCH | `/workflows/{workflowId}` | Bearer | ✓ | Enable, disable or rename |
| DELETE | `/workflows/{workflowId}` | Bearer | ✓ | Delete |
| POST | `/workflows/{workflowId}/test` | Bearer | | Run once now with a sample trigger payload |
| **Runs** | | | | |
| GET | `/runs` | Bearer | ✓ | Run history, all workflows or one |
| GET | `/runs/{runId}` | Bearer | ✓ | One run with the result of each node |
| **Infrastructure** | | | | |
| POST | `/webhooks/github` | Signature | | GitHub's webhooks |
| POST | `/webhooks/outlook` | `clientState` | | Microsoft Graph's notifications for Outlook |
| GET | `/api/health/live` | Public | | The process is up (SYS-HEALTH) |
| GET | `/api/health/ready` | Public | | The server can serve requests (SYS-HEALTH) |

All paths are relative to `/api/v1`, except the health checks, which are written in full.

## 3. Local account

### `POST /auth/register` — Public

```json
{ "email": "ada@example.com", "password": "correct horse battery", "locale": "fr" }
```

- The email is stored in lower case. The password is 10 to 128 characters and is hashed with argon2id.
- Sends an email with a link to `<web>/verify-email?token=…`. The token is valid 24 hours and works once.
- **Always answers `202 Accepted`**, even when the email is already taken. In that case the email says "you already have an account" instead. This way the route cannot be used to find out who has an account.

| Status | `code` | When |
|---|---|---|
| 202 | | Done. Body: `{}` |
| 422 | `validation_failed` | Email not valid; password too short (`too_short`) or too long (`too_long`) |

### `POST /auth/verify-email` — Public

```json
{ "token": "…" }
```

Sets `users.email_verified_at`. The web page at `/verify-email` calls this route and then shows the sign-in form.

| Status | `code` | When |
|---|---|---|
| 204 | | Email confirmed |
| 400 | `invalid_token` | Unknown, used or expired token |

### `POST /auth/verify-email/resend` — Public

```json
{ "email": "ada@example.com" }
```

Sends a new token and invalidates the previous one. Always `202`, for the same reason as `/register`.

### `POST /auth/password/forgot` — Public

```json
{ "email": "ada@example.com" }
```

Sends a link to `<web>/reset-password?token=…`, valid 30 minutes, single use. Always `202`. Does nothing if the account has no password and no verified email.

### `POST /auth/password/reset` — Public

```json
{ "token": "…", "newPassword": "…" }
```

- Sets the password and revokes **every** refresh token of the user (all devices are signed out).
- Also confirms the email: the user proved they read their inbox.

| Status | `code` | When |
|---|---|---|
| 204 | | Password changed |
| 400 | `invalid_token` | Unknown, used or expired token |
| 422 | `validation_failed` | Password too short or too long |

### `POST /auth/login` — Public

```json
{ "email": "ada@example.com", "password": "…", "client": "mobile" }
```

```json
{
  "accessToken": "eyJ…",
  "expiresIn": 900,
  "refreshToken": "…"
}
```

`refreshToken` is only in the body when `client` is `mobile`. For `web`, it is in the `Set-Cookie` header instead.

| Status | `code` | When |
|---|---|---|
| 200 | | Signed in |
| 401 | `invalid_credentials` | Unknown email or wrong password (same code for both) |
| 403 | `email_not_verified` | Correct password, email not confirmed yet. The client offers to resend the email |

### `POST /auth/refresh` — Refresh token

- Web: no body, the cookie is sent automatically.
- Mobile: `{ "refreshToken": "…" }`.

Returns the same body as `/auth/login`, with a new refresh token. The old one is marked `revoked_at` and points to the new one (`replaced_by`). The new token goes where the first one of its family went, decided by the `client` stored at sign-in: the cookie for `web`, the body for `mobile`. A new token is valid 30 days from the refresh.

If a refresh token that was **already replaced** is presented, it has been stolen: every token of its `family_id` is revoked and the user must sign in again on every device of that family.

**Never refresh twice at the same time with the same token.** The second request finds the token already replaced, exactly as a thief would, and signs the user out. A web client with several tabs shares one refresh between them (for example a lock with the Web Locks API, `navigator.locks.request('area-refresh', …)`), and refreshes only when the access token expires or a request answers `401 unauthenticated`.

| Status | `code` | When |
|---|---|---|
| 200 | | New tokens |
| 401 | `invalid_refresh_token` | Unknown, expired, revoked or reused token |

### `POST /auth/logout` — Refresh token

Same input as `/auth/refresh`. Revokes the refresh token and, when the request carried the cookie, clears it. Always `204`, even if the token was already invalid. The access token stays valid until it expires (15 minutes at most): the client forgets it.

## 4. OIDC sign-in

Sign-in with an external identity provider. It tells Hooked **who the user is**; it gives Hooked no access to the user's data at that provider. Access to data is the connection flow, [section 7](#7-services-of-the-user).

### `GET /auth/providers` — Public

```json
[ { "id": "google", "name": "Google" } ]
```

The clients draw their "Sign in with…" buttons from this list.

### `POST /auth/oidc/{provider}/authorize` — Public

```json
{ "client": "web" }
```

```json
{ "authorizationUrl": "https://accounts.google.com/o/oauth2/v2/auth?…" }
```

- Creates an `oauth_flows` row: `purpose='login'`, `user_id` NULL, hashed `state`, `nonce`, encrypted PKCE `code_verifier`, valid 10 minutes.
- The URL asks for the scopes `openid email profile` only. Unlike connecting Gmail, it asks for no `prompt=consent` and no offline access: AREA keeps no Google token.
- The provider redirects to `<API_URL>/api/v1/auth/oidc/{provider}/callback`, which must be declared at the provider ([oauth.md](oauth.md#setting-up-google)).
- The client then opens the URL: `window.location` on web, a Custom Tab on Android (Google refuses sign-in inside a WebView).

| Status | `code` | When |
|---|---|---|
| 200 | | URL to open |
| 404 | `not_found` | Unknown provider |

### `GET /auth/oidc/{provider}/callback` — Public, called by the provider

The provider redirects the browser here with `?code=…&state=…`, or `?error=…` if the user refused. This route serves both sign-in (`purpose='login'`) and linking (`purpose='link'`, [section 5](#5-signed-in-user)).

1. Find the `oauth_flows` row by the hash of `state` and delete it (single use). Missing or expired: stop.
2. Exchange `code` and `code_verifier` for an ID token at the provider, server to server.
3. Check the ID token: signature (provider's public keys), `iss`, `aud`, `exp`, and `nonce` equal to the stored one. The provider must also say `email_verified`: an address it doesn't vouch for proves nothing, and fails with `invalid_id_token`.
4. For `purpose='login'`, find the user with these rules, in order, in one transaction:
   1. An `identities` row with this `(provider, sub)` exists: it is that user.
   2. A user has the same email and the provider says `email_verified`:
      - if that user's email is verified, link the identity to them;
      - if it is **not** verified, the OIDC sign-in takes the account over: its password and pending email tokens are deleted, the identity is linked, and the email is marked verified. Otherwise someone could register the victim's email with a password first, wait for the victim to sign in with Google, and share the account.
   3. Otherwise, create a user, with a verified email and no password, and its identity.
5. For `purpose='link'`, add the identity to the user of the flow. If the identity already belongs to another user, fail with `identity_in_use`.
6. Create a one-time code (valid 60 seconds, stored hashed) and redirect.

Redirects, decided by the `client` stored in the flow, never by a request parameter:

| Case | Web | Mobile |
|---|---|---|
| Sign-in succeeded | `<web>/auth/callback?code=…` | `area://auth/callback?code=…` |
| Link succeeded | `<web>/settings/account?linked=google` | `area://settings/account?linked=google` |
| Failed | same URL with `?error=<code>` | same URL with `?error=<code>` |

Error codes in the redirect:

| `error` | When |
|---|---|
| `flow_expired` | Unknown or already used `state`, a flow of another purpose or provider, or more than 10 minutes since authorize |
| `access_denied` | The user refused at the provider |
| `invalid_id_token` | The ID token failed a check of step 3, or its email isn't verified |
| `identity_in_use` | Linking only: the identity belongs to another user |
| `provider_error` | The provider refused the code, failed, could not be reached, or didn't answer within 10 seconds |
| `internal_error` | Anything else (the database, a bug): the error is logged, the user still lands back on the client |

### `POST /auth/oidc/exchange` — Public

```json
{ "code": "…" }
```

Returns the same body as `/auth/login` (refresh token in the body or in a cookie, according to the client stored with the code). The code is deleted on use.

Tokens never travel in the redirect URL: URLs are kept in browser history, in logs and in `Referer` headers, and another Android app can register the `area://` scheme.

| Status | `code` | When |
|---|---|---|
| 200 | | Signed in |
| 400 | `invalid_code` | Unknown, used or expired code |

## 5. Signed-in user

### `GET /users/me`

```json
{
  "id": "0f9c…",
  "email": "ada@example.com",
  "emailVerified": true,
  "locale": "fr",
  "hasPassword": true,
  "identities": [
    { "id": "7a1e…", "provider": "google", "createdAt": "2026-12-07T13:27:25Z" }
  ],
  "createdAt": "2026-12-01T09:00:00Z"
}
```

### `PATCH /users/me`

```json
{ "locale": "en" }
```

Returns the updated profile. `422` if the locale is not supported.

### `PUT /users/me/password`

```json
{ "currentPassword": "…", "newPassword": "…" }
```

- `currentPassword` is required when the user already has a password, and must be left out when they do not (an account created with Google).
- Revokes every other refresh token family of the user: other devices are signed out, this one is not.

| Status | `code` | When |
|---|---|---|
| 204 | | Password set |
| 401 | `invalid_credentials` | Wrong current password |
| 422 | `validation_failed` | Password too short or too long, or `currentPassword` missing |

### `POST /users/me/identities/{provider}/authorize`

```json
{ "client": "web" }
```

Same as `/auth/oidc/{provider}/authorize`, with `purpose='link'` and the current user in the flow. Returns `{ "authorizationUrl": "…" }`. The provider redirects to the same callback.

`409 identity_already_linked` if the user already has an identity at this provider.

### `DELETE /users/me/identities/{identityId}`

| Status | `code` | When |
|---|---|---|
| 204 | | Unlinked |
| 404 | `not_found` | Not one of the user's identities |
| 409 | `last_sign_in_method` | The user has no password and no other identity: they could not sign in any more |

### `GET /users/me/export` (SEC-GDPR)

Returns a JSON file (`Content-Disposition: attachment; filename="area-export.json"`) with the profile, identities, subscriptions, connections (service, account label, status, dates; **never tokens**), workflows and runs. Limited to a few exports per hour.

### `DELETE /users/me` (SEC-GDPR)

```json
{ "currentPassword": "…" }
```

- Users with a password must give it. Users without one must have signed in less than 10 minutes ago (the access token's `auth_time`).
- Revokes every connection at its provider, then deletes the user. The foreign keys delete everything else.

| Status | `code` | When |
|---|---|---|
| 204 | | Deleted |
| 401 | `invalid_credentials` | Wrong password |
| 403 | `reauth_required` | No password and the last sign-in is too old: sign in again, then retry |

## 6. Catalogue

### `GET /catalog` — Public

The machine-readable description of what the server offers. The clients build their screens from it and hard-code no service.

- It is declared in the server code, not in the database: adding a service needs no migration.
- `version` follows semantic versioning: adding a service, Action or REAction raises the minor number, removing or changing one raises the major number.
- Answers with an `ETag`; clients send `If-None-Match` and get `304` when nothing changed.
- `name` and `description` are in the language of `Accept-Language`.

```json
{
  "version": "1.2.0",
  "services": [
    {
      "id": "gmail",
      "name": "Gmail",
      "description": "Google's email service.",
      "icon": { "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512 512\">…</svg>", "color": "#ffffff" },
      "auth": { "type": "oauth2", "provider": "google" },
      "actions": [
        {
          "id": "new_email",
          "name": "New email received",
          "description": "Starts when an email arrives that matches the filter.",
          "detection": "polling",
          "params": {
            "type": "object",
            "properties": {
              "from": { "type": "string", "format": "email", "title": "From" },
              "subjectContains": { "type": "string", "title": "Subject contains" }
            },
            "required": []
          },
          "outputs": {
            "subject": { "type": "string", "description": "Subject of the email" },
            "from": { "type": "string", "description": "Sender address" },
            "body": { "type": "string", "description": "Text of the email" },
            "receivedAt": { "type": "string", "format": "date-time", "description": "Arrival time" }
          },
          "example": { "subject": "Invoice 42", "from": "boss@example.com", "body": "…", "receivedAt": "2026-12-07T08:00:00Z" }
        }
      ],
      "reactions": [
        {
          "id": "send_email",
          "name": "Send an email",
          "description": "Sends an email from the connected account.",
          "params": {
            "type": "object",
            "properties": {
              "to": { "type": "string", "title": "To" },
              "subject": { "type": "string", "title": "Subject" },
              "body": { "type": "string", "title": "Body", "x-multiline": true }
            },
            "required": ["to", "subject", "body"]
          },
          "outputs": {
            "messageId": { "type": "string", "description": "Id of the sent email" }
          }
        }
      ]
    },
    {
      "id": "timer",
      "name": "Timer",
      "description": "Time-based triggers.",
      "icon": { "svg": "<svg …>…</svg>", "color": "#fb923c" },
      "auth": { "type": "none" },
      "actions": [ "…" ],
      "reactions": []
    }
  ],
  "conditionOperators": [
    { "id": "equals", "name": "is equal to", "operands": 2 },
    { "id": "not_equals", "name": "is not equal to", "operands": 2 },
    { "id": "contains", "name": "contains", "operands": 2 },
    { "id": "not_contains", "name": "does not contain", "operands": 2 },
    { "id": "starts_with", "name": "starts with", "operands": 2 },
    { "id": "greater_than", "name": "is greater than", "operands": 2 },
    { "id": "less_than", "name": "is less than", "operands": 2 },
    { "id": "is_empty", "name": "is empty", "operands": 1 },
    { "id": "is_not_empty", "name": "is not empty", "operands": 1 }
  ]
}
```

| Field | Meaning |
|---|---|
| `icon.svg` | The service's logo: a standalone SVG document, with its `xmlns`, colours included. Clients show it as an image (`<img src="data:image/svg+xml,…">` on the web), never inline in the page, so it can't run anything. The brand's own logo, from [selfh.st/icons](https://selfh.st/icons) (CC BY 4.0), generated into `server/apps/api/src/modules/catalog/catalog.logos.ts` |
| `icon.color` | `#rrggbb`: the colour of the tile behind the logo |
| `auth.type` | `oauth2`: the user must connect the service ([section 7](#7-services-of-the-user)). `none`: subscribing is enough |
| `detection` | `polling` or `webhook`: how the hook detects the Action. `webhook` means the service pushes the event as it happens (Discord's Gateway), with no polling. Shown to the user ("checked every 5 minutes", "instant") |
| `params` | A JSON Schema for the node's parameters. The builder draws its form from it; the server validates against it when saving |
| `params.*.x-options` | When set (for example `"channels"`), the builder fetches the choices from `/services/{serviceId}/options/channels` and shows a list to filter and pick from: the param gets the choice's `value`, the user sees its `label`. The field still takes any text or a template (`{{ trigger.channelId }}`), so the list never blocks the user, for example when the service isn't connected yet |
| `params.*.x-options-params` | The sibling params the choices depend on, sent in that request's query: `["guildId"]` gives `/services/discord/options/channels?guildId=1180…`. The builder fetches again when one of them changes, waits while one is empty or a template, and clears the param when one changes |
| `params.*.x-multiline` | Hint for the builder: show a text area |
| `outputs` | The keys the node publishes. Later nodes may reference only these: `{{ trigger.subject }}`, `{{ node_2.messageId }}` |
| `example` | A sample output of the Action, used by the builder's preview and by `/workflows/{id}/test` |

## 7. Services of the user

A **subscription** means "I use this service in Hooked" (`subscriptions`). A **connection** is the credentials that let Hooked act in the user's account at that service (`connections`, tokens encrypted). A service with `auth.type = none` has a subscription and no connection. An `oauth2` service has both, and the subscription is created by connecting.

### `GET /services`

The user's state for **every** service of the catalogue, in the catalogue's order. The clients join it with `/catalog` by `id`.

```json
[
  {
    "id": "gmail",
    "subscribed": true,
    "connection": {
      "status": "active",
      "accountLabel": "work@company.com",
      "connectedAt": "2026-12-07T13:30:00Z"
    }
  },
  { "id": "timer", "subscribed": false, "connection": null },
  { "id": "discord", "subscribed": false, "connection": null }
]
```

`connection.status`:

| Value | Meaning | What the client shows |
|---|---|---|
| `active` | Tokens work | Connected |
| `needs_reauth` | The provider refused the refresh token (access revoked, password changed) | "Reconnect" button, which starts the connection flow again |

`connection.connectedAt` is the date of the latest consent: reconnecting (after `needs_reauth`, or to change account) sets it again.

When the user disconnects, the connection is deleted, so `connection` is `null`; there is no `revoked` value in the API.

### `PUT /services/{serviceId}/subscription`

For services with `auth.type = none` only. Idempotent: `200` with the service state whether or not it already existed.

| Status | `code` | When |
|---|---|---|
| 200 | | Subscribed |
| 404 | `not_found` | Unknown service |
| 409 | `connection_required` | The service uses OAuth 2.0: use `/connection/authorize` instead |

### `DELETE /services/{serviceId}/subscription`

Removes the subscription and, for an `oauth2` service, the connection (revoked at the provider first).

| Status | `code` | When |
|---|---|---|
| 204 | | Unsubscribed |
| 409 | `service_in_use` | Workflows use the service. Body has `workflowIds`. The user must delete or change them first |

### `POST /services/{serviceId}/connection/authorize`

```json
{ "client": "web" }
```

```json
{ "authorizationUrl": "https://accounts.google.com/o/oauth2/v2/auth?…" }
```

- A `POST` with the Bearer token, not a page the browser opens directly: the server has to know who is connecting, and a page navigation cannot carry the `Authorization` header.
- Creates an `oauth_flows` row with `purpose='connect'` and **the current user**.
- The URL asks for the scopes the service's Actions and REActions need. For Google, it adds `access_type=offline` (without it there is no refresh token, and the worker cannot act once the access token expires after an hour) and `prompt=consent` (Google only sends a refresh token on a consent screen).
- Also used to reconnect a `needs_reauth` connection.

| Status | `code` | When |
|---|---|---|
| 200 | | URL to open |
| 404 | `not_found` | Unknown service |
| 409 | `no_auth_needed` | The service has `auth.type = none` |

### `GET /services/{serviceId}/connection/callback` — Public, called by the provider

There is no Bearer token on this request: the user is the one stored in the `oauth_flows` row found by `state`. The query is never refused: a `code`, `state` or `error` that isn't one string (a repeated parameter) counts as absent, and other parameters the provider adds (`scope`, `authuser`…) are ignored.

1. Find and delete the flow by the hash of `state`; check `purpose='connect'`, and that `oauth_flows.service_id` is `{serviceId}`.
2. Exchange `code` and `code_verifier` for tokens, server to server.
3. Check that the granted scopes cover the required ones (the user may untick some at the provider).
4. Fetch an account label (for Google, the account's email).
5. Encrypt the tokens (AES-GCM, `key_id`), then upsert `connections` (`status='active'`) and `subscriptions`.
6. Redirect:

| Case | Web | Mobile |
|---|---|---|
| Connected | `<web>/services?service=gmail&status=connected` | `area://services?service=gmail&status=connected` |
| Failed | `<web>/services?service=gmail&error=<code>` | `area://services?service=gmail&error=<code>` |

Error codes in the redirect: `access_denied`, `flow_expired`, `missing_scopes`, `provider_error` (the provider refused, failed, or didn't answer within 10 seconds), `internal_error` (a bug on the server, logged). This route always redirects: it never answers with an error body, since the user is in a browser tab, not in a client.

### `DELETE /services/{serviceId}/connection`

Deletes the connection, then revokes the token at the provider when it offers a revocation endpoint. Revoking is best effort: when the provider fails, the user is still disconnected (Hooked no longer has the tokens). The subscription stays, with no connection.

Always allowed, even if workflows use the service: a user who wants to cut Hooked's access must be able to. Those workflows stay enabled but are **blocked** (see `blockedBy`, [section 8](#8-workflows)) until the service is connected again.

`204`, or `404` if there was no connection, or the service is unknown or needs none.

### `GET /services/{serviceId}/options/{optionsId}`

Choices for a parameter that refers to something in the user's account, such as a Discord channel or a Drive folder. `optionsId` comes from `x-options` in the catalogue. `?q=` filters by label, case ignored. The params named by `x-options-params` go in the query too (`?guildId=…`). The choices are read from the service with the user's connection (the connector's `options`, see [connectors.md](connectors.md#contract)).

```json
[ { "value": "1180…", "label": "#general" }, { "value": "1181…", "label": "#alerts" } ]
```

| Status | `code` | When |
|---|---|---|
| 200 | | Choices |
| 403 | `forbidden` | The user lacks a permission at the service (Manage Server for a Discord server's channels) |
| 404 | `not_found` | Unknown service or options id |
| 409 | `connection_required` | The service is not connected, or `needs_reauth` |
| 422 | `validation_failed` | A param of `x-options-params` is missing or malformed |
| 502 | `provider_error` | The provider failed or refused |

Discord offers `guilds` (servers the user manages and the bot is in), `channels` and `voice_channels` (`?guildId=` required).

## 8. Workflows

Building workflows is web only. The mobile client uses `GET /workflows`, `PATCH /workflows/{id}` (enable, disable) and `/runs`.

### Definition format

A workflow is a graph: a list of nodes and a list of edges. It is stored as is in `workflows.definition`.

```json
{
  "nodes": [
    {
      "id": "trigger",
      "type": "trigger",
      "service": "gmail",
      "action": "new_email",
      "params": { "from": "boss@example.com" },
      "ui": { "x": 0, "y": 0 }
    },
    {
      "id": "node_1",
      "type": "reaction",
      "service": "drive",
      "reaction": "save_text_file",
      "params": { "name": "{{ trigger.subject }}.txt", "content": "{{ trigger.body }}" }
    },
    {
      "id": "cond",
      "type": "condition",
      "left": "{{ trigger.subject }}",
      "operator": "contains",
      "right": "urgent"
    },
    {
      "id": "node_2",
      "type": "reaction",
      "service": "discord",
      "reaction": "send_message",
      "params": { "guildId": "1180…", "channelId": "1181…", "content": "Urgent mail saved: {{ node_1.fileUrl }}" }
    },
    {
      "id": "node_3",
      "type": "reaction",
      "service": "gmail",
      "reaction": "send_email",
      "params": { "to": "me@example.com", "subject": "Saved: {{ trigger.subject }}", "body": "{{ node_1.fileUrl }}" }
    }
  ],
  "edges": [
    { "from": "trigger", "to": "node_1" },
    { "from": "node_1", "to": "cond" },
    { "from": "cond", "to": "node_2", "branch": "then" },
    { "from": "cond", "to": "node_3", "branch": "else" }
  ]
}
```

| Node type | Fields |
|---|---|
| `trigger` | `service`, `action`, `params` |
| `reaction` | `service`, `reaction`, `params` |
| `condition` | `left`, `operator`, `right` (left out for one-operand operators). Publishes `result` (boolean) |
| all | `id`, `type`; optional `ui` (canvas position, stored and returned, ignored by the engine) |

### Rules checked when saving

The graph format can describe much more than the subject allows, so the server checks these rules on `POST`, `PUT` and `/validate`. A broken rule gives a `422 workflow_invalid` with one `errors` entry per problem.

| # | Rule | Error `code` |
|---|---|---|
| 1 | Node ids are unique and match `^[a-z][a-z0-9_]{0,31}$` | `duplicate_node_id`, `invalid_node_id` |
| 2 | Exactly one `trigger` node, with id `trigger`, and no edge into it | `trigger_count`, `edge_into_trigger` |
| 3 | At least one `reaction` node | `no_reaction` |
| 4 | Edges join existing nodes; no edge from a node to itself | `unknown_node`, `self_edge` |
| 5 | Every node except the trigger has exactly one incoming edge (branches never merge) | `multiple_parents`, `unreachable_node` |
| 6 | `trigger` and `reaction` nodes have at most one outgoing edge, without `branch` (the chain is linear) | `multiple_children`, `unexpected_branch` |
| 7 | At most one `condition` node in the workflow (so conditions are never nested) | `condition_count` |
| 8 | A condition has one or two outgoing edges, each with `branch` `then` or `else`, never twice the same | `condition_branches` |
| 9 | Every node is reachable from the trigger (with rules 5 and 6, this also rules out cycles) | `unreachable_node` |
| 10 | `service`, `action` and `reaction` exist in the catalogue; `action` is an Action, `reaction` a REAction | `unknown_service`, `unknown_action`, `unknown_reaction` |
| 11 | `params` is valid against the node's JSON Schema | `invalid_params` (with the schema error) |
| 12 | `operator` exists; `right` is present when the operator has two operands | `unknown_operator`, `missing_operand` |
| 13 | Every `{{ node.key }}` points to a node **before** this one on its path from the trigger, and `key` is in that node's `outputs` | `unknown_reference`, `reference_not_upstream` |
| 14 | At most 50 nodes | `too_many_nodes` |

Decisions taken here:

- **An empty branch is valid** (rule 8 allows one outgoing edge): the workflow simply ends on that side.
- **A condition needs at least one branch.** A condition with no outgoing edge would do nothing.
- **50 nodes is a safety limit, not a structural one.** The format itself has no maximum, so the four-reaction demo and longer chains are both valid.
- **Templates only replace data.** `{{ … }}` holds a node id and a key path, nothing else: no expressions, no filters, no code. Anything else between braces is `invalid_template`.
- **A template passes any `format`.** Its value is only known at run time, so `"to": "{{ trigger.from }}"` is valid where `params` expects an email. Its type and its reference are still checked: a template only fits where the schema expects a string.
- **At run time, a template becomes text** (`@app/templating`, in `server/libs/templating/`). The engine replaces each `{{ node.key.path }}` in the node's `params` with the value found in the run: the trigger's payload under `trigger`, each earlier node's outputs under its id. The path goes into objects and arrays (`{{ trigger.attachments.0.name }}`). Strings stay as they are, numbers and booleans become their text (`42`, `true`), objects and arrays become JSON. Types are never kept, even when the template is the whole string. Keys and values without a template are kept as they are.
- **A missing value fails the node.** A value is missing when its node has no outputs in the run, a key on the path is absent, or the value is `null`. An empty string `""` is a value. Rendering then fails, the node is `failed` and the run stops, as when a REAction fails. The error lists every missing value of the node, in the order they appear in `params`, with where each one is: `Missing values for {{ trigger.subject }} in name, {{ trigger.cc }} in embeds.0.title`. It never shows a value. Only a value's own keys are followed, so `{{ trigger.constructor }}` is missing, not code.
- **A condition operand keeps its type when it is one template.** `"{{ trigger.count }}"` is the number `42`; any other string (`"n={{ trigger.count }}"`) is rendered as text, as params are; numbers and booleans written in the definition stay as they are. Then:
  - `equals` and `not_equals` compare strictly: `42` is not `"42"`. Objects and arrays are compared by value: the keys of an object in any order, the items of an array in the same order.
  - `contains`, `not_contains` and `starts_with` compare text, case included; a number becomes its text.
  - `greater_than` and `less_than` need two finite numbers (a numeric string such as `"7.5"` counts). Anything else fails the node: `"abc" is not a number`.
  - `is_empty` is true for a missing value, `""`, `[]` and `{}`; `is_not_empty` is its opposite. This is the way to test a missing value.
- **A missing operand fails the condition**, for every operator but `is_empty` and `is_not_empty`, as a missing value fails a REAction: `Missing value for {{ trigger.subject }}`. A missing value is never silently false.
- **A run follows the condition's branch.** The nodes of the other branch are `skipped`; an empty branch ends the run, which `succeeded`. The condition's `input` in the run is its resolved operands, its `output` is `{ result }`.
- **The shape comes first.** A definition that doesn't have the format above (a missing field, a wrong type, an unknown field outside `ui`, an unknown node `type`) also gives `workflow_invalid`, with the codes of `validation_failed` (`required`, `invalid_type`, `unknown_field`, `invalid_value`). The rules only run once the shape is right.
- **A rule that depends on a broken one is skipped.** References (rule 13) are only followed through a valid graph (rules 1 to 9), and reachability (rule 9) needs exactly one trigger and unique ids. A trigger whose id isn't `trigger` gives `invalid_node_id` with `params.expected`.

Example error:

```json
{
  "status": 422,
  "code": "workflow_invalid",
  "title": "Workflow is not valid",
  "errors": [
    {
      "path": "/nodes/3/params/content",
      "nodeId": "node_2",
      "code": "unknown_reference",
      "params": { "reference": "node_1.fileId", "available": ["fileUrl", "fileName"] }
    }
  ]
}
```

### `GET /workflows`

Not paginated: a user has a bounded number of workflows.

```json
[
  {
    "id": "4b0c…",
    "name": "Save urgent mails",
    "enabled": true,
    "trigger": { "service": "gmail", "action": "new_email" },
    "services": ["gmail", "drive", "discord"],
    "blockedBy": [],
    "lastRun": { "id": "c3d1…", "status": "succeeded", "finishedAt": "2026-12-07T13:40:00Z" },
    "createdAt": "2026-12-07T13:00:00Z",
    "updatedAt": "2026-12-07T13:10:00Z"
  }
]
```

- `blockedBy` lists the services the workflow uses that are not usable right now (not connected, or `needs_reauth`). An enabled workflow with a non-empty `blockedBy` does not run; the mobile app shows why.
- `enabled` is what the user chose; `blockedBy` is computed. Connecting the service again unblocks the workflow without the user enabling it again.

### `POST /workflows`

```json
{ "name": "Save urgent mails", "definition": { "nodes": [ "…" ], "edges": [ "…" ] } }
```

- `name` is trimmed, 1 to 100 characters, and need not be unique.
- Validates, then writes `workflows` and `workflow_triggers` in one transaction.
- A new workflow is **disabled**. Saving is allowed even if services are not connected yet; enabling is not.
- Returns `201` with the full workflow (as `GET /workflows/{id}`) and a `Location` header.

| Status | `code` | When |
|---|---|---|
| 201 | | Created |
| 422 | `workflow_invalid` | See the rules above |

### `POST /workflows/validate`

```json
{ "definition": { "nodes": [ "…" ], "edges": [ "…" ] } }
```

Runs the same checks as `POST /workflows` without saving. `200 { "valid": true }` or `422 workflow_invalid`. The builder calls it while the user edits.

### `GET /workflows/{workflowId}`

```json
{
  "id": "4b0c…",
  "name": "Save urgent mails",
  "enabled": true,
  "version": 3,
  "definition": { "nodes": [ "…" ], "edges": [ "…" ] },
  "blockedBy": [],
  "createdAt": "2026-12-07T13:00:00Z",
  "updatedAt": "2026-12-07T13:10:00Z"
}
```

### `PUT /workflows/{workflowId}`

```json
{ "name": "Save urgent mails", "version": 3, "definition": { "…": "…" } }
```

- Replaces the name and definition, and increases `version`.
- `version` must be the one the client loaded. If someone saved in between (another tab), the server answers `409 version_conflict` instead of overwriting their work.
- Allowed while the workflow is enabled. If the trigger changed (service, action or params), the hook's cursor (`hook_state`) is reset; otherwise it is kept, so already-seen events do not run again.

| Status | `code` | When |
|---|---|---|
| 200 | | Saved; body as `GET` |
| 404 | `not_found` | Unknown workflow |
| 409 | `version_conflict` | The workflow changed since it was loaded. Body has the current `version` |
| 422 | `workflow_invalid` | See the rules above |

### `PATCH /workflows/{workflowId}`

```json
{ "enabled": true }
```

Only `name` and `enabled` can be changed here. No `version` needed: these fields do not conflict with the builder's work.

| Status | `code` | When |
|---|---|---|
| 200 | | Body as `GET` |
| 404 | `not_found` | Unknown workflow |
| 409 | `connection_required` | Enabling, but some services are not usable. Body has `services` |

### `DELETE /workflows/{workflowId}`

Deletes the workflow, its trigger, hook state, events and runs. `204`, or `404`.

### `POST /workflows/{workflowId}/test`

```json
{ "triggerPayload": { "subject": "urgent: invoice", "from": "boss@example.com", "body": "…", "receivedAt": "2026-12-07T08:00:00Z" } }
```

- Runs the workflow once, now, as if the trigger had fired with this payload. Without `triggerPayload`, the Action's `example` from the catalogue is used.
- Works whether the workflow is enabled or not: testing before enabling is the point.
- **The REActions really run** (the email is really sent). The builder says so before calling.
- The run is recorded like any other, with `"test": true`. Useful as a fallback in the demo when a provider is slow.

| Status | `code` | When |
|---|---|---|
| 202 | | `{ "runId": "…" }`; follow it with `GET /runs/{runId}` |
| 404 | `not_found` | Unknown workflow |
| 409 | `connection_required` | Some services are not usable |
| 422 | `validation_failed` | `triggerPayload` does not match the Action's `outputs` |

## 9. Runs

### `GET /runs`

Paginated, newest first. Query parameters: `workflowId` (one workflow, or all when left out), `status`, `limit`, `cursor`.

```json
{
  "items": [
    {
      "id": "c3d1…",
      "workflowId": "4b0c…",
      "workflowName": "Save urgent mails",
      "status": "failed",
      "test": false,
      "queuedAt": "2026-12-07T13:39:58Z",
      "startedAt": "2026-12-07T13:39:59Z",
      "finishedAt": "2026-12-07T13:40:00Z",
      "error": { "nodeId": "node_2", "message": "Discord answered 403: missing access" }
    }
  ],
  "nextCursor": "eyJ…"
}
```

`status` is `pending`, `running`, `succeeded` or `failed`. `error` is `null` unless the run failed.

- Only the runs of the caller's workflows are listed: a run is matched to its owner through its workflow.
- `limit` is 1 to 100 (default 20). Pages are ordered by `queuedAt`, then `id`, so a run queued while the user scrolls never shows twice. `nextCursor` is `null` on the last page.
- A `cursor` that wasn't returned by this route answers `422 validation_failed`, like any invalid parameter.
- `test` is always `false` until `POST /workflows/{id}/test` exists.

### `GET /runs/{runId}`

The run, with the same fields as in the list, the trigger payload and the result of each node in execution order. A run that doesn't exist, or that belongs to another user, answers `404 not_found`:

```json
{
  "id": "c3d1…",
  "workflowId": "4b0c…",
  "status": "failed",
  "triggerPayload": { "subject": "urgent: invoice", "from": "boss@example.com" },
  "nodes": [
    { "nodeId": "trigger", "type": "trigger", "status": "succeeded", "output": { "subject": "urgent: invoice" } },
    { "nodeId": "node_1", "type": "reaction", "status": "succeeded", "input": { "name": "urgent: invoice.txt" }, "output": { "fileUrl": "https://…" }, "startedAt": "…", "finishedAt": "…" },
    { "nodeId": "cond", "type": "condition", "status": "succeeded", "output": { "result": true } },
    { "nodeId": "node_2", "type": "reaction", "status": "failed", "error": "Discord answered 403: missing access", "startedAt": "…", "finishedAt": "…" },
    { "nodeId": "node_3", "type": "reaction", "status": "skipped" }
  ],
  "queuedAt": "…",
  "startedAt": "…",
  "finishedAt": "…"
}
```

- Node `status` is `succeeded`, `failed` or `skipped` (the other branch of the condition, or nodes after a failure).
- `input` is the node's parameters after `{{ … }}` substitution. Tokens and secrets never appear in `input`, `output` or `error`.
- Polled by the builder after `/test`, and by the mobile app's run detail screen.

## 10. Infrastructure

### `POST /webhooks/github` — signed by GitHub

The Hooked GitHub App sends the webhooks of every repository it is installed on here. Public: GitHub's signature authenticates the call, not a token. Each service that pushes over HTTP has its own route under `/webhooks`; a path naming no such service answers `404`.

1. The body is read as raw bytes, up to 25 MB (GitHub's limit; the other routes keep the JSON parser's 100 kB), and checked against `X-Hub-Signature-256`, the HMAC-SHA256 of the body with `GITHUB_WEBHOOK_SECRET`, before it is parsed.
2. The delivery (`X-GitHub-Event`) becomes events for the workflows whose trigger listens to it in its repository, and whose owner may see that repository ([connectors.md](connectors.md#github)).
3. Each event is recorded in `hook_events` under `delivery:<X-GitHub-Delivery>` (so a redelivery is ignored), and its runs are queued. The runs happen in the worker.

`202 { "queued": 1 }`: how many runs the delivery started (`0` for a `ping`, a delivery no workflow listens to, or one already received). `400 bad_request` without `X-GitHub-Event` or `X-GitHub-Delivery`, or for a body that isn't JSON (the webhook's content type must be `application/json`); `401 invalid_signature` if the signature is missing or wrong; `413 payload_too_large` over 25 MB.

Discord doesn't use this route: it pushes its events over its Gateway, a websocket the worker opens ([worker.md](worker.md#pushed-actions-discord)).

### `POST /webhooks/outlook` — called by Microsoft Graph

Graph's [change notifications](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks) for Outlook: an email of a watched Inbox was created or updated. Public; each notification is authenticated by the `clientState` secret of its subscription, which only Graph and Hooked know ([worker.md](worker.md#pushed-actions-outlook)).

- With `?validationToken=…` (Graph checking the URL when a subscription is created): `200`, the token as `text/plain`, with `X-Content-Type-Options: nosniff`. `400 bad_request` over 2,048 characters.
- Otherwise, a body `{ "value": [ … ] }` of change notifications (`subscriptionId`, `clientState`, `changeType`, `resource`, `resourceData.id`) or lifecycle notifications (`lifecycleEvent`). Each change of a known subscription is queued in `push_notifications` for the worker; nothing calls Graph during the request, which Graph wants answered within 3 seconds.

`202 { "accepted": 1 }`: how many email notifications were queued (`0` for unknown subscriptions, `deleted` changes, and lifecycle notifications). `400 bad_request` for a body that isn't a Graph notification; `401 invalid_signature` when a notification of a known subscription has a missing or wrong `clientState` (nothing of the delivery is kept); `413 payload_too_large` over 25 MB.

### `GET /api/health/live` and `GET /api/health/ready` (SYS-HEALTH)

| Route | Checks | Used by |
|---|---|---|
| `/api/health/live` | The process answers | Docker Compose `healthcheck`, restarts |
| `/api/health/ready` | Database reachable, migrations applied, worker heartbeat recent | Load balancer, the mobile app's "check server address" button |

`/api/health/live` answers `200 { "status": "ok" }`; the Dockerfile's `HEALTHCHECK` calls it. `/api/health/ready` will answer `200 { "status": "ok", "checks": { … } }` or `503` with the failing check. It isn't built yet: the worker has no heartbeat to check.

## 11. Schema changes this API needs

The current [data model](data-model.md) does not cover everything above. To add, with a migration:

| Change | For |
|---|---|
| `users.email_verified_at timestamptz` | Email confirmation |
| Table `email_tokens(token_hash PK, user_id, purpose 'verify'\|'reset', expires_at, used_at)` | Email confirmation and password reset |
| `oauth_flows.purpose` accepts `'link'` | `/users/me/identities/{provider}/authorize` |
| `runs.test boolean` | `/workflows/{id}/test` |
| `connections.status`: drop `'revoked'` (a disconnected service has no row) | Matches [section 7](#7-services-of-the-user) |

`data-model.md` lists "No email confirmation at registration" as a known limit; that line goes away once the first two changes are in.

## 12. Open points

- **Which providers offer sign-in.** Google only for now; adding one is configuration, `/auth/providers` lists it.
- **Supported languages.** `en` and `fr` are assumed.
