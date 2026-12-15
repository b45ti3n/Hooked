import { validateEnv } from './env.validation.js';

const valid = {
  DATABASE_URL: 'postgresql://area:secret@localhost:5433/area',
  JWT_SECRET: 'x'.repeat(32),
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  WEB_URL: 'http://localhost:8081/',
  MAIL_FROM: 'Hooked <no-reply@localhost>',
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  DISCORD_CLIENT_ID: 'discord-client-id',
  DISCORD_CLIENT_SECRET: 'discord-client-secret',
  DISCORD_BOT_TOKEN: 'discord-bot-token',
  GITHUB_CLIENT_ID: 'github-client-id',
  GITHUB_CLIENT_SECRET: 'github-client-secret',
  GITHUB_APP_SLUG: 'area-app',
  GITHUB_WEBHOOK_SECRET: 'a-webhook-secret-of-some-length',
  MICROSOFT_CLIENT_ID: 'microsoft-client-id',
  MICROSOFT_CLIENT_SECRET: 'microsoft-client-secret',
};

describe('validateEnv', () => {
  it('accepts a development environment without SMTP, with defaults', () => {
    expect(validateEnv(valid)).toMatchObject({
      NODE_ENV: 'development',
      API_PORT: 8080,
      WEB_URL: 'http://localhost:8081',
    });
  });

  it('refuses an encryption key that is not 32 bytes', () => {
    expect(() =>
      validateEnv({
        ...valid,
        TOKEN_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64'),
      }),
    ).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it('refuses a short GitHub webhook secret, or an App slug GitHub would not give', () => {
    expect(() =>
      validateEnv({ ...valid, GITHUB_WEBHOOK_SECRET: 'short' }),
    ).toThrow(/GITHUB_WEBHOOK_SECRET/);
    expect(() =>
      validateEnv({ ...valid, GITHUB_APP_SLUG: 'Area App' }),
    ).toThrow(/GITHUB_APP_SLUG/);
  });

  it('refuses a short JWT secret', () => {
    expect(() => validateEnv({ ...valid, JWT_SECRET: 'too-short' })).toThrow(
      /JWT_SECRET/,
    );
  });

  it('requires SMTP in production, so emails are never only logged there', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production' })).toThrow(
      /SMTP_URL/,
    );
    expect(
      validateEnv({
        ...valid,
        NODE_ENV: 'production',
        SMTP_URL: 'smtps://u:p@smtp.example.com',
      }),
    ).toMatchObject({ NODE_ENV: 'production' });
  });

  it('accepts only the known STARTTLS modes', () => {
    expect(
      validateEnv({ ...valid, SMTP_STARTTLS: 'opportunistic' }),
    ).toMatchObject({ SMTP_STARTTLS: 'opportunistic' });
    expect(() => validateEnv({ ...valid, SMTP_STARTTLS: 'off' })).toThrow(
      /SMTP_STARTTLS/,
    );
  });
});
