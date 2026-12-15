import { Injectable } from '@nestjs/common';
import { DiscordOAuthClient } from './discord/discord-oauth.client.js';
import { GitHubOAuthClient } from './github/github-oauth.client.js';
import { GoogleOAuthClient } from './google/google-oauth.client.js';
import { MicrosoftOAuthClient } from './microsoft/microsoft-oauth.client.js';
import type { OAuthProvider } from './oauth-provider.js';

/** Every OAuth provider, by id: the `auth.provider` of a connector points here. */
@Injectable()
export class OAuthProviders {
  private readonly providers: Map<string, OAuthProvider>;

  constructor(
    google: GoogleOAuthClient,
    discord: DiscordOAuthClient,
    github: GitHubOAuthClient,
    microsoft: MicrosoftOAuthClient,
  ) {
    this.providers = new Map<string, OAuthProvider>([
      [google.id, google],
      [discord.id, discord],
      [github.id, github],
      [microsoft.id, microsoft],
    ]);
  }

  get(id: string): OAuthProvider {
    const provider = this.providers.get(id);
    if (!provider) throw new Error(`No OAuth provider ${id}`);
    return provider;
  }
}
