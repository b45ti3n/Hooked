# Connecting services with OAuth2

How a user connects a service that needs their account, how the server stores the tokens, and how it keeps them working. Gmail (Google), Discord, GitHub and Outlook Mail (Microsoft) are connected this way. The HTTP contract is in [api.md, section 7](api.md#7-services-of-the-user).

Code:
- `server/apps/api/src/services/`: the routes (`GET /services`, authorize, callback, disconnect) and the `oauth_flows`.
- `server/libs/oauth/` (`@app/oauth`), shared by the API and the worker: the providers, the stored connections, `ConnectionTokens`, and the token cipher.

## Which provider, which scopes

Nothing in the routes names a service. For `{serviceId}`:

1. The **catalogue** says whether the service needs a connection (`auth.type = oauth2`). An unknown service is `404`; one with `auth.type = none` is `409 no_auth_needed`.
2. The service's **connector** says who issues the tokens and which scopes its REActions need (`auth: { provider: 'google', scopes: [...] }`, see [connectors.md](connectors.md#contract)).
3. The **provider** (`OAuthProviders.get(provider)`: `GoogleOAuthClient`, `DiscordOAuthClient`, `GitHubOAuthClient`, `MicrosoftOAuthClient`) builds the consent URL, exchanges the code, refreshes, reads an account label and revokes. It adds its own identity scopes (`openid`, `userinfo.email` for Google, `identify` for Discord, none for GitHub, `openid`, `email`, `offline_access`, `User.Read` for Microsoft) to read the label. A provider may also have a `setupUrl`: where the web client goes after connecting, when something is left to do at the provider (installing the GitHub App).

So connecting another Google service is a connector with `auth`, and a catalogue entry. Another provider is a class implementing `OAuthProvider`, added to `OAuthProviders`.

## Flow

```mermaid
sequenceDiagram
    actor User
    participant Client as Web or mobile client
    participant API
    participant DB as PostgreSQL
    participant Google

    User->>Client: Connect Gmail
    Client->>API: POST /services/gmail/connection/authorize {client} (Bearer)
    API->>DB: oauth_flows: hash(state), service, user, client, encrypted code_verifier, expires in 10 min
    API-->>Client: {authorizationUrl}
    Client->>Google: open authorizationUrl
    User->>Google: sign in and accept
    Google->>API: GET /services/gmail/connection/callback?code&state
    API->>DB: find and delete the flow by hash(state)
    API->>Google: exchange code + code_verifier for tokens
    API->>Google: read the account email
    API->>DB: connections: encrypted tokens, key_id, expiry, status active, connected_at now; subscriptions
    API-->>Client: 302 to <web>/services?service=gmail&status=connected (or area://…)
```

1. **Authorize** (`POST`, authenticated). The connection belongs to the user of the access token: their id is stored in the `oauth_flows` row.
2. **Consent** at Google. The URL asks for `access_type=offline` (to get a refresh token) and `prompt=consent` (so a new one comes on every consent).
3. **Callback** (`GET`, public: the browser comes from Google without a Bearer token). The `state` finds the flow, and so the user.
   - The flow is deleted in the same query that reads it, so a `state` works once.
   - The flow must have been started for this service (`oauth_flows.service_id`), at its provider. Another service of the same provider gets `flow_expired`: its consent doesn't cover this one.
   - The granted scopes must include the connector's scopes (`gmail.readonly` and `gmail.send` for Gmail): the user can untick them.
   - The redirect only goes to the services page of the client that started (`WEB_URL` or `area://`), never to a URL taken from the request.

| Redirect `error` | When |
|---|---|
| `flow_expired` | Unknown or already used `state`, or more than 10 minutes since authorize |
| `access_denied` | The user refused at Google |
| `missing_scopes` | A required permission was unticked |
| `provider_error` | Google refused the code, failed, could not be reached, or didn't answer within 10 seconds |
| `internal_error` | Anything else (the database, a bug): the error is logged, the user still lands back on the client |

## Security

| Mechanism | Protects against |
|---|---|
| `state`, random, stored as a SHA-256 hash, single use, 10 minutes | A forged callback, and linking a Google account to the wrong user |
| PKCE (`S256`): Google gets the SHA-256 of a random `code_verifier`, the server proves it knows the verifier when it exchanges the code | A stolen authorization code: it is useless without the verifier |
| `code_verifier` encrypted in `oauth_flows.code_verifier_enc` | Reading it from a copy of the database |
| Access and refresh tokens encrypted in `connections` | Using the tokens from a copy of the database |

### Token encryption

`encrypt` and `decrypt` in `libs/oauth/src/token-cipher.ts` use **AES-256-GCM** from `node:crypto`.

- The stored value is `iv.tag.ciphertext`, each part in base64.
- The IV is 12 random bytes, new for each value: the same token never gives the same text twice.
- The GCM tag authenticates the value: a modified value, or the wrong key, makes `decrypt` throw instead of returning a wrong token.
- The key is `TOKEN_ENCRYPTION_KEY`, outside the code and the database. The server refuses to start unless it decodes to exactly 32 bytes.
- `key_id` (`k1` today, `TOKEN_KEY_ID`) names the key used for each row, so a new key can be introduced later and old rows re-encrypted.

Tokens are encrypted, not hashed like passwords, because the server must use them again to call Google.

## Refreshing the access token

A Google access token lasts one hour. `ConnectionTokens.getAccessToken(userId, serviceId)` returns a working token, in clear text, for one call. `OAuthModule` exports it; the worker gives it to the connectors of OAuth services when it runs their nodes. It throws plain errors, with no HTTP status: a route that uses it maps them.

| Case | Result |
|---|---|
| No connection, or `status` is not `active` | `ConnectionRequiredError` (`409 connection_required` in a route) |
| Token valid for more than one more minute | The stored token, without calling Google |
| Token expired, or expiring within a minute | Refreshed with the refresh token; the new token is encrypted and stored with its expiry |
| Google answers `invalid_grant` (access revoked by the user, refresh token expired) | Connection set to `needs_reauth`, `ConnectionRequiredError` |
| Expired, and no refresh token stored | Connection set to `needs_reauth`, `ConnectionRequiredError` |
| Any other Google failure, including Google unreachable or not answering within 10 seconds | `ProviderUnavailableError` (`502 provider_error` in a route); the connection stays `active`, so a Google outage does not disconnect users |

Storing a refreshed token and setting `needs_reauth` only happen if the connection still holds the access token that was read. If the user connected again while Google was answering, the new consent stays as it is. The refreshed token is still used for that one call, but it isn't stored, and the old refresh token's `invalid_grant` doesn't disconnect the new consent. The stored `access_token_enc` serves as the version: AES-GCM with a random IV never gives the same value twice, so every consent and every refresh changes it.

## Disconnecting

`DELETE /services/{serviceId}/connection` deletes the connection, then asks the provider to revoke the grant, giving it both tokens: Google and Discord revoke the refresh token, or the access token when there is none (for Google, `POST https://oauth2.googleapis.com/revoke`); GitHub takes only an access token; Microsoft has no revoke endpoint, so nothing is called ([below](#setting-up-microsoft)). Revoking is best effort: when the provider fails, the failure is logged and the user is still disconnected, since Hooked no longer has the tokens. The subscription stays, with no connection, and the workflows that use the service are blocked until it is connected again.

## Setting up Google

One Google Cloud project serves the whole team. To create it:

1. In [Google Cloud Console](https://console.cloud.google.com), create a project and enable the **Gmail API** (the account needs two-step verification).
2. In **Google Auth Platform**:
   - **Branding / Audience**: external app, in **Testing**; add every tester's Gmail address in **Test users**.
   - **Data access**: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`, `.../auth/gmail.readonly`, `.../auth/gmail.send`.
   - **Clients**: create a **Web application** client with two redirect URIs: `http://localhost:8080/api/v1/services/gmail/connection/callback` (connecting Gmail) and `http://localhost:8080/api/v1/auth/oidc/google/callback` (signing in with Google).
3. Fill the `.env` at the root of the repository:

| Variable | Value |
|---|---|
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From the client created in step 2. Share them privately, never in the repository |
| `API_URL` | Public origin of the API, `http://localhost:${API_PORT}` in `.env.example` (`http://localhost:8080`). The redirect URIs declared at Google must be `<API_URL>/api/v1/services/gmail/connection/callback` and `<API_URL>/api/v1/auth/oidc/google/callback` |

Without these variables neither the API nor the worker starts: the worker needs them to decrypt and refresh the tokens.

The same client serves "Sign in with Google" ([api.md, section 4](api.md#4-oidc-sign-in)): that flow asks for `openid email profile` only, gives AREA no access to Gmail, and stores no Google token. Its code is in `apps/api/src/modules/auth/oidc/`, apart from `libs/oauth`.

In Testing mode, Google only lets the test users in, shows an "unverified app" warning, and expires refresh tokens after 7 days; the connection then becomes `needs_reauth`. Leaving Testing mode needs Google's verification, because the Gmail scopes are sensitive and restricted.

## Setting up Discord

One Discord application serves the whole team: its OAuth client connects users, and its bot acts in their servers.

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an application.
2. **OAuth2**: copy the client id and secret, and add the redirect `http://localhost:8080/api/v1/services/discord/connection/callback` (`<API_URL>/api/v1/services/discord/connection/callback`).
3. **Bot**: reset and copy the token. Under **Privileged Gateway Intents**, switch on **Server Members Intent** (member joined or left) and **Message Content Intent** (the text of messages, for keywords). Without them, the Gateway closes with `4014` and no Discord Action fires. Keep **Public Bot** on: when it is off, only you can add the bot to a server, and other users' connections fail.
4. **Installation**: keep **Guild Install** (the server one). The consent page asks for `bot` and `applications.commands` itself, with the permissions the REActions need (`DISCORD_BOT_PERMISSIONS` in `libs/connectors/src/discord/discord.bot.ts`): View Channels, Send Messages, Embed Links, Read Message History, Add Reactions, Manage Messages, Pin Messages, Kick Members, Ban Members, Timeout Members.
5. Fill `.env`:

| Variable | Value |
|---|---|
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | From step 2 |
| `DISCORD_BOT_TOKEN` | From step 3. Share it privately, never in the repository: it controls the bot in every user's server |

How it differs from Google:

- **The consent adds the bot to a server.** The user picks one of the servers they manage; connecting again adds the bot to another one. Discord never puts `bot` or `applications.commands` in the token's `scope`, so the connector only requires `guilds`.
- **The user's token is only for permissions.** It reads which servers the user is in and their permissions (`GET /users/@me/guilds`), to check that they manage the server a workflow acts in. Everything else uses the bot token, which isn't a user's and isn't stored in the database.
- Access tokens last 7 days and are refreshed like Google's. `prompt=consent` shows the consent page each time, so reconnecting can choose another server.
- Revoking (`POST https://discord.com/api/oauth2/token/revoke`) ends the user's tokens; it does not remove the bot from their servers. They kick it in Discord.

## Setting up Microsoft

One Microsoft Entra app registration serves the whole team, for Outlook Mail.

1. In the [Microsoft Entra admin center](https://entra.microsoft.com), go to **App registrations** → **New registration**. The registration lives in a Microsoft Entra tenant (a directory), so sign in with an account that has one:
   - a work or school account whose tenant lets users register applications;
   - or a personal account with an Azure subscription: signing up for [Azure](https://azure.microsoft.com/free) (or Azure for Students) creates a tenant, *Default Directory*. Sign in to the admin center, then pick that directory (⚙ **Settings** → **Directories + subscriptions**).

   A personal account without a tenant is refused at sign-in ("Selected user account does not exist in tenant 'Microsoft Services'…"). This is about the admin center only: once registered as below, the app lets anyone sign in to Outlook Mail with a personal account too.

   In the registration form:
   - **Supported account types**: *Accounts in any organizational directory and personal Microsoft accounts*, to match `MICROSOFT_TENANT=common`. A narrower choice needs the matching tenant (`organizations`, `consumers`, or the tenant id).
   - **Redirect URI**: platform **Web**, `http://localhost:8080/api/v1/services/outlook_mail/connection/callback` (`<API_URL>/api/v1/services/outlook_mail/connection/callback`). Microsoft accepts `http` only for `localhost`.
2. **Certificates & secrets** → **New client secret**: copy its **Value** (shown once). Secrets expire (24 months at most): note the date.
3. **API permissions** → **Microsoft Graph** → **Delegated**: `openid`, `email`, `offline_access`, `User.Read`, `Mail.ReadWrite`, `Mail.Send`. None needs an admin's consent; a work or school tenant may still require it by policy.
4. Fill `.env`:

| Variable | Value |
|---|---|
| `MICROSOFT_CLIENT_ID` | **Application (client) ID** of the overview page |
| `MICROSOFT_CLIENT_SECRET` | From step 2. Share it privately, never in the repository |
| `MICROSOFT_TENANT` | `common` by default; see step 1 |
| `OUTLOOK_NOTIFICATION_URL` | Worker only, optional: where Graph sends the notifications that start the Outlook Mail Actions, `https://<public host>/api/v1/webhooks/outlook_mail`. Graph only calls public HTTPS URLs: locally, a tunnel to the API (`ngrok http 8080`, `cloudflared tunnel --url http://localhost:8080`), not a relay like smee.io, which answers Graph itself and so fails the `validationToken` check; in production, set by `deploy/docker-compose.yml`. Unset, the REActions work and the Actions never start |

How it differs from Google:

- **Scopes come back in any form.** Microsoft may give them as full URIs (`https://graph.microsoft.com/Mail.Send`) or short names, in any case. `MicrosoftOAuthClient` writes them short and in lower case (`mail.send`), as the connector names them, so the "missing scopes" check compares like with like.
- **Every refresh returns a new refresh token**, which replaces the stored one. Without activity for 90 days, the refresh token expires and the connection becomes `needs_reauth`.
- **No revoke endpoint.** Microsoft can't revoke one app's grant (only sign the user out everywhere). Disconnecting deletes the tokens, so Hooked can no longer act; the user removes Hooked from their account's app permissions (`https://account.live.com/consent/Manage` for a personal account, `https://myapps.microsoft.com` for a work one). The Graph subscription of the mailbox stays until it ends, within 3 days; its notifications are ignored.
- `prompt=select_account`: reconnecting can choose another account.

## Setting up GitHub

One **GitHub App** serves the whole team: users authorize it (their user access token) and install it on their repositories, and it sends the webhooks of those repositories to the API. No App private key is needed: Hooked always acts as the user, never as the App.

1. In GitHub, **Settings → Developer settings → GitHub Apps → New GitHub App** (or an organization's).
2. **Identifying and authorizing users**:
   - **Callback URL**: `http://localhost:8080/api/v1/services/github/connection/callback` (`<API_URL>/api/v1/services/github/connection/callback`).
   - Keep **Expire user authorization tokens** on (tokens last 8 hours and are refreshed like Google's).
   - Leave **Request user authorization (OAuth) during installation** off: that flow comes back without the `state` the callback needs.
3. **Post installation → Setup URL**: `http://localhost:8081/services?service=github&status=connected` (`<WEB_URL>/services?service=github&status=connected`), with **Redirect on update** on. This is where GitHub sends the user after installing the App.
4. **Webhook**: active, **Webhook URL** `<API_URL>/api/v1/webhooks/github`, **Secret** from `openssl rand -hex 32`. GitHub must reach that URL: locally, use a [smee.io](https://smee.io) channel as the Webhook URL and forward it with `npx smee-client --url <channel> --target http://localhost:8080/api/v1/webhooks/github`, or a tunnel (`gh webhook forward` only forwards repository and organization webhooks, not an App's). The content type must be `application/json` (the default).
5. **Permissions** (Repository unless said otherwise), for what the Actions read and the REActions do:

| Permission | Access | For |
|---|---|---|
| Metadata | Read | Required; stars, forks, the repository list |
| Contents | Read and write | Push, branches, tags, files, `create_branch`, `create_or_update_file`, merging |
| Issues | Read and write | Issue and comment Actions, `create_issue`, `comment`, labels, assignees |
| Pull requests | Read and write | Pull request and review Actions, `create_pull_request`, `merge_pull_request`, `request_review` |
| Discussions | Read | `discussion_created` |
| Administration | Read and write | `create_repo`, `add_collaborator` |
| Workflows | Read and write | `create_or_update_file` on a file under `.github/workflows/` |
| Starring (Account) | Read and write | `star_repo` |

6. **Subscribe to events**: Push, Create, Delete, Pull request, Pull request review, Issues, Issue comment, Release, Workflow run, Star, Fork, Deployment status, Dependabot alert, Code scanning alert, Secret scanning alert, Discussion. An event left out never reaches Hooked: its Action never fires.
7. **Where can this GitHub App be installed?**: **Any account**, so every user can install it.
8. Create the App, then **Generate a new client secret**, and fill `.env`:

| Variable | Value |
|---|---|
| `GITHUB_CLIENT_ID` | The App's **Client ID** (`Iv23…`), not its App ID |
| `GITHUB_CLIENT_SECRET` | From step 8. Share it privately, never in the repository |
| `GITHUB_APP_SLUG` | The end of the App's public page, `https://github.com/apps/<slug>` |
| `GITHUB_WEBHOOK_SECRET` | From step 4, at least 16 characters. The API only: it refuses a delivery GitHub didn't sign with it |

How it differs from Google and Discord:

- **No scopes.** A GitHub App's permissions are set in its settings: the consent page asks for none, the token's `scope` is empty, and the connector requires none. Changing the permissions asks each installation's owner to accept them on GitHub.
- **Connecting, then installing.** The OAuth consent gives a user access token, which can only reach the repositories the App is installed on (and read public ones). After the callback, the API asks GitHub whether the user installed the App anywhere (`GET /user/installations`); when they haven't, the **web** client is sent to `https://github.com/apps/<slug>/installations/new` instead of the services page, and GitHub sends the user back to the Setup URL after installing. The mobile client goes back to the app, as before: a user who connects from mobile installs the App from that GitHub page. Installing on more repositories later is done on GitHub.
- **Errors come with `200`.** GitHub answers a refused token request with `200` and an `error` field. A refresh token it no longer takes (`bad_refresh_token`) is treated as `invalid_grant`: the connection becomes `needs_reauth`.
- **Revoking** deletes the grant (`DELETE https://api.github.com/applications/{client_id}/grant` with the client credentials), which ends every token of the user. GitHub takes only an access token, so an expired one is first renewed with the refresh token. The App stays installed on the repositories: the user uninstalls it on GitHub.

## Tests

Unit tests replace Google with a fake (`fetch` stub or fake client) and the repositories with fakes, so they need neither network nor database:

- `token-cipher.spec.ts`: round trip, random IV, no clear text, tampered value, wrong key, bad format.
- `google-oauth.client.spec.ts`: consent URL, refresh and code exchange requests, account email, revoke, Google's error code.
- `discord-oauth.client.spec.ts`: the same for Discord, with the bot's scopes and permissions in the consent URL.
- `github-oauth.client.spec.ts`: the same for GitHub: errors sent with `200`, `bad_refresh_token`, tokens that never expire, revoking with an expired access token, and the installation page.
- `microsoft-oauth.client.spec.ts`: the same for Microsoft: the tenant in the URLs, scopes normalized, the rotating refresh token, the account's address or sign-in name, and a revoke that calls nothing.
- `services.service.spec.ts`: authorize, every callback outcome above, the redirect to install the GitHub App (web only, skipped when the check fails), the services list, and disconnecting.
- `apps/api/test/services.e2e-spec.ts`: the routes on the test database, with Google's revoke endpoint replaced.
- `connection-tokens.spec.ts`: every refresh case above.

## Not covered yet

- Other providers: Google, Discord, GitHub and Microsoft are the only ones.
- Deleting expired `oauth_flows` rows that were never used.
