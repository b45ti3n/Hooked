# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

#### Server
- Outlook Mail service through Microsoft Graph: Microsoft OAuth provider (work, school and personal accounts), `new_email` and `email_flagged` Actions pushed by Graph change notifications on `POST /api/v1/webhooks/outlook_mail`, and REActions to send, reply to, forward, draft, move, delete, mark and flag emails, with `folders` options. The worker keeps one Graph subscription per watched mailbox and reads the queued notifications; nothing is polled.
- Owner-scoped pushed events (`push.kind = 'owner'`): events read from the owner's own account reach only the owner's workflows.
- Generic `push_subscriptions` and `push_notifications` tables (migration `0007`), with the worker's `PushNotificationQueue`: the subscriptions Hooked holds at services that push per-account events, and the notifications the API queued for the worker. Outlook Mail is the first to use them.

### Changed
- Server: `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` are required by the API and the worker; the worker reads `OUTLOOK_NOTIFICATION_URL`. Catalogue version `1.2.0`.
- Server: GitHub's webhook route is declared as `POST /api/v1/webhooks/github` (was `/webhooks/{serviceId}`, which only accepted `github`), served by `GitHubWebhooksService`. Same URL for GitHub; OpenAPI operation `WebhooksController_receiveGitHub`.

## [1.2.0] - 2026-12-14

### Added

