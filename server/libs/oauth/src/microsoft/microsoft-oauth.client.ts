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
import { MICROSOFT_OAUTH, normalizeMicrosoftScope } from './microsoft.oauth.js';

/**
 * Server-to-server calls to the Microsoft identity platform (v2.0), for the services that
 * act through Microsoft Graph (Outlook). Touches no database.
 *
 * Quirks handled here:
 * - Scopes come back as full Graph URIs or short names, in any case: they are normalized
 *   (`normalizeMicrosoftScope`), and the connectors name them short and in lower case.
 * - Every refresh returns a new refresh token, which replaces the stored one.
 * - There is no endpoint to revoke one app's grant: `revoke` does nothing, and the user
 *   removes Hooked from their account's app permissions.
 */
@Injectable()
export class MicrosoftOAuthClient implements OAuthProvider {
  readonly id = 'microsoft';
  readonly identityScopes = MICROSOFT_OAUTH.identityScopes;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly tenant: string;

  constructor(config: ConfigService<OAuthEnv, true>) {
    this.clientId = config.get('MICROSOFT_CLIENT_ID', { infer: true });
    this.clientSecret = config.get('MICROSOFT_CLIENT_SECRET', { infer: true });
    this.tenant = config.get('MICROSOFT_TENANT', { infer: true });
  }

  authorizationUrl(request: AuthorizationRequest): string {
    const url = new URL(MICROSOFT_OAUTH.authorizationUrl(this.tenant));
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', request.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('response_mode', 'query');
    url.searchParams.set('scope', request.scopes.join(' '));
    url.searchParams.set('state', request.state);
    url.searchParams.set('code_challenge', request.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('prompt', 'select_account');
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

  /** Without `scope`, the new token has the scopes of the original consent. */
  refresh(refreshToken: string): Promise<OAuthTokens> {
    return this.requestTokens({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  /** The account's email address, or its sign-in name when it has no mailbox address. */
  async fetchAccountLabel(accessToken: string): Promise<string> {
    const response = await this.send(MICROSOFT_OAUTH.meUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) throw new OAuthProviderError(`http_${response.status}`);
    const body = (await response.json().catch(() => ({}))) as {
      mail?: unknown;
      userPrincipalName?: unknown;
    };
    const label =
      typeof body.mail === 'string' && body.mail !== ''
        ? body.mail
        : body.userPrincipalName;
    if (typeof label !== 'string' || label === '') {
      throw new OAuthProviderError('no_email');
    }
    return label;
  }

  /**
   * Microsoft has no endpoint to revoke one app's grant (only to sign the user out
   * everywhere, which is not ours to do). The tokens are already deleted, so Hooked can no
   * longer act; the user can remove Hooked from their account's app permissions.
   */
  async revoke(_tokens: StoredTokens): Promise<void> {}

  private async requestTokens(
    params: Record<string, string>,
  ): Promise<OAuthTokens> {
    const response = await this.send(MICROSOFT_OAUTH.tokenUrl(this.tenant), {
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
          ? body.scope
              .split(' ')
              .filter((scope) => scope !== '')
              .map(normalizeMicrosoftScope)
          : [],
    };
  }

  /**
   * A request to Microsoft. Not reaching it, or no answer within `timeoutMs`, is an
   * `OAuthProviderError` too: callers handle every failure of the provider the same way.
   */
  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(MICROSOFT_OAUTH.timeoutMs),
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
