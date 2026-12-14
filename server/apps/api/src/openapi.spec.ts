import type { INestApplication } from '@nestjs/common';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import type { OpenAPIObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { configureApp } from './app.setup.js';
import { createOpenApiDocument } from './openapi.js';

/**
 * Generates the OpenAPI description from the code and compares it with the committed
 * `server/openapi.json`, the contract the clients and the contract tests read.
 * After changing a route: `pnpm openapi:generate` rewrites the file. In CI, Vitest never
 * writes it, so a file that wasn't regenerated fails here.
 *
 * No database: the app is initialised but never queries (the pg pool connects lazily).
 */
describe('OpenAPI description', () => {
  let app: INestApplication;
  let document: OpenAPIObject;

  beforeAll(async () => {
    // Fixed values, whatever the root .env says: only the routes end up in the document.
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DATABASE_URL', 'postgresql://openapi@localhost:1/unused_test');
    vi.stubEnv('JWT_SECRET', 'openapi-secret-of-at-least-32-characters');
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 1).toString('base64'));
    vi.stubEnv('GOOGLE_CLIENT_ID', 'openapi-google-client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'openapi-google-client-secret');
    vi.stubEnv('DISCORD_CLIENT_ID', 'openapi-discord-client-id');
    vi.stubEnv('DISCORD_CLIENT_SECRET', 'openapi-discord-client-secret');
    vi.stubEnv('DISCORD_BOT_TOKEN', 'openapi-discord-bot-token');
    vi.stubEnv('GITHUB_CLIENT_ID', 'openapi-github-client-id');
    vi.stubEnv('GITHUB_CLIENT_SECRET', 'openapi-github-client-secret');
    vi.stubEnv('GITHUB_APP_SLUG', 'openapi-area');
    vi.stubEnv('GITHUB_WEBHOOK_SECRET', 'openapi-github-webhook-secret');
    vi.stubEnv('WEB_URL', 'http://localhost:8081');
    vi.stubEnv('MAIL_FROM', 'Hooked <no-reply@localhost>');
    vi.stubEnv('SMTP_URL', undefined);

    // Imported now: ConfigModule.forRoot() reads the environment when AppModule loads.
    const { AppModule } = await import('./app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailTransport)
      .useValue(new InMemoryMailTransport())
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
    document = createOpenApiDocument(app);
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('matches the committed server/openapi.json', async () => {
    await expect(`${JSON.stringify(document, null, 2)}\n`).toMatchFileSnapshot(
      '../../../openapi.json',
    );
  });

  it('describes the success response of every operation', () => {
    const missing = operations(document).flatMap(({ name, responses }) => {
      const success = Object.entries(responses).filter(([status]) =>
        /^[23]\d\d$/.test(status),
      );
      if (success.length === 0) return [`${name}: no 2xx or 3xx response`];
      return success
        .filter(
          ([status, response]) =>
            !['204', '302'].includes(status) && !hasSchema(response),
        )
        .map(([status]) => `${name} ${status}: no schema`);
    });
    expect(missing).toEqual([]);
  });

  it('describes every error as a problem', () => {
    const wrong = operations(document).flatMap(({ name, responses }) =>
      Object.entries(responses)
        .filter(([status]) => /^[45]\d\d$/.test(status))
        .filter(([, response]) => !isProblem(response))
        .map(([status]) => `${name} ${status}`),
    );
    expect(wrong).toEqual([]);
  });
});

interface Operation {
  name: string;
  responses: Record<string, unknown>;
}

const METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;

function operations(document: OpenAPIObject): Operation[] {
  return Object.entries(document.paths).flatMap(([path, item]) =>
    METHODS.flatMap((method) => {
      const operation = item[method];
      return operation
        ? [
            {
              name: `${method.toUpperCase()} ${path}`,
              responses: operation.responses as Record<string, unknown>,
            },
          ]
        : [];
    }),
  );
}

interface ResponseWithContent {
  content?: Record<string, { schema?: unknown }>;
}

function hasSchema(response: unknown): boolean {
  const { content = {} } = response as ResponseWithContent;
  return Object.values(content).some((media) => media.schema !== undefined);
}

function isProblem(response: unknown): boolean {
  const { content = {} } = response as ResponseWithContent;
  const schema = content['application/problem+json']?.schema as
    { $ref?: string } | undefined;
  return schema?.$ref === '#/components/schemas/Problem';
}
