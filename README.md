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

The `migrate` service brings the database schema up to date and exits. Then the `api`, `worker` and `web` services start:

| Service | URL |
|---|---|
| Web client | http://localhost:8081 |
| API | http://localhost:8080/api/v1 |
| API reference (Swagger UI) | http://localhost:8080/api/docs |
| Mailpit, the emails sent by the server | http://localhost:8025 |

Register on the web client, then open Mailpit to follow the confirmation link. The ports come from `WEB_PORT`, `API_PORT` and `MAILPIT_UI_PORT` in `.env`.

## Local development

To work on the code with hot reload, run PostgreSQL and Mailpit in Docker and the rest with pnpm.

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

| Document | Content |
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
