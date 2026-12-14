# ADR 0012: Deploy to one virtual machine with Docker Compose, behind Caddy, from GitHub Actions

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-12 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [Deployment](../deployment.md) |
| Evidence | `.github/workflows/cd.yml`, `deploy/docker-compose.yml`, `deploy/Caddyfile`; PR [#140](https://github.com/b45ti3n/Area/pull/140) |
| Related | [ADR 0005](0005-auth-jwt-and-rotating-refresh-tokens.md) (same-site cookie), [ADR 0007](0007-pushed-actions-gateway-and-webhooks.md) (public webhook URL) |

## Context

The subject requires the whole product to build and run with `docker compose up`, and the MVP must be deployable. The stack is five long-running containers (PostgreSQL, API, worker, web, plus a reverse proxy) and a one-shot `migrate` job. Production needs:

- HTTPS, with a certificate renewed without anyone thinking about it.
- A public URL for OAuth redirects and GitHub webhooks.
- The web client and the API on the same site, so the `SameSite=Strict` refresh cookie is sent ([ADR 0005](0005-auth-jwt-and-rotating-refresh-tokens.md)).
- A deployment on every merge to `main`, only after CI passed, and a way back.

The team has Azure for Students credit, no budget, and no one dedicated to operations.

## Decision drivers

1. Production as close as possible to development (the same Compose model).
2. Free, within student credit.
3. Automatic HTTPS and one origin for the web client and the API.
4. Deployment from CI, with images tested once and promoted, and a one-command rollback.
5. Little to learn and operate.
6. Secrets kept off the repository and off GitHub where possible.

## Considered options

1. **One Azure VM running Docker Compose, Caddy in front, images from GHCR, deployed over SSH by GitHub Actions**
2. A managed container platform (Azure Container Apps, App Service) with a managed PostgreSQL
3. A hosting platform outside Azure (Render, Fly.io, Railway)
4. Kubernetes (AKS or k3s on a VM)

## Decision

**Production is one Azure VM (`Standard_B2ats_v2`, free tier, Ubuntu 24.04) running `deploy/docker-compose.yml`.**

- **Images.** On every push to `main` that passed CI, `cd.yml` builds the `api`, `worker`, `migrate` and `web` images and pushes them to GHCR, tagged with the commit SHA and `latest`. Nothing is built on the VM.
- **Deploy.** The workflow copies `deploy/` to the VM over SSH (a deploy-only key, pinned host key), pulls the images and restarts them, then fails unless `https://<DOMAIN>/api/health/live` answers.
- **Caddy** is the only service with published ports (80, 443). It obtains and renews the Let's Encrypt certificate, and serves one origin: `/api/*` to the API, everything else to the web client.
- **`migrate`** runs before the API and the worker start, as in development.
- **Secrets** live in `~/hooked/.env` on the VM (`chmod 600`), never in the repository or in GitHub. GitHub holds only the SSH key and the host.
- **Rollback**: `IMAGE_TAG=<older sha> docker compose up -d` on the VM.

### Why

- **Same model as development** (driver 1): the production file differs from the root one only in using images, Caddy and a real SMTP server. Every developer already knows how to read it.
- **Free** (driver 2): the B2ats_v2 size with a 64 GiB disk stays in the free tier. Managed container apps and a managed PostgreSQL would consume the credit quickly.
- **Caddy** (driver 3) does HTTPS with no configuration beyond the domain, and makes the single origin a few lines.
- **Images built once in CI** (driver 4) are the ones deployed and the ones kept for rollback.
- **Kubernetes** answers scaling and self-healing problems AREA does not have, at a high learning cost (driver 5).

## Consequences

### Positive

- `git merge` to `main` is the whole release process; a failed health check fails the deployment visibly.
- The web client and the API share one origin, so the refresh cookie and CORS are simple in production.
- Every deployed version stays available in GHCR for rollback.

### Negative

- **A single machine**: no redundancy. A VM outage, or a full disk, stops everything; a deployment restarts the containers (short downtime, and Discord events missed meanwhile, [ADR 0007](0007-pushed-actions-gateway-and-webhooks.md)).
- **1 GiB of RAM** needs 2 GB of swap for the stack; Node.js processes are the largest consumers ([ADR 0001](0001-backend-nestjs-typescript.md)).
- **The database is on the VM's disk**, with no automated backup. Losing the disk loses the data, and losing `.env` loses `TOKEN_ENCRYPTION_KEY` ([ADR 0006](0006-oauth-provider-clients-and-token-encryption.md)).
- A rollback does not undo migrations: a migration must stay compatible with the previous image.
- The VM's OS updates, Docker and swap are ours to maintain. Azure for Students limits regions and sizes.
- The API's address is baked into the web image at build time (`VITE_API_BASE_URL`), so changing the domain needs a new build.

### Neutral

- Moving to a managed platform later reuses the same images; only `deploy/` and the CD job change.

## Confirmation

The decision is confirmed when:

- The CD job ends green, including the HTTPS health check, after a merge to `main`.
- A rollback to a previous SHA has been tried once, following [deployment.md](../deployment.md).
- The production `.env` and `deploy/docker-compose.yml` list every variable the API and the worker require at startup (each app refuses to start without them).

## Pros and cons of the options

### One VM + Docker Compose + Caddy (chosen)

- Good: Same model as development; free; automatic HTTPS; simple rollback.
- Bad: Single point of failure; no managed backups; we maintain the OS.

### Azure Container Apps / App Service + managed PostgreSQL

- Good: Managed runtime, backups, scaling, no OS to patch.
- Bad: Consumes student credit; a different model from development; more Azure-specific configuration.

### Render, Fly.io, Railway

- Good: Very simple deploys; managed databases.
- Bad: Free tiers sleep or expire, which breaks a worker and webhooks that must always run; another account outside the school's Azure.

### Kubernetes

- Good: Self-healing, rolling updates, scaling.
- Bad: Far more to learn and run than AREA needs; does not fit 1 GiB of RAM.

## Revisit when

Write a new ADR that supersedes this one if the product needs availability beyond one machine, if the data becomes worth a managed database with backups, or if the student credit ends.
