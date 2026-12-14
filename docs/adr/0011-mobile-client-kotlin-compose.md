# ADR 0011: Build the mobile client as a native Android app in Kotlin with Jetpack Compose

| | |
|---|---|
| Status | Accepted (evidence incomplete, see Confirmation) |
| Date | 2026-11-30 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [Technology choices, section 6](../technology_choices.md#6-front-end-mobile-kotlin) |
| Evidence | [`poc/mobile-client/`](../../poc/mobile-client/): Kotlin, Flutter and React Native POCs. The three spike reports are not filled in |
| Related | [ADR 0005](0005-auth-jwt-and-rotating-refresh-tokens.md) (mobile tokens), [ADR 0010](0010-web-api-client-from-openapi.md) (the contract) |

## Context

The subject asks for an **Android** client. Its scope is smaller than the web client's: sign in, list workflows, enable and disable them, and monitor their runs. It does not include the workflow builder. It must connect services through OAuth (the server redirects back to `area://…`), keep the user signed in with a refresh token sent in the body ([ADR 0005](0005-auth-jwt-and-rotating-refresh-tokens.md)), and talk to a server whose address the user sets.

Three candidates were planned with the same two checkpoints (run on an emulator, call `GET /status` and display it): Kotlin, Flutter and React Native. The POCs exist; their reports were not written.

## Decision drivers

1. Android is the only target platform.
2. Native access to platform security: encrypted storage for the refresh token, the system browser for OAuth (RFC 8252).
3. Typed, null-safe code for the API models.
4. Little to share with the web client: no builder on mobile.
5. Build an installable APK in the project's Docker Compose.

## Considered options

1. **Kotlin with Jetpack Compose**
2. Flutter (Dart)
3. React Native (TypeScript)

## Decision

**The mobile client is a native Android app in Kotlin, with Jetpack Compose and Material 3**, in `mobile-frontend/` (Gradle with a version catalog, `minSdk 24`, `targetSdk 37`). Its colors and screens follow the web client's design.

Planned, not yet in the code: a typed HTTP client (Retrofit or Ktor with `kotlinx.serialization`), models generated from `server/openapi.json`, the refresh token in encrypted storage (Android Keystore), and OAuth through Custom Tabs with the `area://` redirect.

### Why

- **One platform** (driver 1): Kotlin is Google's recommended language for Android; a cross-platform layer would add a toolchain for no second platform.
- **Platform security without bridges** (driver 2): Keystore, Custom Tabs and AppAuth are first-class in Kotlin; in Flutter and React Native they go through plugins.
- **Typed and null-safe** (driver 3), with coroutines for network calls.
- **Sharing with the web client brings little** (driver 4): React Native's main advantage, reusing React code, matters most for the builder, which mobile doesn't have. The API contract is shared through OpenAPI instead ([ADR 0010](0010-web-api-client-from-openapi.md)).

## Consequences

### Positive

- The app uses Android's own components, accessibility services and security APIs directly.
- Compose gives a declarative UI close to how the team writes React.

### Negative

- **A second language in the project.** Kotlin code can't be reviewed by everyone, and no client code is shared with the web.
- The front-end spike chose React partly for "mobile reuse"; that reason is gone ([ADR 0008](0008-web-client-react-vite-typescript.md)).
- No iOS client without a rewrite. The subject doesn't ask for one.
- **The decision rests on reasoning, not recorded evidence**: the spike reports are empty.

### Neutral

- If the networking library choice (Retrofit or Ktor) matters enough to argue about, it gets its own ADR.

## Confirmation

The decision is confirmed when:

1. The Kotlin, Flutter and React Native spike reports in `poc/mobile-client/` are filled in with the checkpoints and ratings.
2. The app signs in, refreshes its token and lists workflows against a running server.
3. An OAuth connection started from the app comes back through `area://` and the service shows as connected.

## Pros and cons of the options

### Kotlin + Jetpack Compose (chosen)

- Good: Native APIs and security; Google's recommended stack; typed and null-safe.
- Bad: Second language; Android only; no code shared with the web.

### Flutter

- Good: One codebase for Android and iOS; fast hot reload; typed (Dart).
- Bad: A third language (Dart); platform security through plugins; its own rendering, not native widgets.

### React Native

- Good: TypeScript and React, shared with the web team; possible shared logic.
- Bad: Native modules for Keystore and Custom Tabs; a JavaScript bridge to debug; the reusable part (the builder) isn't on mobile.

## Revisit when

Write a new ADR that supersedes this one if the spike reports, once written, show Kotlin failing a checkpoint another candidate passes, or if an iOS client becomes a requirement.
