import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { OAuthEnv } from './oauth.env.js';

/** A ConfigService for unit tests, with a random encryption key. */
export function testOAuthConfig(): ConfigService<OAuthEnv, true> {
  const values: OAuthEnv = {
    TOKEN_ENCRYPTION_KEY: randomBytes(32),
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
    DISCORD_CLIENT_ID: 'discord-client-id',
    DISCORD_CLIENT_SECRET: 'discord-client-secret',
    DISCORD_BOT_TOKEN: 'discord-bot-token',
    GITHUB_CLIENT_ID: 'github-client-id',
    GITHUB_CLIENT_SECRET: 'github-client-secret',
    GITHUB_APP_SLUG: 'area-test',
    MICROSOFT_CLIENT_ID: 'microsoft-client-id',
    MICROSOFT_CLIENT_SECRET: 'microsoft-client-secret',
    MICROSOFT_TENANT: 'common',
  };
  return {
    get: (key: keyof OAuthEnv) => values[key],
  } as unknown as ConfigService<OAuthEnv, true>;
}
