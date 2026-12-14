# Hooked web client

React + TypeScript single-page app, built with Vite and served by nginx in Docker.

## Prerequisites

- Node.js 24 (see `.nvmrc`)
- pnpm, through Corepack: `corepack enable`

## Getting started

```sh
corepack enable
pnpm install
cp ../.env.example ../.env   # if not done yet, see "Configuration"
pnpm dev                     # http://localhost:8081
```

## Scripts

| Command             | What it does                                        |
| ------------------- | --------------------------------------------------- |
| `pnpm dev`          | Dev server with hot reload on port 8081             |
| `pnpm build`        | Type-check, then build the static bundle in `dist/` |
| `pnpm preview`      | Serve the built bundle locally                      |
| `pnpm lint`         | Lint with oxlint (warnings fail)                    |
| `pnpm format`       | Format with Prettier                                |
| `pnpm format:check` | Check formatting without writing (for CI)           |
| `pnpm typecheck`    | Type-check with `tsc`                               |
| `pnpm test`         | Run the tests once with Vitest                      |
| `pnpm test:watch`   | Run the tests in watch mode                         |
| `pnpm api:generate` | Regenerate the API types from the server's OpenAPI  |

Tests sit beside the code as `*.test.ts(x)` and run in jsdom with Testing Library.

## API client

