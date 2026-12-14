# ADR 0006: Connect services with in-house OAuth 2.0 provider clients, and encrypt their tokens in the application

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-10 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [OAuth2 connections](../oauth.md) |
| Evidence | `server/libs/oauth/` and its tests (`token-cipher.spec.ts`, `*-oauth.client.spec.ts`, `connection-tokens.spec.ts`), `apps/api/test/services.e2e-spec.ts`; PR [#113](https://github.com/b45ti3n/Area/pull/113), [#116](https://github.com/b45ti3n/Area/pull/116), [#136](https://github.com/b45ti3n/Area/pull/136), [#139](https://github.com/b45ti3n/Area/pull/139) |
| Supersedes in part | The "use `openid-client` and Passport strategies, never a hand-written flow" line of [Back-end technology selection, section 9](../backend_technology_selection.md#9-security) |

## Context

A REAction acts in the account of the workflow's owner, so AREA must hold each user's OAuth 2.0 tokens for Google (Gmail), Discord and GitHub, and keep them working: refresh them before they expire, notice when access is lost, revoke them on disconnect. Both the API (connecting) and the worker (using and refreshing) need them.

The selection document planned to use `openid-client` and Passport strategies for every flow. When the first provider was built, the three providers turned out to differ in ways a generic client does not hide:

- Google is an OpenID provider; Discord and GitHub are plain OAuth 2.0.
- Discord's consent also adds a bot to a server, and never returns the `bot` scope in the token.
- GitHub uses a GitHub App: no scopes, errors returned with `200`, `bad_refresh_token` instead of `invalid_grant`, an installation step after consent.

Holding third-party tokens is the most sensitive thing AREA does: a copy of the database must not give access to users' mailboxes or repositories.

## Decision drivers

1. Security of the flow: `state`, PKCE, single-use flows, scopes checked at the callback.
2. Tokens unusable from a copy of the database or a log.
3. One contract for every provider, so the routes never name a service.
4. Each provider's quirks handled explicitly and tested.
5. Shared by the API and the worker, without HTTP between them.
6. Few dependencies (supply-chain risk, [ADR 0001](0001-backend-nestjs-typescript.md)).

## Considered options

1. **One small client per provider, on `fetch`, behind an `OAuthProvider` interface; tokens encrypted with AES-256-GCM in the application**
2. `openid-client` (and Passport strategies) for the flows
3. A hosted token service (an "integrations" platform that stores and refreshes the tokens)
4. Encryption in the database with `pgcrypto`

## Decision

**`libs/oauth` implements the flows itself, one provider class each, and encrypts every token before it reaches the database.**

- **Providers.** `GoogleOAuthClient`, `DiscordOAuthClient` and `GitHubOAuthClient` implement `OAuthProvider`: consent URL, code exchange, refresh, account label, revoke, and an optional `setupUrl`. A connector declares which provider and scopes it needs; the routes find everything from the catalogue and the connector.
- **Flow.** Authorization code with PKCE (`S256`). The `state` is random, stored as a SHA-256 hash in `oauth_flows`, single use, valid 10 minutes, bound to the user and the service it was started for. The `code_verifier` is stored encrypted. The callback checks the granted scopes and redirects only to the client that started the flow.
- **Encryption.** `token-cipher.ts` uses AES-256-GCM from `node:crypto`: a new 12-byte IV per value, the GCM tag authenticating it. The key is `TOKEN_ENCRYPTION_KEY` (exactly 32 bytes, checked at startup), outside the code and the database. Each row stores a `key_id` so the key can be rotated.
- **Using tokens.** `ConnectionTokens.getAccessToken(userId, serviceId)` decrypts, refreshes a token expiring within a minute, and sets the connection `needs_reauth` only when the provider says access is lost (`invalid_grant`). A provider outage leaves the connection `active`.

### Why

- **The flows are short and the security rules are ours to enforce** (drivers 1, 4): state hashing, binding a flow to one service, checking scopes, safe redirects. A library covers the token request, not these rules.
- **The quirks are the work** (driver 4): GitHub's `200` errors, Discord's bot consent, GitHub's installation step. With a generic client they would be special cases around it; here each one lives in its provider class and its test.
- **Google is the only OIDC provider among them**: an OIDC library would serve one of three.
- **Application-level encryption** (driver 2) keeps the key out of the database: a database dump, a backup or a SQL injection reads only ciphertext. With `pgcrypto`, the key travels in queries to the database.
- **A hosted token service** would send every user's tokens to a third party, and adds a service and an account to manage.

## Consequences

### Positive

- Adding a Google service is a connector and a catalogue entry; adding a provider is one class.
- No OAuth library in the dependency tree; the code paths are short and fully tested with fake providers.
- A refresh racing with a reconnection never overwrites the newer consent (the stored ciphertext acts as a version).

### Negative

- **We own the protocol code.** A mistake in PKCE, `state` or redirect handling is ours; reviews of `libs/oauth` must be careful, and the tests in `oauth.md` must stay complete.
- Losing `TOKEN_ENCRYPTION_KEY` makes every stored token unreadable: every user must reconnect. Changing it requires re-encrypting with `key_id` (not built yet).
- The API and the worker both need the key and every provider's client secret.
- OIDC sign-in ([api.md, section 4](../api.md#4-oidc-sign-in)) is not built yet: when it is, `openid-client` may still be the right tool for ID token validation. That would be a new ADR, not a change to this one.

### Neutral

- [Back-end technology selection, section 9](../backend_technology_selection.md#9-security) still says "never a hand-written flow": it should link to this ADR.

## Confirmation

- `token-cipher.spec.ts`: round trip, random IV, tampered value, wrong key.
- Each `*-oauth.client.spec.ts`: consent URL, exchange, refresh, revoke, provider errors.
- `services.service.spec.ts` and `services.e2e-spec.ts`: every callback outcome (`flow_expired`, `access_denied`, `missing_scopes`, `provider_error`).
- `connection-tokens.spec.ts`: every refresh case.

## Pros and cons of the options

### In-house provider clients + app-level AES-256-GCM (chosen)

- Good: Every rule explicit and tested; provider quirks in one place each; no dependency.
- Good: The key never reaches the database.
- Bad: Protocol code to maintain and review; key rotation still to build.

### `openid-client` / Passport

- Good: Certified OIDC implementation; less protocol code for Google.
- Limit: Discord and GitHub are not OIDC; their quirks stay hand-written around it.
- Limit: Passport is built for sign-in sessions, not for storing a third party's tokens.

### Hosted token service

- Good: Refresh, storage and many providers handled for us.
- Bad: Users' tokens held by a third party; another account and cost; less control.

### `pgcrypto`

- Good: Encryption inside the database, no code.
- Bad: The key is sent with queries and can appear in logs; a database compromise can include the key.

## Revisit when

Write a new ADR that supersedes this one if AREA adds many OAuth providers and the per-provider code becomes the bottleneck, or when OIDC sign-in is built and a certified library is adopted for it.
