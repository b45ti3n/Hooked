<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-kit/svg/logo-reversed.svg">
    <img src="brand/logo-kit/svg/logo.svg" alt="Hooked logo" height="140">
  </picture>
</p>

<h1 align="center">Hooked</h1>

<p align="center">
  <strong>Connect your services. Automate the rest.</strong><br>
  When something happens in one service, Hooked does something in another, even when no one is watching.
</p>

<p align="center">
  <a href="https://github.com/b45ti3n/Hooked/actions/workflows/ci.yml"><img src="https://github.com/b45ti3n/Hooked/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/b45ti3n/Hooked/actions/workflows/cd.yml"><img src="https://github.com/b45ti3n/Hooked/actions/workflows/cd.yml/badge.svg" alt="CD"></a>
  <a href="https://hooked.swedencentral.cloudapp.azure.com"><img src="https://img.shields.io/website?url=https%3A%2F%2Fhooked.swedencentral.cloudapp.azure.com%2Fapi%2Fhealth%2Flive&label=production&up_message=online&down_message=offline" alt="Production status"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/changelog-Keep%20a%20Changelog-6fb3ad" alt="Changelog"></a>
</p>

<p align="center">
  <a href="https://hooked.swedencentral.cloudapp.azure.com"><strong>Open the app</strong></a> ·
  <a href="https://hooked.swedencentral.cloudapp.azure.com/api/docs">API reference</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

---

## Table of contents

