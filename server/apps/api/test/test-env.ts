import { ROOT_ENV_FILE } from '@app/shared';
import { config } from 'dotenv';
import { expand } from 'dotenv-expand';

/**
 * Points the app at the test database. Values already in the environment (CI) win over
 * the root .env. Refuses any database whose name doesn't end in `_test`, because the tests
 * empty it.
 */
export function loadTestEnv(): string {
  expand(config({ path: ROOT_ENV_FILE, quiet: true }));

  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is missing: see .env.example at the root',
    );
  }
  if (!new URL(url).pathname.endsWith('_test')) {
    throw new Error(
      'TEST_DATABASE_URL must name a database ending in _test: the e2e tests empty it',
    );
  }

  process.env.DATABASE_URL = url;
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET ??= 'e2e-secret-of-at-least-32-characters';
  process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 1).toString('base64');
  process.env.WEB_URL ??= 'http://localhost:8081';
  process.env.MAIL_FROM ??= 'Hooked <no-reply@localhost>';
  process.env.GOOGLE_CLIENT_ID ??= 'test-google-client-id';
  process.env.GOOGLE_CLIENT_SECRET ??= 'test-google-client-secret';
  process.env.DISCORD_CLIENT_ID ??= 'test-discord-client-id';
  process.env.DISCORD_CLIENT_SECRET ??= 'test-discord-client-secret';
  process.env.DISCORD_BOT_TOKEN ??= 'test-discord-bot-token';
  process.env.GITHUB_CLIENT_ID ??= 'test-github-client-id';
  process.env.GITHUB_CLIENT_SECRET ??= 'test-github-client-secret';
  process.env.GITHUB_APP_SLUG ??= 'area-test';
  process.env.GITHUB_WEBHOOK_SECRET ??= 'test-github-webhook-secret';
  process.env.MICROSOFT_CLIENT_ID ??= 'test-microsoft-client-id';
  process.env.MICROSOFT_CLIENT_SECRET ??= 'test-microsoft-client-secret';
  process.env.DISCORD_GATEWAY_ENABLED = 'false';
  return url;
}
