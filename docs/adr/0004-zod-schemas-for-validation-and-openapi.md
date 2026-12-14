# ADR 0004: Validate requests and generate the OpenAPI description from Zod schemas

| | |
|---|---|
| Status | Accepted |
| Date | 2026-12-09 (recorded 2026-12-14) |
| Deciders | AREA team |
| Full analysis | [Back-end technology selection, section 8](../backend_technology_selection.md#8-the-resulting-stack), [`server/AGENTS.md`](../../server/AGENTS.md) |
| Evidence | `apps/api/src/common/pipes/schema-validation.pipe.ts`, `apps/api/src/openapi.spec.ts`; PR [#101](https://github.com/b45ti3n/Area/pull/101), [#125](https://github.com/b45ti3n/Area/pull/125) |
| Related | Settles the validation library left open in [ADR 0001](0001-backend-nestjs-typescript.md#confirmation) (point 1); used by [ADR 0010](0010-web-api-client-from-openapi.md) |

## Context

TypeScript types are erased at runtime: a request body that is not validated is not checked at all. Every route of the API needs runtime validation, with errors the clients can map to fields, and the OpenAPI description must come from the same source so that it never drifts from the code. Two clients (React, Kotlin) depend on that description.

ADR 0001 left the choice open between NestJS's classic DTO classes with `class-validator`, and a Standard Schema library such as Zod, provided the OpenAPI document stays generated. NestJS 12 supports both: `ValidationPipe` for `class-validator`, `StandardSchemaValidationPipe` for Zod, Valibot or ArkType.

## Decision drivers

1. One definition per request shape: it validates, types the handler and documents the route.
2. Unknown fields refused, and a `422` with one entry per problem and a JSON Pointer to the field.
3. The OpenAPI description generated, and checked in CI against the code.
4. Schemas usable outside NestJS: in the worker, the engine, the environment check, and possibly the web client.
5. Little boilerplate for a team new to decorators.

## Considered options

1. **Zod schemas through `StandardSchemaValidationPipe` and `@Body({ schema })`**
2. DTO classes with `class-validator` and `class-transformer`, through `ValidationPipe`
3. JSON Schema with ajv for everything

## Decision

**Every request and response shape of the API is a Zod schema.**

- Bodies and query strings go through one global `SchemaValidationPipe` (`APP_PIPE`), built on `StandardSchemaValidationPipe`. Objects are strict: an unknown field is `unknown_field`. A failure is `422 validation_failed` with `errors[]` (`path`, `code`, `params`), described in [api.md](../api.md#errors).
- Every route documents its success response with a Zod schema (`@ApiResponse({ status, standardSchema })`) and each error with `@ApiProblem(status, codes)`. `openapi.spec.ts` fails on a route that doesn't.
- The generated description is committed as `server/openapi.json`; `pnpm openapi:generate` updates it and CI fails when it is stale. E2e tests check responses against it (`expectToMatchContract`).
- The environment of each app is validated with Zod at startup: an app with a missing or wrong variable refuses to start.
- The workflow definition shape (`definitionSchema` in `libs/engine`) is Zod too. The params of each Action and REAction stay JSON Schema in the catalogue, because clients read them to build forms; ajv checks them.

### Why

- **One schema, three uses** (driver 1): validation, the handler's type (`z.infer`) and the OpenAPI body. With `class-validator`, the class, its decorators and `@ApiProperty` repeat each field.
- **Plain values** (driver 4): a Zod schema is an object, importable by the worker and the engine without NestJS or decorator metadata.
- **Error format** (driver 2): Zod issues map directly to our `errors[]` codes (`too_short`, `invalid_format`, `unknown_field`…).
- **Less boilerplate** (driver 5): no classes, no `class-transformer`, no `reflect-metadata` per DTO.

## Consequences

### Positive

- The OpenAPI description cannot drift: a route without a documented response fails a test, a stale `openapi.json` fails CI.
- The web client's API types are generated from that file ([ADR 0010](0010-web-api-client-from-openapi.md)), so a change to a schema reaches the client as a type error.
- Validation errors have the same shape on every route.

### Negative

- Most NestJS tutorials and examples still use `class-validator`: the team follows the official validation page and `server/AGENTS.md`.
- Two schema languages in the server: Zod for requests and responses, JSON Schema for catalogue params.
- Committing `openapi.json` adds a step to every route change.

### Neutral

- Any Standard Schema library would plug into the same pipe; switching from Zod would not touch the controllers' structure.

## Confirmation

- `openapi.spec.ts` covers every route; CI fails when `openapi.json` is stale.
- E2e tests check `422` responses and match bodies against the contract (`apps/api/test/contract.ts`).

## Pros and cons of the options

### Zod with `StandardSchemaValidationPipe` (chosen)

- Good: One definition validates, types and documents; usable outside Nest.
- Good: Strict objects and detailed issues for a precise `422`.
- Limit: Fewer examples than `class-validator`; a newer Nest integration.

### `class-validator` DTOs

- Good: The NestJS classic, most documented.
- Bad: Each field written in a class, in validator decorators and in `@ApiProperty`.
- Bad: Tied to classes and decorator metadata; awkward in plain functions such as the engine.

### JSON Schema with ajv everywhere

- Good: The same language as the catalogue params; standard.
- Bad: No TypeScript type from the schema without another tool; verbose to write by hand.

## Revisit when

Write a new ADR that supersedes this one if `@nestjs/swagger` stops generating request or response bodies from Standard Schema, or if the team decides to share the request schemas with the web client as a package instead of generating types from `openapi.json`.
