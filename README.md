# AREA

A software suite inspired by IFTTT and Zapier, built as an Epitech project. Users connect third-party services and create workflows that run automatically: when something happens in one service (an **Action**), the application does something in another one (a **REAction**).

The product has three parts:

- an **application server** that implements all the features and exposes an HTTP API,
- a **web client** to use the application from a browser,
- a **mobile client** (Android) to list, enable, disable and monitor workflows.

## Table of contents

1. [How it works](#how-it-works)
2. [Team](#team)
3. [Technology choices](#technology-choices)
4. [Getting started](#getting-started)
5. [Public API](#public-api)
6. [Additional features](#additional-features)
7. [Documentation](#documentation)
8. [Project management](#project-management)
9. [Contributing](#contributing)
10. [Milestones](#milestones)

## How it works

| Concept | Meaning |
|---|---|
| **Service** | A third-party application the user has an account on (offers at least one Action and one REAction) |
| **Action** | An event detected by the product in a service (a message posted, a file added, a deadline coming up) |
| **REAction** | A task the product performs in a service in response to an Action |
| **AREA** | The smallest workflow: one Action connected to one REAction |
| **Workflow** | A chain of nodes: one trigger (the Action), one or several reactions, and an optional condition that sends the execution into one of two branches |
| **Hook** | The part of the server that detects Actions and starts the matching workflow, even when no client is open |

Users can create and confirm an account, authenticate with a username and password or through an external identity provider (OpenID Connect), subscribe to services, and grant the access the application needs to act on their behalf (OAuth 2.0). Workflows are built from the web client. The mobile client consumes and monitors them.

## Team

| Name | Role |
|---|---|
| Anastasia Poirier | Product Owner |
| Bastien Vignocchi | Scrum Master |
| Groupe | Developer |

## Technology choices

Each choice is documented with the options compared, the criteria (including security) and the evidence behind the decision.

| Area | Choice | Evidence |
|---|---|---|
| Back-end | Node.js + NestJS (TypeScript) | [`poc/backend/`](poc/backend/) |
| Front-end (web) | React (Vite + TypeScript) | [`poc/frontend-web/`](poc/frontend-web/) |
| Front-end (mobile) | Kotlin (native Android) | [`poc/mobile-client/`](poc/mobile-client/) |
| Persistence | PostgreSQL, with Drizzle ORM and drizzle-kit migrations | [`poc/database/`](poc/database/) |

The comparison, the security criteria and the final decision are in [docs/technology_choices.md](docs/technology_choices.md).

## Getting started

Copy `.env.example` to `.env`, set `POSTGRES_PASSWORD` and `JWT_SECRET` (`openssl rand -base64 32`), then build and start everything:

```bash
cp .env.example .env
docker compose up -d --build     # or: make
```

The first build of the Android app takes several minutes. To start only the server and the web client, run `make no-mobile` (or `docker compose up -d --build api worker web`). `make down` stops everything.

The `migrate` service applies the database migrations and exits, then the `api` and `worker` services start. Once they are up:

| Service | URL |
|---|---|
| Application server (API) | http://localhost:8080/api/v1 (OpenAPI UI at http://localhost:8080/api/docs) |
| Web client | http://localhost:8081 |
| Android app (APK) | http://localhost:8081/client.apk |
| Mailpit (emails sent by the server) | http://localhost:8025 |

The ports come from `API_PORT`, `WEB_PORT` and `MAILPIT_UI_PORT` in `.env`. The worker isn't published on the host.

To install the Android app, see [Run the Android app after Docker Compose](#run-the-android-app-after-docker-compose).

### Prerequisites

- Docker with Docker Compose
- Node.js 24 or later (see `.nvmrc`)
- pnpm
- Android Studio, to work on the Android app or run it on an emulator ([installation](#install-android-studio))

### Database

PostgreSQL runs in Docker. The schema is created by migrations, so an empty database becomes the full schema with one command.

1. Create the environment file from its example, if not done yet. It is the only one: Docker Compose and the server (run with pnpm from `server/`) both read it. `DATABASE_URL` and `TEST_DATABASE_URL` are built from `POSTGRES_*` and `DB_PORT` with `${VAR}` references, so a value is changed in one place.

   ```bash
   cp .env.example .env
   ```

2. Start PostgreSQL and wait until it is `healthy`:

   ```bash
   docker compose up -d postgres mailpit
   docker compose ps
   ```

3. Apply the migrations:

   ```bash
   cd server
   pnpm install
   pnpm db:migrate
   ```

Check the result with `docker compose exec postgres psql -U area -d area -c '\dt'`: it lists the 14 tables described in [docs/data-model.md](docs/data-model.md).

PostgreSQL reads `POSTGRES_PASSWORD` only the first time it starts, when the volume is empty. If you change the password later, reset the database with `docker compose down -v` (this deletes all data), then run steps 2 and 3 again.

Changing the schema is explained in [docs/data-model.md](docs/data-model.md#changing-the-schema).

### Connecting Gmail

The server needs a Google OAuth client, a Discord application, a GitHub App and a key to encrypt the users' tokens. Set `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_APP_SLUG` and `GITHUB_WEBHOOK_SECRET` in `.env`: without them it does not start. Ask the team for them, or create them as explained in [docs/oauth.md](docs/oauth.md#setting-up-google), [docs/oauth.md](docs/oauth.md#setting-up-discord) and [docs/oauth.md](docs/oauth.md#setting-up-github).

### Emails in development

Docker Compose also starts [Mailpit](https://mailpit.axllent.org), which catches every email the server sends (`SMTP_URL=smtp://localhost:1025` in `.env`). Read them at http://localhost:8025, for example to follow the confirmation link after registering.

### End-to-end tests

The server's e2e tests (`pnpm test:e2e` in `server/`) run against a separate database, which they empty, named by `TEST_DATABASE_URL` in `.env`. Create it once; the tests apply the migrations themselves:

```bash
docker compose exec postgres createdb -U area area_test
```

### Install Android Studio

Android Studio brings everything the app needs: the JDK, the Android SDK, `adb` and the emulator. It is needed to work on the app or to use an emulator. To only install the app on a phone, skip to [On a phone](#on-a-phone-same-wi-fi).

1. **Download** the latest version from https://developer.android.com/studio and install it. An old version may refuse to open the project (it uses the Android Gradle Plugin 9.5.3).
   - Linux: extract the archive, then start `studio`:

     ```bash
     sudo tar -xzf android-studio-*.tar.gz -C /opt
     /opt/android-studio/bin/studio
     ```

   - macOS and Windows: run the installer.
2. **First start**: keep the *Standard* setup and accept the licences. It downloads the SDK.
3. **SDK**: in *Tools → SDK Manager → SDK Platforms*, check **Android 17 (API 37)**. In *SDK Tools*, check *Android SDK Platform-Tools* (`adb`) and *Android Emulator*. Click *Apply*.
4. **Emulator**: in *Tools → Device Manager*, click **+**, *Create Virtual Device*, choose a phone (*Medium Phone* for example) and an API 37 image, then *Finish*.
5. **Project**: *File → Open*, choose the **`mobile-frontend`** folder, not the root of the repository. Wait for the Gradle sync to finish.
6. **Terminal**: add `adb` and the JDK to your shell (`~/.zshrc` or `~/.bashrc`), then open a new terminal. On Linux:

   ```bash
   export JAVA_HOME=/opt/android-studio/jbr
   export PATH="$PATH:$HOME/Android/Sdk/platform-tools"
   ```

   On macOS, the SDK is in `~/Library/Android/sdk`; on Windows, in `%LOCALAPPDATA%\Android\Sdk`.

On Linux, the emulator needs KVM. If it doesn't start or is very slow, run `sudo usermod -aG kvm $USER`, then log out and in again.

### Run the Android app after Docker Compose

Docker Compose starts the server and **builds** the app, but doesn't run it: it has to be installed on an emulator or a phone. The `mobile` container shows `Exited (0)` once the build is done, which is normal.

```bash
make                     # or: docker compose up -d --build
docker compose ps -a     # api and web are "Up", mobile is "Exited (0)"
```

The app is a debug build. The address of the server, `MOBILE_SERVER_URL` in `.env`, is compiled into it: the default only works on an emulator running on the same PC. The ports below are the defaults of `.env`.

#### On the emulator

1. Start the emulator: *Device Manager → ▶*.
2. Download the app and install it:

   ```bash
   curl -o /tmp/client.apk http://localhost:8081/client.apk
   adb install -r /tmp/client.apk
   ```

3. Open **Area** in the list of apps. At the first sign-in, tap **Allow** when Android asks about nearby devices.

#### On a phone (same Wi-Fi)

1. In `.env`, set the address of the PC (`hostname -I` on Linux shows it):

   ```
   MOBILE_SERVER_URL=http://<IP of the PC>:8080
   ```

2. Build the app again: `docker compose up -d --build mobile`.
3. On the phone, open `http://<IP of the PC>:8081/client.apk`, download the file and install it. Android asks to allow installs from the browser.

The IP can change with the network: start again from step 1 when it does.

#### From Android Studio

To work on the app. It uses the server started by Docker Compose, without the APK built by Docker:

1. Start the server and the web client only: `make no-mobile`.
2. Open `mobile-frontend` in Android Studio, choose the emulator in the toolbar and click **Run ▶**.

`./gradlew installDebug` in `mobile-frontend/` does the same from a terminal. These builds don't read `.env`: the server address is `serverUrl` in `mobile-frontend/gradle.properties`.

#### Create an account

The app can't create one yet:

1. Sign up on the web client, http://localhost:8081.
2. Open the link of the confirmation email in Mailpit, http://localhost:8025.
3. Sign in on the app with the same email and password. The list is empty until you create a workflow on the web client.

#### Problems

| Symptom | Fix |
|---|---|
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The app was installed from the other source (Docker or Android Studio), which signs it with another key. Run `adb uninstall com.area`, then install again |
| `adb: no devices/emulators found` | Start the emulator first, and check with `adb devices` |
| "Can't reach the server" | Check that http://localhost:8080/api/health/live answers on the PC, that the app was built with the right server address, and that the "nearby devices" permission is allowed (*Settings → Apps → Area → Permissions*) |
| The phone can't open the download page | Some networks (schools, for example) block devices from reaching each other. Use the phone's hotspot, and set the PC's new IP |
| http://localhost:8081/client.apk gives a 404 | The app isn't built: run `make`, and read the build errors it prints if it fails |
| `JAVA_HOME is not set` | See step 6 of the installation |
| Names in red in Android Studio, but the app builds | *File → Sync Project with Gradle Files*, then *Build → Assemble Project* |

## Public API

TODO: where the OpenAPI description is served, where to browse it, and the endpoint that describes the available Services, Actions and REActions.

## Additional features

TODO: the features selected from the catalogue, with the owner of each one and where each acceptance criterion can be observed.

## Documentation

| Document | Content | Status |
|---|---|---|
| [Project management](docs/project_management.md) | Method, tools, roles, sprints, conventions | Available |
| [Technology choices](docs/technology_choices.md) | Comparison and final choice for front-end, back-end and persistence | Available |
| [Back-end technology selection](docs/backend_technology_selection.md) | Server needs, criteria, spike evidence, resulting stack, security, risks | Available |
| [Architecture decisions](docs/adr/) | Important decisions, alternatives considered, consequences and later revisions | Available: [ADR 0001](docs/adr/0001-backend-nestjs-typescript.md) |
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
| Work breakdown | Epic, then Story, then Task |
| Branches | `type/number-component-short-title`, for example `feat/21-web-create-account` |
| Commits | `type: message`, for example `feat: add account creation form` |
| Pull requests | Use the template, write `Closes #number`, one reviewer minimum |
| Main branch | Protected, no direct push |

The full description is in [docs/project_management.md](docs/project_management.md).

## Contributing

1. Pick an issue from the current sprint and assign it to yourself.
2. Create a branch from the issue, named after the convention above.
3. Commit your work, then open a pull request with `Closes #number`.
4. Ask a teammate to review it, then merge once it is approved.

Adding Services, Actions, REActions and workflow nodes is explained in `HOWTOCONTRIBUTE.md` (TODO).

## Milestones

| Milestone | Due | Goal |
|---|---|---|
| Plan | 1 week after the start | Technology selection, additional features, architecture questions, task breakdown, method and tools |
| MVP | 4 weeks after the start | End-to-end product that can be deployed, with a workflow containing a trigger, at least two reactions and one condition |
| Final | 17 january | Complete product, documentation, post-mortem, presentation and defense |