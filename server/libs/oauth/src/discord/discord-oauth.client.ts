import { DISCORD_BOT_PERMISSIONS } from '@app/connectors';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { OAuthEnv } from '../oauth.env.js';
import {
  type AuthorizationRequest,
  type OAuthProvider,
  OAuthProviderError,
  type OAuthTokens,
  type StoredTokens,
} from '../oauth-provider.js';
import { DISCORD_OAUTH } from './discord.oauth.js';

/**
 * Server-to-server calls to Discord's OAuth2 endpoints. Touches no database. Connecting
 * also adds the Hooked bot to a server the user picks on the consent page.
 */
@Injectable()
export class DiscordOAuthClient implements OAuthProvider {
  readonly id = 'discord';
  readonly identityScopes = DISCORD_OAUTH.identityScopes;
  private readonly clientId: string;
  private readonly clientSecret: string;

  constructor(config: ConfigService<OAuthEnv, true>) {
    this.clientId = config.get('DISCORD_CLIENT_ID', { infer: true });
    this.clientSecret = config.get('DISCORD_CLIENT_SECRET', { infer: true });
  }

  authorizationUrl(request: AuthorizationRequest): string {
    const url = new URL(DISCORD_OAUTH.authorizationUrl);
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', request.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set(
      'scope',
      [...request.scopes, ...DISCORD_OAUTH.installScopes].join(' '),
    );
    url.searchParams.set('state', request.state);
    url.searchParams.set('code_challenge', request.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    // What the bot may do in the server it is added to.
    url.searchParams.set('permissions', DISCORD_BOT_PERMISSIONS.toString());
    // Added to a server (0), not to the user's account.
    url.searchParams.set('integration_type', '0');
    // Show the consent page each time, so reconnecting can add the bot to another server.
    url.searchParams.set('prompt', 'consent');
    return url.toString();
  }

  exchangeCode(
    code: string,
    codeVerifier: string,
    redirectUri: string,
  ): Promise<OAuthTokens> {
    return this.requestTokens({
      grant_type: 'authorization_code',
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
    });
  }

  refresh(refreshToken: string): Promise<OAuthTokens> {
    return this.requestTokens({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  /** The display name of the account, else its username. */
  async fetchAccountLabel(accessToken: string): Promise<string> {
    const response = await this.send(DISCORD_OAUTH.userUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) throw new OAuthProviderError(`http_${response.status}`);
    const body = (await response.json().catch(() => ({}))) as {
      username?: unknown;
      global_name?: unknown;
    };
    const label =
      typeof body.global_name === 'string' ? body.global_name : body.username;
    if (typeof label !== 'string') throw new OAuthProviderError('no_username');
    return label;
  }

  /** Revoking the refresh token also ends the access tokens made with it. */
  async revoke(tokens: StoredTokens): Promise<void> {
    const token = tokens.refreshToken ?? tokens.accessToken;
    const response = await this.send(DISCORD_OAUTH.revokeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token,
        client_id: this.clientId,
        client_secret: this.clientSecret,
      }),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: unknown;
      };
      throw new OAuthProviderError(
        typeof body.error === 'string' ? body.error : `http_${response.status}`,
      );
    }
  }

  private async requestTokens(
    params: Record<string, string>,
  ): Promise<OAuthTokens> {
    const response = await this.send(DISCORD_OAUTH.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        ...params,
        client_id: this.clientId,
        client_secret: this.clientSecret,
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
      scope?: unknown;
      error?: unknown;
    };
    if (!response.ok || typeof body.access_token !== 'string') {
      throw new OAuthProviderError(
        typeof body.error === 'string' ? body.error : `http_${response.status}`,
      );
    }
    const expiresIn = typeof body.expires_in === 'number' ? body.expires_in : 0;
    return {
      accessToken: body.access_token,
      refreshToken:
        typeof body.refresh_token === 'string' ? body.refresh_token : undefined,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      scopes:
        typeof body.scope === 'string'
          ? body.scope.split(' ').filter(Boolean)
          : [],
    };
  }

  /** A request to Discord. Not reaching it, or a timeout, is an `OAuthProviderError` too. */
  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(DISCORD_OAUTH.timeoutMs),
      });
    } catch (error) {
      throw new OAuthProviderError(
        error instanceof Error && error.name === 'TimeoutError'
          ? 'timeout'
          : 'network_error',
      );
    }
  }
}
