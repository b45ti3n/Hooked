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
import { GOOGLE_OAUTH } from './google.oauth.js';

/** Server-to-server calls to Google's OAuth2 endpoints. Touches no database. */
@Injectable()
export class GoogleOAuthClient implements OAuthProvider {
  readonly id = 'google';
  readonly identityScopes = GOOGLE_OAUTH.identityScopes;
  private readonly clientId: string;
  private readonly clientSecret: string;

  constructor(config: ConfigService<OAuthEnv, true>) {
    this.clientId = config.get('GOOGLE_CLIENT_ID', { infer: true });
    this.clientSecret = config.get('GOOGLE_CLIENT_SECRET', { infer: true });
  }

  authorizationUrl(request: AuthorizationRequest): string {
    const url = new URL(GOOGLE_OAUTH.authorizationUrl);
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', request.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', request.scopes.join(' '));
    url.searchParams.set('state', request.state);
    url.searchParams.set('code_challenge', request.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    // Without it there is no refresh token, and the worker can't act after an hour.
    url.searchParams.set('access_type', 'offline');
    // Google sends a refresh token only on a consent screen.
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

  /** The email address of the account the access token belongs to. */
  async fetchAccountLabel(accessToken: string): Promise<string> {
    const response = await this.send(GOOGLE_OAUTH.userInfoUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) throw new OAuthProviderError(`http_${response.status}`);
    const body = (await response.json().catch(() => ({}))) as {
      email?: unknown;
    };
    if (typeof body.email !== 'string') {
      throw new OAuthProviderError('no_email');
    }
    return body.email;
  }

  /** Revoking the refresh token also ends the access tokens made with it. */
  async revoke(tokens: StoredTokens): Promise<void> {
    const token = tokens.refreshToken ?? tokens.accessToken;
    const response = await this.send(GOOGLE_OAUTH.revokeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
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
    const response = await this.send(GOOGLE_OAUTH.tokenUrl, {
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
      scopes: typeof body.scope === 'string' ? body.scope.split(' ') : [],
    };
  }

  /**
   * A request to Google. Not reaching Google, or no answer within `timeoutMs`, is an
   * `OAuthProviderError` too: callers handle every failure of the provider the same way.
   */
  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(GOOGLE_OAUTH.timeoutMs),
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
