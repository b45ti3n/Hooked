import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation.js';

/** A ConfigService for unit tests, with a random encryption key. */
export function testConfig(): ConfigService<Env, true> {
  const values: Partial<Env> = {
    TOKEN_ENCRYPTION_KEY: randomBytes(32),
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
    DISCORD_CLIENT_ID: 'discord-client-id',
    DISCORD_CLIENT_SECRET: 'discord-client-secret',
    DISCORD_BOT_TOKEN: 'discord-bot-token',
    GITHUB_CLIENT_ID: 'github-client-id',
    GITHUB_CLIENT_SECRET: 'github-client-secret',
    GITHUB_APP_SLUG: 'area-test',
    GITHUB_WEBHOOK_SECRET: 'github-webhook-secret',
    API_URL: 'http://api.test',
    WEB_URL: 'http://web.test',
  };
  return {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>;
}