- [Overview](#overview)
- [Supported services](#supported-services)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Local development](#local-development)
- [Testing](#testing)
- [API](#api)
- [Android app](#android-app)
- [Deployment](#deployment)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Team](#team)

## Overview

Hooked is a workflow automation platform. Users connect third-party services, then build **workflows** on a visual canvas: a trigger, one or more reactions, and optional conditions that send the run down one branch or the other. The server watches the triggers and runs the workflows in the background.

| Concept | Meaning |
|---|---|
| **Service** | A third-party application the user connects to Hooked (Discord, GitHub, Gmail…) |
| **Action** | An event Hooked detects in a service: a message posted, a pull request merged, a scheduled time reached |
| **REAction** | A task Hooked performs in a service in response to an Action |
| **Condition** | A test on the values produced upstream (`equals`, `contains`, `is empty`…) that picks one of two branches |
| **Workflow** | A graph of nodes: one trigger (an Action), REActions and conditions. Values flow between nodes with `{{ node.key }}` templates |

The platform has three clients of one application server:

- **Web client**: sign up, connect services, build and manage workflows, follow their runs.
- **Android client**: browse workflows and pause or resume them (in development).
- **HTTP API**: everything the clients do, documented with OpenAPI.

Accounts use an email and password with email confirmation. Services are connected with OAuth 2.0, and their tokens are encrypted at rest (AES-256-GCM).

## Supported services

| Service | Connection | Actions | REActions |
|---|---|---|---|
| **Timer** | None | 2: on a weekly schedule, every *n* minutes | |
| **Discord** | OAuth 2.0 and the Hooked bot | 11: messages, reactions, members, slash commands, buttons, voice | 9: send messages and DMs, edit, delete, pin, react, kick, ban, timeout |
| **GitHub** | GitHub App (OAuth 2.0 and webhooks) | 25: pushes, branches, pull requests, reviews, issues, comments, releases, workflow runs, security alerts… | 20: issues, comments, labels, pull requests, merges, branches, files, releases, workflow dispatch, repositories, gists… |
| **Gmail** | OAuth 2.0 with Google | | 2: send an email, reply to an email |
| **Outlook Mail** | OAuth 2.0 with Microsoft, and Microsoft Graph change notifications | 2: new email, email flagged | 9: send, reply, forward, draft, move, delete, mark as read or unread, flag |

New services show up in the clients on their own: both read them from the server's catalogue. The full list of Actions and REActions, with their parameters and outputs, is in [docs/connectors.md](docs/connectors.md#connectors).

## Architecture

```mermaid
flowchart LR
  web["Web client<br/>React"]
  mobile["Android client<br/>Kotlin"]
  subgraph server["Application server (NestJS)"]
    api["API<br/>HTTP + webhooks"]
    worker["Worker<br/>triggers + execution"]
  end
  db[("PostgreSQL<br/>data + job queue")]
  third["Discord · GitHub · Gmail"]

  web --> api
  mobile --> api
  third -- "webhooks" --> api
  api --> db
  worker --> db
  worker -- "Gateway, REActions" --> third
```

- **The API** serves the clients: accounts, service connections, workflows and run history. It also receives GitHub webhooks. It never runs a workflow itself.
- **The worker** polls the triggers, listens to the Discord Gateway, and executes the queued runs. It also cleans up expired rows every hour.
- **PostgreSQL** is the only state they share. It holds the data and the job queue, so a worker can restart at any time without losing or duplicating a run: every event has a key, and an event already seen starts nothing.

Read [docs/architecture.md](docs/architecture.md) for the components, the flows and the guarantees, and [docs/worker.md](docs/worker.md) for how runs are scheduled and executed.

## Tech stack

| Part | Technologies |
|---|---|
| Application server | Node.js 24, TypeScript, NestJS (API and worker in one monorepo), Drizzle ORM, Vitest |
| Database | PostgreSQL 16, migrations with drizzle-kit |
| Web client | React 19, TypeScript, Vite, TanStack Router, React Flow, React Aria Components, Tailwind CSS 4, i18next (English, French) |
| Android client | Kotlin, Jetpack Compose, Material 3 |
| Infrastructure | Docker Compose, Caddy (HTTPS), GitHub Actions, GitHub Container Registry, Azure |

How we compared and picked each technology is in [docs/technology_choices.md](docs/technology_choices.md) and [ADR 0001](docs/adr/0001-backend-nestjs-typescript.md). The prototypes behind those choices are in [`poc/`](poc/).

## Getting started

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) with Docker Compose
- For local development: [Node.js 24](https://nodejs.org/) and [pnpm](https://pnpm.io/) (`corepack enable`)
- For the Android client: the Android SDK, or Android Studio (the Gradle wrapper downloads the JDK it needs)

### Configure

All configuration lives in one file at the root of the repository, `.env`. Docker Compose, the server and the web client all read it.

```bash
cp .env.example .env
```

Then fill in the values the server needs to start:

| Variable | How to get it |
|---|---|
| `POSTGRES_PASSWORD` | `openssl rand -hex 24` |
| `JWT_SECRET` | `openssl rand -base64 32` |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32` |
| `GITHUB_WEBHOOK_SECRET` | `openssl rand -hex 32` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | A Google Cloud OAuth client: [setup](docs/oauth.md#setting-up-google) |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` | A Discord application: [setup](docs/oauth.md#setting-up-discord) |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_APP_SLUG` | A GitHub App: [setup](docs/oauth.md#setting-up-github) |

Every other variable has a working default. Each one is described in [`.env.example`](.env.example).

> [!NOTE]
> PostgreSQL reads `POSTGRES_PASSWORD` only when its volume is created. To change it later, run `docker compose down -v`, which **deletes all data**.

### Run

```bash
docker compose up -d --build
```

The first build of the Android app takes several minutes. To start only the server and the web client, without the Android app:

```bash
docker compose up -d --build api worker web
```

`docker compose down` stops everything.

The `migrate` service applies the database migrations and exits, then the `api` and `worker` services start. Once they are up:

| Service | URL |
|---|---|
| Web client | http://localhost:8081 |
| API | http://localhost:8080/api/v1 |
| API reference (Swagger UI) | http://localhost:8080/api/docs |
| Android app (APK) | http://localhost:8081/client.apk |
| Mailpit (emails sent by the server) | http://localhost:8025 |

Register on the web client, then open Mailpit to follow the confirmation link. The ports come from `WEB_PORT`, `API_PORT` and `MAILPIT_UI_PORT` in `.env`.

## Local development

To work on the code with hot reload, run PostgreSQL and Mailpit in Docker and the rest with pnpm.
To install the Android app, see [Run the Android app after Docker Compose](#run-the-android-app-after-docker-compose).

### Prerequisites

- Docker with Docker Compose
- Node.js 24 or later (see `.nvmrc`)
- pnpm
- Android Studio, to work on the Android app or run it on an emulator ([installation](#install-android-studio))

**1. Database and email**

```bash
docker compose up -d postgres mailpit
```

**2. Application server** (from `server/`)

```bash
pnpm install
pnpm db:migrate      # apply the migrations
pnpm dev:api         # API on http://localhost:8080, with hot reload
pnpm dev:worker      # worker, in another terminal
```

After changing the schema in `libs/database/src/schema/`, generate a migration with `pnpm db:generate` (see [docs/data-model.md](docs/data-model.md#changing-the-schema)).

**3. Web client** (from `web-frontend/`)

```bash
pnpm install
pnpm dev             # http://localhost:8081
```

When the API changes, regenerate the client's types with `pnpm api:generate` (the API must be running). The web client has its own [README](web-frontend/README.md) for its structure and conventions.

**4. Android client** (from `mobile-frontend/`)

```bash
./gradlew assembleDebug
```

The APK is written to `app/build/outputs/apk/debug/`. You can also open `mobile-frontend/` in Android Studio and run it on an emulator.

### Useful scripts

| Where | Command | What it does |
|---|---|---|
| `server/` | `pnpm lint` · `pnpm typecheck` · `pnpm format` | Lint with oxlint, type-check, format with Prettier |
| `server/` | `pnpm build` | Build the API and the worker into `dist/` |
| `server/` | `pnpm openapi:generate` | Rewrite `server/openapi.json` from the code |
| `web-frontend/` | `pnpm lint` · `pnpm typecheck` · `pnpm format` | Same for the web client |
| `web-frontend/` | `pnpm build` · `pnpm preview` | Build the static bundle and serve it |

## Testing

| Where | Command | What it runs |
|---|---|---|
| `server/` | `pnpm test` | Unit tests |
| `server/` | `pnpm test:cov` | Unit tests with coverage |
| `server/` | `pnpm test:e2e` | End-to-end tests of the API and the worker, against a real database |
| `web-frontend/` | `pnpm test` | Component and route tests (Vitest, Testing Library) |

The end-to-end tests use a separate database, named by `TEST_DATABASE_URL`, which they empty on every run. Create it once, and the tests apply the migrations themselves:

```bash
docker compose exec postgres createdb -U hooked hooked_test
```

The user and database name in this command are the `.env.example` defaults (`POSTGRES_USER`, and `POSTGRES_DB` followed by `_test`). If you changed them, use your own values.

CI runs lint, type-check, build and unit tests for both projects, then the server's end-to-end tests, on every pull request and on every push to `main` and `dev`. It also checks that pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/).

## API

| | Production | Local |
|---|---|---|
| Base URL | `https://hooked.swedencentral.cloudapp.azure.com/api/v1` | `http://localhost:8080/api/v1` |
| Swagger UI | [/api/docs](https://hooked.swedencentral.cloudapp.azure.com/api/docs) | http://localhost:8080/api/docs |
| OpenAPI description | [/api/docs-json](https://hooked.swedencentral.cloudapp.azure.com/api/docs-json) | http://localhost:8080/api/docs-json |
| Health | [/api/health/live](https://hooked.swedencentral.cloudapp.azure.com/api/health/live) | http://localhost:8080/api/health/live |

`GET /api/v1/catalog` lists the available services with their Actions, REActions and conditions. Errors follow [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) (`application/problem+json`) with a stable `code`.

The OpenAPI description is committed as [`server/openapi.json`](server/openapi.json), and a test fails when it doesn't match the code. The contract for every route, with its errors, is in [docs/api.md](docs/api.md).

## Android app

### Install Android Studio

Android Studio brings everything the app needs: the JDK, the Android SDK, `adb` and the emulator. It is needed to work on the app or to use an emulator. To only install the app on a phone, skip to [On a phone](#on-a-phone-same-wi-fi).

1. **Download** the latest version from https://developer.android.com/studio and install it. An old version may refuse to open the project (it uses the Android Gradle Plugin 9.5.3).
   - Linux: extract the archive, then start `studio`:

     ```bash
     sudo tar -xzf android-studio-*.tar.gz -C /opt
     /opt/android-studio/bin/studio
     ```

   - macOS and Windows: run the installer.
2. **First start**: keep the *Standard* setup and accept th+74e licences. It downloads the SDK.
3. **Project**: on the welcome window, click *Open* and choose the **`mobile-frontend`** folder, not the root of the repository. Wait for the Gradle sync to finish (progress bar at the bottom right).

   The next two steps use the **Tools** menu, which only shows once a project is open:
   - Linux and Windows: the menus are hidden behind the **☰** button, at the top left of the window. Click it and *File, Edit, View… Tools* appear.
   - macOS: *Tools* is in the menu bar at the top of the screen.

4. **SDK**: *☰ → Tools → SDK Manager*.
   - *SDK Platforms* tab: check **Android 17 (API 37)**.
   - *SDK Tools* tab: check *Android SDK Platform-Tools* (`adb`) and *Android Emulator*.
   - Click *Apply* and wait for the download.
5. **Emulator**: *☰ → Tools → Device Manager* (or the phone icon in the right sidebar).
   - Click **+**, then *Create Virtual Device*.
   - Choose a phone, *Medium Phone* for example, then *Next*.
   - Choose an **API 37** system image (download it if asked), then *Finish*.
   - The emulator is now in the Device Manager list: **▶** starts it.

   Without a project open, both are on the welcome window: *More Actions → SDK Manager* and *More Actions → Virtual Device Manager*.

6. **Terminal**: add `adb` and the JDK to your shell (`~/.zshrc` or `~/.bashrc`), then open a new terminal. On Linux:

   ```bash
   export JAVA_HOME=/opt/android-studio/jbr
   export PATH="$PATH:$HOME/Android/Sdk/platform-tools"
   ```

   On macOS, the SDK is in `~/Library/Android/sdk`; on Windows, in `%LOCALAPPDATA%\Android\Sdk`.

On Linux, the emulator needs KVM. If it doesn't start or is very slow, run `sudo usermod -aG kvm $USER`, then log out and in again.

### Run the Android app after Docker Compose

Docker Compose runs the server. The app itself runs on an emulator, started from Android Studio, or on a phone. The ports below are the defaults of `.env`.

#### On the emulator, with Android Studio

1. Start the server and the web client. Android Studio builds the app, so Docker doesn't have to:

   ```bash
   docker compose up -d --build api worker web
   ```

2. Open `mobile-frontend` in Android Studio.
3. In the toolbar at the top, choose the emulator in the list of devices, then click **Run ▶**. Android Studio starts the emulator, then builds, installs and opens the app.
4. At the first sign-in, tap **Allow** when Android asks about nearby devices.

`./gradlew installDebug` in `mobile-frontend/` installs the app from a terminal, on an emulator already started. These builds don't read `.env`: the server address is `serverUrl` in `mobile-frontend/gradle.properties`, and the default works on the emulator.

#### On a phone (same Wi-Fi)

The phone downloads the app built by Docker. The address of the server is compiled into it:

1. In `.env`, set the address of the PC (`hostname -I` on Linux shows it):

   ```
   MOBILE_SERVER_URL=http://<IP of the PC>:8080
   ```

2. Build and start everything: `docker compose up -d --build`. The `mobile` container shows `Exited (0)` once the app is built, which is normal.
3. On the phone, open `http://<IP of the PC>:8081/client.apk`, download the file and install it. Android asks to allow installs from the browser.

The IP can change with the network: start again from step 1 when it does.

#### Create an account

1. On the login page of the app, tap **Create one** and fill in the form. Signing up on the web client works too.
2. On the PC, open the link of the confirmation email in Mailpit, http://localhost:8025.
3. Sign in on the app with the same email and password. The list is empty until you create a workflow on the web client.

#### Problems

| Symptom | Fix |
|---|---|
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The app was installed from the other source (Docker or Android Studio), which signs it with another key. Run `adb uninstall com.hooked`, then install again |
| `adb: no devices/emulators found` | Start the emulator first, and check with `adb devices` |
| "Can't reach the server" | Check that http://localhost:8080/api/health/live answers on the PC, that the app was built with the right server address, and that the "nearby devices" permission is allowed (*Settings → Apps → Hooked → Permissions*) |
| The phone can't open the download page | Some networks (schools, for example) block devices from reaching each other. Use the phone's hotspot, and set the PC's new IP |
| http://localhost:8081/client.apk gives a 404 | The app isn't built: run `docker compose up -d --build mobile`, and read the build errors it prints if it fails |
| `JAVA_HOME is not set` | See step 6 of the installation |
| Names in red in Android Studio, but the app builds | *☰ → File → Sync Project with Gradle Files*, then *☰ → Build → Assemble Project* |

## Deployment

Production runs at **https://hooked.swedencentral.cloudapp.azure.com**, on an Azure VM with Docker Compose. Caddy serves it over HTTPS: `/api/*` goes to the API and everything else to the web client.

Every merge on `main` is deployed automatically once CI passes:

```mermaid
flowchart LR
  merge["Merge on main"] --> ci["CI"] --> build["Build images"] --> ghcr["GHCR"] --> vm["Azure VM"]
```

The CD workflow builds the `api`, `worker`, `migrate` and `web` images, pushes them to the GitHub Container Registry tagged with the commit SHA, restarts the stack over SSH, and checks that the API answers over HTTPS. Setting up the VM, the secrets, and rolling back are explained in [docs/deployment.md](docs/deployment.md).

## Project structure

```text
.
├── server/                 Application server (NestJS monorepo, pnpm)
│   ├── apps/api/           HTTP API: auth, catalogue, services, workflows, runs, webhooks
│   ├── apps/worker/        Trigger polling, Discord Gateway, run execution, cleanup
│   ├── libs/               Shared libraries: connectors, database, engine, events, oauth, templating
│   ├── drizzle/            SQL migrations
│   └── openapi.json        Generated OpenAPI description
├── web-frontend/           Web client (React, Vite, pnpm)
├── mobile-frontend/        Android client (Kotlin, Jetpack Compose, Gradle)
├── deploy/                 Production stack: Docker Compose and Caddyfile
├── docs/                   Technical documentation
├── brand/                  Logo kit (SVG, PNG, WebP, EPS, ICO, web icons)
├── poc/                    Prototypes from the technology selection
├── docker-compose.yml      Local stack
└── .env.example            Configuration template
```

## Documentation

| Document | Content | Status |
|---|---|---|
| [Project management](docs/project_management.md) | Method, tools, roles, sprints, conventions | Available |
| [Technology choices](docs/technology_choices.md) | Comparison and final choice for front-end, back-end and persistence | Available |
| [Back-end technology selection](docs/backend_technology_selection.md) | Server needs, criteria, spike evidence, resulting stack, security, risks | Available |
| [Architecture decisions](docs/adr/) | Important decisions, alternatives considered, consequences and later revisions | Available: [ADR 0001 to 0012](docs/adr/README.md) |
| Workflow model and failure semantics | How workflows run and what happens when they fail | TODO |
| [Data model](docs/data-model.md) | Tables, relations, design and security choices, how external identities are linked to local users, how to change the schema | Available |
| [Connectors](docs/connectors.md) | Connector contract, lifecycle, rules, existing connectors, how to add one | Available |
| [Worker](docs/worker.md) | How workflows run: the run queue, trigger polling (cursors kept across restarts, no duplicate runs), the engine, stuck runs | Available |
| [OAuth2 connections](docs/oauth.md) | Connecting a service with OAuth2, token encryption, token refresh, Google setup | Available |
| [Deployment](docs/deployment.md) | Production on an Azure VM, the CD workflow, secrets, operating and rolling back | Available |
| `HOWTOCONTRIBUTE.md` | How to add a Service, an Action, a REAction or a workflow node | TODO |
| Accessibility audit report | Method, tools, screens, findings (WCAG AA) | TODO |

## Project management

We work with Scrum in one-week sprints. Planning, issues, pull requests and reviews all live on GitHub, in the GitHub Project "Area".

| Topic | Rule |
|---|---|
| [Architecture](docs/architecture.md) | Components, flows, guarantees, how to extend the server |
| [HTTP API](docs/api.md) | Every route, its body, its responses and its errors |
| [Connectors](docs/connectors.md) | The connector contract, every service, how to add one |
| [Worker](docs/worker.md) | Run queue, trigger polling, pushed Actions, execution, stuck runs |
| [OAuth 2.0 connections](docs/oauth.md) | Connecting services, token encryption and refresh, provider setup |
| [Data model](docs/data-model.md) | Tables, relations, design and security choices, changing the schema |
| [Deployment](docs/deployment.md) | Production VM, CD workflow, secrets, operations, rollback |
| [Technology choices](docs/technology_choices.md) | Front-end, back-end and database compared |
| [Back-end technology selection](docs/backend_technology_selection.md) | Server needs, criteria, prototype evidence, risks |
| [Architecture decisions](docs/adr/) | Decisions, alternatives considered, consequences |
| [Project management](docs/project_management.md) | Method, tools, roles, sprints, conventions |
| [Changelog](CHANGELOG.md) | Notable changes, release by release |

## Contributing

We work in one-week Scrum sprints. Issues, pull requests and reviews live on GitHub.

1. Pick an issue and assign it to yourself.
2. Create a branch named `type/number-component-short-title`, for example `feat/21-web-create-account`.
3. Commit with [Conventional Commits](https://www.conventionalcommits.org/): `feat: add account creation form`.
4. Open a pull request using the template, with `Closes #number`, and get an approving review from someone other than the author.

`main` is protected: no direct pushes. To add a service, an Action or a REAction, follow [Adding a connector](docs/connectors.md#adding-a-connector). The full conventions are in [docs/project_management.md](docs/project_management.md).

## Team

| Name | Role |
|---|---|
| Anastasia Poirier | Product Owner |
| Bastien Vignocchi | Scrum Master |
