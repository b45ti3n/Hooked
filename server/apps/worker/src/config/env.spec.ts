import { validateEnv } from './env.js';

const DATABASE_URL = 'postgresql://area:secret@localhost:5433/area';
const KEY = Buffer.alloc(32, 7);
/** What the worker can't start without. */
const REQUIRED = {
  DATABASE_URL,
  TOKEN_ENCRYPTION_KEY: KEY.toString('base64'),
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  DISCORD_CLIENT_ID: 'discord-id',
  DISCORD_CLIENT_SECRET: 'discord-secret',
  DISCORD_BOT_TOKEN: 'bot-token',
  GITHUB_CLIENT_ID: 'github-id',
  GITHUB_CLIENT_SECRET: 'github-secret',
  GITHUB_APP_SLUG: 'area-app',
  MICROSOFT_CLIENT_ID: 'microsoft-id',
  MICROSOFT_CLIENT_SECRET: 'microsoft-secret',
};

describe('worker validateEnv', () => {
  it('defaults to development on port 8082, running 4 runs at a time', () => {
    expect(validateEnv(REQUIRED)).toEqual({
      NODE_ENV: 'development',
      WORKER_PORT: 8082,
      DATABASE_URL,
      WORKER_CONCURRENCY: 4,
      DISCORD_GATEWAY_ENABLED: true,
      TOKEN_ENCRYPTION_KEY: KEY,
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 'secret',
      DISCORD_CLIENT_ID: 'discord-id',
      DISCORD_CLIENT_SECRET: 'discord-secret',
      DISCORD_BOT_TOKEN: 'bot-token',
      GITHUB_CLIENT_ID: 'github-id',
      GITHUB_CLIENT_SECRET: 'github-secret',
      GITHUB_APP_SLUG: 'area-app',
      MICROSOFT_CLIENT_ID: 'microsoft-id',
      MICROSOFT_CLIENT_SECRET: 'microsoft-secret',
      MICROSOFT_TENANT: 'common',
    });
  });

  it('reads where Microsoft Graph sends the Outlook notifications, only over HTTPS', () => {
    expect(
      validateEnv({
        ...REQUIRED,
        OUTLOOK_NOTIFICATION_URL:
          'https://hooked.example.com/api/v1/webhooks/outlook_mail',
      }),
    ).toMatchObject({
      OUTLOOK_NOTIFICATION_URL:
        'https://hooked.example.com/api/v1/webhooks/outlook_mail',
    });
    expect(() =>
      validateEnv({
        ...REQUIRED,
        OUTLOOK_NOTIFICATION_URL:
          'http://localhost:8080/api/v1/webhooks/outlook_mail',
      }),
    ).toThrow(/OUTLOOK_NOTIFICATION_URL/);
    expect(
      validateEnv({ ...REQUIRED, OUTLOOK_NOTIFICATION_URL: '' }),
    ).toMatchObject({ OUTLOOK_NOTIFICATION_URL: undefined });
  });

  it('refuses a Microsoft tenant that is not a name', () => {
    expect(() =>
      validateEnv({ ...REQUIRED, MICROSOFT_TENANT: '../common' }),
    ).toThrow(/MICROSOFT_TENANT/);
  });

  it('reads the port and the concurrency from the environment', () => {
    expect(
      validateEnv({
        ...REQUIRED,
        WORKER_PORT: '9000',
        WORKER_CONCURRENCY: '2',
      }),
    ).toMatchObject({ WORKER_PORT: 9000, WORKER_CONCURRENCY: 2 });
  });

  it('refuses a port that is not one', () => {
    expect(() => validateEnv({ ...REQUIRED, WORKER_PORT: 'abc' })).toThrow(
      /WORKER_PORT/,
    );
    expect(() => validateEnv({ ...REQUIRED, WORKER_PORT: '70000' })).toThrow(
      /WORKER_PORT/,
    );
  });

  it('needs a PostgreSQL URL', () => {
    expect(() => validateEnv({ ...REQUIRED, DATABASE_URL: undefined })).toThrow(
      /DATABASE_URL/,
    );
    expect(() =>
      validateEnv({ ...REQUIRED, DATABASE_URL: 'mysql://localhost/area' }),
    ).toThrow(/DATABASE_URL/);
  });

  it('refuses a concurrency below 1', () => {
    expect(() => validateEnv({ ...REQUIRED, WORKER_CONCURRENCY: '0' })).toThrow(
      /WORKER_CONCURRENCY/,
    );
  });

  it('needs the OAuth key and client, to act with the connected services', () => {
    expect(() =>
      validateEnv({ ...REQUIRED, TOKEN_ENCRYPTION_KEY: 'c2hvcnQ=' }),
    ).toThrow(/TOKEN_ENCRYPTION_KEY/);
    expect(() =>
      validateEnv({ ...REQUIRED, GOOGLE_CLIENT_ID: undefined }),
    ).toThrow(/GOOGLE_CLIENT_ID/);
  });
});
