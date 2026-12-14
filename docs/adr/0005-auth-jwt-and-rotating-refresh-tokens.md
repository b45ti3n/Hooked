# ADR 0005: Authenticate users with short-lived JWT access tokens and rotating refresh tokens

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-11 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [API, authentication](../api.md#authentication), [`POST /auth/refresh`](../api.md#post-authrefresh--refresh-token), [Data model](../data-model.md) |
| Evidence | `apps/api/src/modules/auth/`, `web-frontend/src/auth/session.ts`, `apps/api/test/auth.e2e-spec.ts`; PR [#101](https://github.com/b45ti3n/Area/pull/101), [#119](https://github.com/b45ti3n/Area/pull/119), [#132](https://github.com/b45ti3n/Area/pull/132) |

## Context

AREA has its own accounts (email and password, with email confirmation), and two clients: a web SPA on another origin than the API in development, and an Android app. Every route is authenticated unless marked public. The worker never authenticates users.

The subject also asks for sign-in through an external identity provider (OpenID Connect). That flow is specified in [api.md, section 4](../api.md#4-oidc-sign-in) and ends with the same tokens as a password sign-in, so it does not change this decision.

A session must survive a page reload and stay signed in for weeks, without giving a script injected in the page a long-lived credential.

## Decision drivers

1. Checking a request is cheap: no database read on every call.
2. A stolen credential is useful for a short time, and its reuse is detected.
3. The web client keeps no long-lived secret where JavaScript can read it.
4. The same server works for a browser (cookies) and a native app (no cookies).
5. Sign-out and "sign out everywhere" are possible.
6. Built with maintained primitives; no auth service to run.

## Considered options

1. **JWT access token (15 minutes) + opaque refresh token (30 days), rotated on every use, with reuse detection**
2. Server-side sessions with a session cookie
3. One long-lived JWT, stored by the client
4. An external identity service (Keycloak, Auth0) for everything

## Decision

**A sign-in returns a short JWT access token and a rotating refresh token.**

| Token | What it is | Where it travels |
|---|---|---|
| Access token | JWT, HS256 (`@nestjs/jwt`, `JWT_SECRET`), 15 minutes, checked without reading the database | `Authorization: Bearer` on every request |
| Refresh token | Random, stored as a SHA-256 hash in `refresh_tokens`, 30 days, replaced on every use | Web: `httpOnly`, `Secure`, `SameSite=Strict` cookie, `Path=/api/v1/auth`. Mobile: request and response body |

- **Rotation with families.** Each refresh revokes the token and points it to its successor (`replaced_by`). A token presented after it was replaced means it was stolen: its whole `family_id` is revoked.
- **The client says what it is** (`"client": "web"` or `"mobile"`) at sign-in; the server stores it and decides cookie or body.
- **The web client** keeps the access token in memory only (in `sessionStorage` just across a redirect to a provider), restores the session from the cookie on load, and runs one refresh at a time across all tabs with the Web Locks API.
- **Passwords** are hashed with argon2id (`@node-rs/argon2`); sign-in requires a confirmed email. Sign-in and registration are rate limited per IP and per email.
- **One global guard** requires a valid access token on every route not marked `@Public()`; the user id comes only from the verified token.

### Why

- **Stateless checks** (driver 1): the guard verifies a signature; only `/auth/refresh` touches the database.
- **Short exposure and theft detection** (driver 2): a leaked access token lasts 15 minutes; a replayed refresh token revokes its family.
- **Nothing long-lived readable by scripts** (driver 3): the refresh token is an `httpOnly` cookie scoped to `/api/v1/auth`, and `SameSite=Strict` blocks cross-site requests from sending it.
- **One server for both clients** (driver 4): the access token is the same; only the refresh token's transport changes.
- **Sessions alone** would need a database read per request and do not fit a native app as naturally. **A long-lived JWT** cannot be revoked. **An external service** is one more system to run and configure, for a few users and a 4-week MVP (driver 6).

## Consequences

### Positive

- The API keeps no session in memory, so it can run as several instances.
- Revocation exists where it matters: logout revokes the refresh token, a detected theft revokes the family.
- The worker deletes expired families hourly.

### Negative

- An access token stays valid until it expires (15 minutes at most) after logout or theft.
- **Two concurrent refreshes with the same token look like a theft** and sign the user out. Every client must serialize refreshes: the web client does it with Web Locks; the mobile client must do the same with a single refresh in flight.
- `SameSite=Strict` requires the web client and the API to stay on the same site. In production they share one origin ([ADR 0012](0012-deployment-single-vm-docker-compose.md)).
- `JWT_SECRET` is a shared HS256 key: whoever has it can mint tokens. It stays in the server's environment only.
- The rate-limit counters live in the API's memory: each instance counts on its own.

### Neutral

- Moving to asymmetric signatures (ES256) would let another service verify tokens without the secret; nothing needs that today.

## Confirmation

- `auth.service.spec.ts` and `auth.e2e-spec.ts`: rotation, a new family per sign-in, reuse revoking the family, cookie for web and body for mobile, logout.
- `session.test.ts` (web): restore on load, one refresh across tabs.

## Pros and cons of the options

### JWT access + rotating refresh (chosen)

- Good: Cheap checks; short-lived access; theft detection; works for web and mobile.
- Bad: Refresh must be serialized per client; access tokens can't be revoked early.

### Server-side sessions

- Good: Instant revocation; simple model.
- Bad: A database (or shared store) read on every request; cookie-centric, less natural for the Android app.

### One long-lived JWT

- Good: Simplest to build.
- Bad: No revocation; a leak lasts as long as the token; usually ends up in `localStorage`.

### External identity service

- Good: Sign-in, OIDC, MFA and revocation handled by a dedicated product.
- Bad: Another service to deploy and secure; less control over the account rules the subject asks us to build.

## Revisit when

Write a new ADR that supersedes this one if another service must verify tokens (switch to asymmetric keys), if the API runs as several instances behind a load balancer (shared rate-limit store), or if a real need for immediate revocation of access tokens appears.
