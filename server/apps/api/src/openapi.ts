import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  type SchemaObject,
  SwaggerModule,
} from '@nestjs/swagger';
import { z } from 'zod';
import {
  PROBLEM_SCHEMA_NAME,
  problemSchema,
} from './common/schemas/problem.schema.js';

const config = new DocumentBuilder()
  .setTitle('Hooked API')
  .setDescription(
    'HTTP API of Hooked. The contract is docs/api.md; this description is generated from the code and committed as server/openapi.json.',
  )
  .setVersion('1.0')
  .addBearerAuth()
  .build();

/**
 * The OpenAPI description of the API. Served at `/api/docs-json` by `main.ts`, and written
 * to `server/openapi.json` by `openapi.spec.ts` (`pnpm openapi:generate`).
 * `app` must already have its global prefix (`configureApp`), so paths start with `/api/v1`.
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const document = SwaggerModule.createDocument(app, config);
  // Referenced by `@ApiProblem()` responses, which no decorator registers.
  document.components = {
    ...document.components,
    schemas: {
      ...document.components?.schemas,
      [PROBLEM_SCHEMA_NAME]: z.toJSONSchema(problemSchema, {
        target: 'openapi-3.0',
        io: 'output',
      }) as SchemaObject,
    },
  };
  return document;
}
