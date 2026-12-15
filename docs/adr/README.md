# Architecture decision records

An architecture decision record (ADR) keeps one important decision: its context, the options considered, the choice and its consequences. ADRs explain why the code is the way it is.

| # | Decision | Status | Date |
|---|---|---|---|
| [0001](0001-backend-nestjs-typescript.md) | Build the application server with NestJS on Node.js, in TypeScript | Accepted | 2026-11-30 |
| [0002](0002-persistence-postgresql.md) | Store all the data in PostgreSQL | Accepted | 2026-11-30 |
| [0003](0003-job-queue-in-postgresql.md) | Run the job queue and the trigger state in PostgreSQL, with no broker | Accepted | 2026-12-10 |
| [0004](0004-zod-schemas-for-validation-and-openapi.md) | Validate requests and generate the OpenAPI description from Zod schemas | Accepted | 2026-12-09 |
| [0005](0005-auth-jwt-and-rotating-refresh-tokens.md) | Authenticate users with short-lived JWT access tokens and rotating refresh tokens | Accepted | 2026-12-11 |
| [0006](0006-oauth-provider-clients-and-token-encryption.md) | Connect services with in-house OAuth 2.0 provider clients, and encrypt their tokens in the application | Accepted | 2026-12-10 |
| [0007](0007-pushed-actions-gateway-and-webhooks.md) | Receive Discord and GitHub Actions as pushed events, not by polling | Accepted | 2026-12-12 |
| [0008](0008-web-client-react-vite-typescript.md) | Build the web client as a React single-page app, with Vite and TypeScript | Accepted | 2026-11-30 |
| [0009](0009-web-app-foundation.md) | Base the web client on TanStack Router, React Aria Components, Tailwind CSS and i18next | Accepted | 2026-12-09 |
| [0010](0010-web-api-client-from-openapi.md) | Generate the web client's API types from the server's OpenAPI description | Accepted | 2026-12-07 |
| [0011](0011-mobile-client-kotlin-compose.md) | Build the mobile client as a native Android app in Kotlin with Jetpack Compose | Accepted (evidence incomplete) | 2026-11-30 |
| [0012](0012-deployment-single-vm-docker-compose.md) | Deploy to one virtual machine with Docker Compose, behind Caddy, from GitHub Actions | Accepted | 2026-12-12 |

## Rules

- One decision per file, named `NNNN-short-title.md`, numbered in order.
- Sections: Context, Decision drivers, Considered options, Decision, Consequences, Confirmation, Pros and cons of the options, Revisit when. Copy [0001](0001-backend-nestjs-typescript.md) as a starting point.
- Status is one of `Proposed`, `Accepted`, `Superseded by NNNN`, `Rejected`.
- **An accepted ADR is not rewritten.** To change a decision, write a new ADR, then set the old one to `Superseded by NNNN`. Fixing typos and links is fine.
- Long comparisons belong in a separate document (for example [backend_technology_selection.md](../backend_technology_selection.md)); the ADR links to it and stays short enough to read in five minutes.
- A decision that starts as a GitHub issue with the `Decision` template ends as an ADR; link the issue in the ADR.
