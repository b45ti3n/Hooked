import { ConnectorsModule } from '@app/connectors';
import { Module } from '@nestjs/common';
import { ConnectionTokens } from './connection-tokens.js';
import { ConnectionsRepository } from './connections.repository.js';
import { DiscordOAuthClient } from './discord/discord-oauth.client.js';
import { GitHubOAuthClient } from './github/github-oauth.client.js';
import { GoogleOAuthClient } from './google/google-oauth.client.js';
import { MicrosoftOAuthClient } from './microsoft/microsoft-oauth.client.js';
import { OAuthProviders } from './oauth-providers.js';

/**
 * Connections to services with OAuth 2.0: the providers, and the stored tokens. Needs the
 * database module and a global `ConfigService` with `OAuthEnv`.
 */
@Module({
  imports: [ConnectorsModule],
  providers: [
    ConnectionsRepository,
    ConnectionTokens,
    GoogleOAuthClient,
    DiscordOAuthClient,
    GitHubOAuthClient,
    MicrosoftOAuthClient,
    OAuthProviders,
  ],
  exports: [ConnectionsRepository, ConnectionTokens, OAuthProviders],
})
export class OAuthModule {}