#### Server
- GitHub service through the AREA GitHub App: OAuth client, signed webhooks on `POST /api/v1/webhooks/github` dispatched as pushed events, GitHub Actions (push, refs, pull requests, reviews, issues, comments, stars, forks, discussions) and REActions (issues, comments, labels, assignees, pull requests, reviews, branches, files, repositories, stars, collaborators), with `repos` and `workflows` options ([#139](https://github.com/b45ti3n/Area/pull/139)).
- Shared `@app/events` library: the event dispatcher used by both Discord and GitHub to record events and queue runs ([#139](https://github.com/b45ti3n/Area/pull/139)).
- Sign in with Google (OpenID Connect): `/auth/providers`, `/auth/oidc/{provider}/authorize`, `/auth/oidc/{provider}/callback` and `/auth/oidc/exchange`, with the `login_codes` table cleaned up by the worker ([#147](https://github.com/b45ti3n/Area/pull/147)).
- Service icons served by the catalogue ([#138](https://github.com/b45ti3n/Area/pull/138)).

#### Web frontend
- Redesigned workflow editor: new node look with service icons, an animated hook-and-line edge when linking nodes, and a wave on running workflows ([#138](https://github.com/b45ti3n/Area/pull/138)).
- "Harbour" and "deep ocean" colour themes with the Nunito font, unified across the app and the workflow canvas ([#138](https://github.com/b45ti3n/Area/pull/138)).
- Searchable node picker to add triggers, reactions and conditions, grouped by service; a node is replaced rather than changed once chosen ([#152](https://github.com/b45ti3n/Area/pull/152)).
- Users stay signed in through the refresh token, with refreshes shared across tabs via the Web Locks API ([#132](https://github.com/b45ti3n/Area/pull/132)).

#### Mobile
- Mobile app connected to the server: login, encrypted session storage in the Android Keystore, and the workflow list loaded from the API ([#149](https://github.com/b45ti3n/Area/pull/149)).
- `mobile` Docker Compose service that builds the APK, served by the web frontend at `/client.apk`; API address set with `MOBILE_SERVER_URL` ([#149](https://github.com/b45ti3n/Area/pull/149)).

#### Brand, docs and infrastructure
- Logo kit and favicon rebranded with the harbour colours ([#138](https://github.com/b45ti3n/Area/pull/138)).
- Eleven architecture decision records under `docs/adr/` justifying the technical choices ([#148](https://github.com/b45ti3n/Area/pull/148)).

### Changed
- Web: the services tab only lists services that need an account ([#152](https://github.com/b45ti3n/Area/pull/152)).
- GitHub: removed the release, workflow run, deployment status, Dependabot, code scanning and secret scanning Actions, and the release, workflow dispatch, repository dispatch, gist and fork REActions ([#153](https://github.com/b45ti3n/Area/pull/153)).

### Fixed
- Web: a failed refresh only signs the user out when the server refuses the token, not after a network or server error ([#132](https://github.com/b45ti3n/Area/pull/132)).
- Web: duplicate Discord option requests in the workflow editor ([#138](https://github.com/b45ti3n/Area/pull/138)).
- Web: dropdown text is centred ([#138](https://github.com/b45ti3n/Area/pull/138)).

## [1.1.0] - 2026-12-12

### Added

#### Server
- Workflow execution in the worker, with timer triggers and Discord reactions; connectors moved into their own folders under `libs/connectors` ([#115](https://github.com/b45ti3n/Area/pull/115)).
- Gmail reactions and `/services` routes built on a shared OAuth library ([#116](https://github.com/b45ti3n/Area/pull/116)).
- Refresh token rotation and logout routes ([#119](https://github.com/b45ti3n/Area/pull/119)).
- Hourly cleanup of expired rows by the worker ([#119](https://github.com/b45ti3n/Area/pull/119)).
- Structured logging with request IDs, secret redaction, and a `traceId` on 500 errors ([#120](https://github.com/b45ti3n/Area/pull/120)).
- Type checking in CI and in the server `package.json` scripts ([#120](https://github.com/b45ti3n/Area/pull/120)).
- Execution history routes and workflow enable/disable endpoints ([#124](https://github.com/b45ti3n/Area/pull/124)).
- OpenAPI generation covering the MVP endpoints, with an automated test; response schemas grouped under a `dto/` folder ([#125](https://github.com/b45ti3n/Area/pull/125)).
- Discord OAuth service ([#136](https://github.com/b45ti3n/Area/pull/136)).

#### Web frontend
- Services page: list catalogue services with the user's state, connect/disconnect OAuth 2.0 services, reconnect services in `needs_reauth`, add and remove services that need no account ([#117](https://github.com/b45ti3n/Hooked/pull/117)).
- Typed `ServicesApi` client for the catalogue and `/services` routes ([#117](https://github.com/b45ti3n/Hooked/pull/117)).
- Workflow list (`/workflows`) with enable switch, last run and blocked services ([#118](https://github.com/b45ti3n/Hooked/pull/118)).
- Node-based workflow builder (`/workflows/new`, `/workflows/$id`) on a React Flow canvas with trigger, reaction and condition nodes, an inspector with params forms generated from the catalogue JSON Schema, `{{ node.key }}` insertion from upstream outputs, client-side validation, server 422 errors mapped to nodes and fields, and version conflict handling ([#118](https://github.com/b45ti3n/Hooked/pull/118)).
- Autocompletion dropdowns for Discord parameters in the workflow editor ([#136](https://github.com/b45ti3n/Hooked/pull/136)).

#### Mobile
- Workflow card listing the workflows on the home page ([#123](https://github.com/b45ti3n/Hooked/pull/123)).
- Login page matching the web frontend's design ([#134](https://github.com/b45ti3n/Hooked/pull/134)).

#### Brand, docs and infrastructure
- Logo kit (SVG, PNG, WebP, EPS, ICO and web assets) under `brand/` ([#135](https://github.com/b45ti3n/Hooked/pull/135)).
- Core backend architecture documentation (`docs/architecture.md`, `docs/worker.md`) ([#130](https://github.com/b45ti3n/Hooked/pull/130)).
- Deployment: production Docker Compose, Caddy reverse proxy and a CD GitHub workflow ([#140](https://github.com/b45ti3n/Hooked/pull/140)).

### Changed
- Web: only 5xx and network failures show the generic error toast; 4xx errors are handled by the page ([#117](https://github.com/b45ti3n/Hooked/pull/117)).

### Fixed
- Sign-in and registration are rate limited per IP and per email ([#119](https://github.com/b45ti3n/Hooked/pull/119)).
- OAuth callback always redirects, even when Google is unreachable, and validates its query without refusing it ([#119](https://github.com/b45ti3n/Hooked/pull/119)).
- Each OAuth connect flow is bound to the service it was started for ([#119](https://github.com/b45ti3n/Hooked/pull/119)).
- A connection's `connectedAt` shows the date of the latest consent ([#119](https://github.com/b45ti3n/Hooked/pull/119)).
- A reconnection is kept when a refresh with the old token finishes after it ([#119](https://github.com/b45ti3n/Hooked/pull/119)).
- Workflow condition objects are compared regardless of key order ([#119](https://github.com/b45ti3n/Hooked/pull/119)).
- The worker stops claiming runs once it starts shutting down ([#119](https://github.com/b45ti3n/Hooked/pull/119)).
- Unmapped 4xx statuses get an error code matching the status ([#119](https://github.com/b45ti3n/Hooked/pull/119)).

### Tests
- Worker test proving trigger cursors survive a restart ([#121](https://github.com/b45ti3n/Hooked/pull/121)).

## [1.0.0] - 2026-12-10

First release.

### Added

#### Project setup
- CI with commit lint, empty lint/test jobs and a push to the mirror repository ([#1](https://github.com/b45ti3n/Hooked/pull/1), [#4](https://github.com/b45ti3n/Hooked/pull/4), [#5](https://github.com/b45ti3n/Hooked/pull/5)).
- GitHub issue and pull request templates ([#13](https://github.com/b45ti3n/Hooked/pull/13)).
- Project management method documentation for GitHub Projects ([#35](https://github.com/b45ti3n/Hooked/pull/35)).
- Root `README.md`, including the backend stack ([#37](https://github.com/b45ti3n/Hooked/pull/37)).

#### Proofs of concept
- Backend POCs in Go, Node.js (Express) and Python, with spike reports ([#29](https://github.com/b45ti3n/Hooked/pull/29)).
- Database POCs for PostgreSQL, SQLite and MongoDB ([#34](https://github.com/b45ti3n/Hooked/pull/34)).
- Web frontend POCs in React, Svelte and Vue, with a spike report ([#38](https://github.com/b45ti3n/Hooked/pull/38)).
- Mobile client POCs in React Native, Kotlin and Flutter ([#40](https://github.com/b45ti3n/Hooked/pull/40)).

#### Server
- NestJS server split into `api` and `worker` apps with a shared library, Swagger UI at `/api`, and CI for lint, build and test ([#88](https://github.com/b45ti3n/Hooked/pull/88)).
- Database setup and first migration with Drizzle ([#91](https://github.com/b45ti3n/Hooked/pull/91)).
- User registration, authentication and email verification ([#101](https://github.com/b45ti3n/Hooked/pull/101)).
- Catalog module and public `GET /catalog` ([#102](https://github.com/b45ti3n/Hooked/pull/102), [#107](https://github.com/b45ti3n/Hooked/pull/107)).
- Workflow CRUD with the corresponding routes ([#106](https://github.com/b45ti3n/Hooked/pull/106)).
- Connector contract, connector registry and a first non-OAuth connector (Discord webhook) ([#107](https://github.com/b45ti3n/Hooked/pull/107)).
- Templating engine for resolving node parameters ([#112](https://github.com/b45ti3n/Hooked/pull/112)).
- OAuth2 integration for Gmail: authorization flow, `POST /services/{serviceId}/connection/authorize`, AES-256-GCM encrypted token storage, token refresh and `needs_reauth` on lost access ([#113](https://github.com/b45ti3n/Hooked/pull/113)).

#### Web frontend
- Frontend Docker and tooling setup ([#92](https://github.com/b45ti3n/Hooked/pull/92)).
- App shell UI foundation: Tailwind CSS, i18n (English and French), an accessible component kit on React Aria, and TanStack Router with protected routes ([#99](https://github.com/b45ti3n/Hooked/pull/99)).
- "Hooked" branding with light and dark sea themes, a theme switcher and a sidebar layout ([#103](https://github.com/b45ti3n/Hooked/pull/103)).
- Authentication pages connected to the server's register, email verification and login routes, with a dev proxy to the API ([#103](https://github.com/b45ti3n/Hooked/pull/103), [#105](https://github.com/b45ti3n/Hooked/pull/105)).

#### Mobile
- Mobile app codebase setup ([#94](https://github.com/b45ti3n/Hooked/pull/94)).
- Home page with logo banner and colors matching the web frontend ([#104](https://github.com/b45ti3n/Hooked/pull/104)).
- Pause button for workflows ([#108](https://github.com/b45ti3n/Hooked/pull/108)).

#### Docs and infrastructure
- SQL database diagram and technology choices documentation ([#87](https://github.com/b45ti3n/Hooked/pull/87)).
- Backend technology selection document ([#96](https://github.com/b45ti3n/Hooked/pull/96)).
- API documentation (`docs/api.md`) ([#97](https://github.com/b45ti3n/Hooked/pull/97)).
- Docker images for the server API and worker, with a single root `.env` shared by all apps ([#109](https://github.com/b45ti3n/Hooked/pull/109), [#110](https://github.com/b45ti3n/Hooked/pull/110)).

### Changed
- Server API folders and common packages reorganized ([#111](https://github.com/b45ti3n/Hooked/pull/111)).
- Server moved from Node 22 to Node 24 ([#101](https://github.com/b45ti3n/Hooked/pull/101)).

### Fixed
- Issue template directory name ([#15](https://github.com/b45ti3n/Hooked/pull/15)).
- CI environment variable names and force push to the mirror ([#41](https://github.com/b45ti3n/Hooked/pull/41), [#42](https://github.com/b45ti3n/Hooked/pull/42), [#43](https://github.com/b45ti3n/Hooked/pull/43)).
- Server CI tests and lockfile ([#95](https://github.com/b45ti3n/Hooked/pull/95)).
- Docker folder name ([#98](https://github.com/b45ti3n/Hooked/pull/98)).

[1.2.0]: https://github.com/b45ti3n/Area/compare/17383b1...dev
[1.1.0]: https://github.com/b45ti3n/Area/compare/0b5a008...17383b1
[1.0.0]: https://github.com/b45ti3n/Area/commit/0b5a008
