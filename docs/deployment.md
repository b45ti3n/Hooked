# Deployment

Production runs on one Azure VM (Azure for Students) with Docker Compose. Every merge on `main` is deployed by GitHub Actions once CI has passed.

```mermaid
flowchart LR
    main[merge on main] --> CI --> build[CD: build images] --> GHCR
    build --> deploy[CD: deploy over SSH] --> VM
    GHCR -- docker compose pull --> VM
    subgraph VM[Azure VM]
        Caddy -- /api/* --> api
        Caddy -- everything else --> web
        api --> postgres
        worker --> postgres
    end
```

Files:
- `.github/workflows/cd.yml`: builds the `api`, `worker`, `migrate` and `web` images, pushes them to GHCR (`ghcr.io/b45ti3n/hooked-*`, tagged with the commit SHA and `latest`), copies `deploy/` to the VM, pulls and restarts.
- `deploy/docker-compose.yml`: the production stack. Images only, no build. Only Caddy publishes ports (80, 443); Mailpit is replaced by a real SMTP server.
- `deploy/Caddyfile`: HTTPS (Let's Encrypt, renewed by Caddy) and routing. The web client and the API share one origin, `https://<DOMAIN>`.

## 1. The VM

Azure for Students limits the regions you can deploy to (Policy → Assignments → *Allowed resource deployment regions*), and many free sizes are `NotAvailableForSubscription`. To see which free sizes are open in each allowed region, in Cloud Shell:

```bash
SUB=$(az account show --query id -o tsv)
for r in uaenorth francecentral italynorth swedencentral spaincentral; do
  echo "== $r"
  az rest --method get \
    --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.Compute/skus" \
    --url-parameters api-version=2021-07-01 "\$filter=location eq '$r'" \
  | jq -r '.value[] | select(.resourceType == "virtualMachines")
      | select(.name | IN("Standard_B1s","Standard_B2ats_v2","Standard_B2pts_v2"))
      | [.name, ((.restrictions | map(.reasonCode) | join(",")) | if . == "" then "AVAILABLE" else . end)] | @tsv'
done
```

The portal may not offer a region the API accepts: create the VM from Cloud Shell. A new subscription must first register the providers:

```bash
az provider register --namespace Microsoft.Network --wait
az provider register --namespace Microsoft.Compute --wait

az group create -n <group> -l swedencentral
az vm create -g <group> -n hooked-vm -l swedencentral \
  --image Canonical:ubuntu-24_04-lts:server:latest \
  --size Standard_B2ats_v2 \
  --admin-username azureuser --ssh-key-values "<your public key>" \
  --os-disk-size-gb 64 --storage-sku Premium_LRS \
  --public-ip-sku Standard --public-ip-address-dns-name <label> \
  --nsg-rule SSH
az vm open-port -g <group> -n hooked-vm --port 80,443 --priority 1010
```

`Standard_B2ats_v2` (x64, 1 GiB) with a 64 GiB P6 disk stays in the free tier (750 h/month). The domain is `<label>.<region>.cloudapp.azure.com`.

On the VM:

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER

# 1 GiB of RAM: add 2 GB of swap
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

mkdir ~/hooked
```

## 2. The production environment

`~/hooked/.env` on the VM, readable only by its owner (`chmod 600`). It is never in the repository nor in GitHub. The api and worker containers get every variable of it, so a new server variable only needs a line here. `docker-compose.yml` sets the values that depend on the stack itself: `DATABASE_URL`, `API_URL`, `WEB_URL`, the ports, `NODE_ENV` and `TRUST_PROXY`. The `.env` can't override those.

```bash
DOMAIN=<label>.<region>.cloudapp.azure.com

POSTGRES_USER=hooked
POSTGRES_PASSWORD=          # openssl rand -hex 24 (URL-safe: it goes in DATABASE_URL)
POSTGRES_DB=hooked

JWT_SECRET=                 # openssl rand -base64 32
TOKEN_ENCRYPTION_KEY=       # openssl rand -base64 32. Never change it: the stored OAuth tokens become unreadable

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
DISCORD_BOT_TOKEN=
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
# MICROSOFT_TENANT=common   # who may connect Outlook (see oauth.md)
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITHUB_APP_SLUG=
GITHUB_WEBHOOK_SECRET=      # openssl rand -hex 32

# Required in production. Port 587: Azure blocks outbound port 25.
# URL-encode the user and password (@ is %40).
MAIL_FROM=Hooked <the-sender-address>
SMTP_URL=smtp://<user>:<password>@<smtp-host>:587
```

At the OAuth providers (see [oauth.md](oauth.md)), add the production redirect URIs:
- Google: `https://<DOMAIN>/api/v1/services/gmail/connection/callback` and, for "Sign in with Google", `https://<DOMAIN>/api/v1/auth/oidc/google/callback`
- Discord: `https://<DOMAIN>/api/v1/services/discord/connection/callback`
- Microsoft: `https://<DOMAIN>/api/v1/services/outlook/connection/callback`

Microsoft Graph sends the Outlook notifications to `https://<DOMAIN>/api/v1/webhooks/outlook`: `deploy/docker-compose.yml` gives the worker that URL (`OUTLOOK_NOTIFICATION_URL`), and Caddy must let Graph reach it like any API route.

## 3. GitHub

A key used only by the workflow, on your computer:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/hooked_deploy -N "" -C github-actions-hooked-deploy
ssh-copy-id -i ~/.ssh/hooked_deploy.pub azureuser@<DOMAIN>
ssh-keyscan -t ed25519 <DOMAIN>     # the value of DEPLOY_KNOWN_HOSTS
```

In the repository, Settings → Secrets and variables → Actions:

| Kind | Name | Value |
|---|---|---|
| Variable | `DEPLOY_HOST` | `<DOMAIN>` |
| Variable | `DEPLOY_USER` | `azureuser` |
| Secret | `DEPLOY_SSH_KEY` | the content of `~/.ssh/hooked_deploy` (the private key) |
| Secret | `DEPLOY_KNOWN_HOSTS` | the output of `ssh-keyscan` |

`DEPLOY_HOST` is also built into the web client (`VITE_API_BASE_URL=https://<DOMAIN>/api/v1`): changing it needs a new deployment.

## Deploying

- Automatic: merge on `main`. CD starts when CI succeeds on that push.
- By hand: Actions → CD → *Run workflow* on `main`, to redeploy without a change.

The deploy job ends by calling `https://<DOMAIN>/api/health/live`: it fails if the API isn't reachable over HTTPS.

On the VM, in `~/hooked`:

```bash
docker compose ps                    # state of the services
docker compose logs -f api worker    # logs (10 MB × 3 files kept per service)
docker compose up -d                 # restart the last deployed images (latest)
```

To roll back, on the VM: `IMAGE_TAG=<older sha> docker compose up -d` (every image pushed by CD is kept in GHCR under its commit SHA). A rollback doesn't undo the database migrations, and the next merge on `main` deploys again.