The API types in `src/api/schema.d.ts` are generated from the server's OpenAPI
description with [openapi-typescript](https://openapi-ts.dev/), and called through
[openapi-fetch](https://openapi-ts.dev/openapi-fetch/) (`src/api/client.ts`):

```ts
import { api } from './api/client';

const { data, error } = await api.GET('/');
```

A path, parameter or body the server does not declare is a type error. When the server's
API changes, regenerate and commit the result:

```sh
pnpm api:generate                                    # from http://localhost:8080/api/docs-json
OPENAPI_URL=./openapi.json pnpm api:generate         # or from another URL or a file
```

The server's OpenAPI description doesn't describe every route of
[`docs/api.md`](../docs/api.md) yet. `src/api/pendingPaths.ts` types those routes (the
catalogue and `/services`) by hand, and `createApiClient` combines both. When
`api:generate` brings a route, remove it from `pendingPaths.ts`.

Never edit `schema.d.ts` by hand. `.pnpmfile.cjs` gives openapi-typescript its own
TypeScript 5, because it needs the TypeScript compiler API that TypeScript 7 no longer
ships; the app itself still type-checks with TypeScript 7.

## App structure

| Concern     | Library                                                               | Where                    |
| ----------- | --------------------------------------------------------------------- | ------------------------ |
| Routing     | [TanStack Router](https://tanstack.com/router) (file-based)           | `src/routes/`            |
| Styling     | [Tailwind CSS](https://tailwindcss.com/) v4                           | `src/index.css` (tokens) |
| Components  | [React Aria Components](https://react-spectrum.adobe.com/react-aria/) | `src/components/ui/`     |
| Translation | [i18next](https://www.i18next.com/) + react-i18next (EN, FR)          | `src/i18n/`              |

### Pages and protected routes

Each file in `src/routes/` is a page; its path is its URL. `src/routeTree.gen.ts` is
generated from them by the Vite plugin when `pnpm dev` or `pnpm build` runs: commit it,
never edit it.

Pages that need a session go in `src/routes/_authenticated/`. The `_authenticated`
layout adds the sidebar and sends signed-out visitors to `/login?redirect=…`.
Pages shown before signing in (`/login`, `/register`, `/verify-email`,
`/auth/callback`) use `AuthLayout`.

### Authentication

Sign-in follows the contract in [`docs/api.md`](../docs/api.md) (sections 3 and 4):

- Pages only talk to the `AuthService` interface (`src/auth/service.ts`): register,
  verify email, login, refresh, logout, providers, and the "Sign in with…" flow.
- `src/auth/session.ts` keeps the **access token in memory only**. The refresh token is
  an `httpOnly` cookie set by the server, so after a reload the app calls
  `/auth/refresh` to get a new access token (`auth.restore()`).
- The API client sends `Authorization: Bearer …` and, on a 401, refreshes once and
  replays the request (`src/api/authMiddleware.ts`).
- Error `code`s from the server are shown as translated messages (`errors.codes.*`).

`src/auth/httpService.ts` implements `AuthService` over the server's `/auth` routes.
A route the server does not have yet answers 404, which the app treats as
`not_connected`: the page says the feature is not available yet. Today the server has
register, verify email and login, but not refresh, logout or the "Sign in with…"
routes, so **a reload signs you out** until `/auth/refresh` exists.

Leaving for a provider's consent page (connecting a service) is a full page load too.
So that the user doesn't come back signed out, `auth.keepForRedirect()` puts the access
token in this tab's `sessionStorage` just before leaving, and the next `restore()` takes
it back and deletes it. The token lives 15 minutes; if it expired meanwhile, the user
signs in again.

### Components

Use the kit in `src/components/ui/` (`Button`, `TextField`, `Select`, `Modal`, toasts)
rather than raw `<button>`/`<input>`: keyboard, focus and screen-reader support come from
React Aria. Style with Tailwind classes and the tokens in `src/index.css`
(`bg-primary`, `text-muted`, …), not raw colors. React Aria states are styled with
`data-*` variants, for example `data-[pressed]:bg-primary-hover`.

### Theme

Hooked has a light mode (an Atlantic harbour: mist, deep blue, buoy orange) and a dark
mode (the deep ocean, with amber). The workflow canvas follows the mode too. Every token
has a value for each mode in `src/index.css`, so a component styled with tokens works in
both. The comment at the top of that file says what each colour is for. In short:

- `primary` is for the main action of a view, `accent` for links, focus and selection,
  `live` for what is on or running.
- `danger` always comes with an icon (`AlertIcon`, `FieldErrorMessage`, `FormAlert`),
  because it is close to the orange.
- Corners go by role: `rounded-full` for buttons, `rounded-control` for fields,
  `rounded-card` for cards, `rounded-dialog` for dialogs. Only what floats (dialogs,
  menus, toasts) has a shadow.

When you add or change a token, check its contrast for both modes (WCAG: 7:1 for main
text, 4.5:1 for other text, 3:1 for control borders and focus rings). The font is Nunito,
served with the app. The user picks light, dark or system in the sidebar; the choice is
saved in `localStorage` (`src/theme.ts`).

### Motion

Animations stop when the system asks for reduced motion: CSS ones through the rule in
`src/index.css`, scripted ones by checking `prefersReducedMotion()`. `RunSwell` is the
wave that crosses the page when a workflow runs, at most once every 30 seconds. Nothing
tells the app yet that a run started, so the list and the editor pass it `runId={null}`;
give it the id of the latest run to turn it on.

Show a toast from anywhere, including outside React:

```ts
import { toastQueue } from './components/ui/toastQueue';

toastQueue.add({ title: 'Workflow saved', tone: 'success' }, { timeout: 5000 });
```

### Services

`/services` lists the catalogue (`GET /catalog`) with the user's state for each service
(`GET /services`), following [`docs/api.md`](../docs/api.md) sections 6 and 7. No
service is hard-coded: a new one in the server's catalogue shows up on its own.

- OAuth 2.0 services: **Connect** opens the provider page
  (`POST /services/{id}/connection/authorize`). The server sends the browser back to
  `/services?service=…&status=connected` or `&error=<code>`, which the page shows as a
  message. **Disconnect** asks for confirmation first; **Reconnect** appears when the
  provider refused the tokens (`needs_reauth`).
- Services without an account (Timer, Discord webhooks) are shown as ready to use,
  with no buttons: the server needs nothing from the user for them.
- Pages reach the API through `ServicesApi` (`src/services/api.ts`), passed in the
  router context like the session, so tests swap it for a fake
  (`src/test/fakeServicesApi.ts`).

### API errors

`src/main.tsx` installs two middlewares on the API client. After the auth middleware
has tried a refresh, a **401** logs the user out and sends them to `/login` (except on
the sign-in pages, where the form shows the error); a **5xx** or a network failure
shows an error toast. Other 4xx answers are left to the page, which knows what they
mean (`409 service_in_use`, a form's `422`). The caller always gets the response.

### Translations

Every text the user sees goes through `t('…')`. Add each new key to **both**
`src/i18n/locales/en.json` and `fr.json`: keys are type-checked against `en.json`, so
a typo in a key is a build error. The language is detected from the browser and saved
in `localStorage` when the user picks one in the switcher.

## Configuration

The configuration is in the repository's root `.env` (from the root `.env.example`),
shared with Docker Compose and the server. Vite reads it from there (`envDir` in
`vite.config.ts`), so there is no `.env` in `web-frontend/`.

| Variable            | Default                        | Meaning                                |
| ------------------- | ------------------------------ | -------------------------------------- |
| `VITE_API_BASE_URL` | `http://localhost:8080/api/v1` | URL the browser uses to reach the API. |
| `WEB_PORT`          | `8081`                         | Port of `pnpm dev` and `pnpm preview`. |

Read it through `config.apiBaseUrl` (`src/config.ts`), never through `import.meta.env` directly.

The API runs on its own origin (docs/api.md, "Base URL"). The browser sends the
refresh cookie with `credentials: 'include'`, and the server allows only `WEB_URL` in
CORS: `WEB_URL` must be the address you open the web client at.

To try sign-in locally, start Postgres and Mailpit (`docker compose up -d postgres
mailpit` from the root), run the server on port 8080 (see `server/README.md`), then
`pnpm dev`. The confirmation emails land in Mailpit, at http://localhost:8025.

Vite inlines `VITE_*` variables **at build time**, so they end up in the public bundle:
never put a secret in them. The other variables of the root `.env` (secrets included)
never reach the bundle. Don't set `NODE_ENV` in that file: Vite would make development
builds. Changing one needs a dev server restart or an image rebuild.

## Docker

From the repository root:

```sh
docker compose up --build web        # http://localhost:8081
```

| Variable            | Default                        | Meaning                                   |
| ------------------- | ------------------------------ | ----------------------------------------- |
| `VITE_API_BASE_URL` | `http://localhost:8080/api/v1` | Passed as a build argument to the image.  |
| `WEB_PORT`          | `8081`                         | Host port mapped to the container's 8081. |

The image is multi-stage: Node 24 builds the bundle, then an unprivileged nginx
(`nginx.conf`) serves it. Unknown paths fall back to `index.html` for client-side
routing, hashed assets under `/assets/` are cached for a year, and `index.html` is never
cached.
