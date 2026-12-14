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
import { GITHUB_OAUTH } from './github.oauth.js';

/** When a token that doesn't expire is said to: the App has expiring tokens switched off. */
const NEVER = new Date('9999-12-31T00:00:00.000Z');

/**
 * Server-to-server calls to GitHub's OAuth endpoints, for the Hooked GitHub App: user access
 * tokens, which act as the user in the repositories the App is installed on. Touches no
 * database.
 *
 * GitHub answers a refused token request with `200` and an `error` field; a refresh token
 * GitHub no longer accepts is `bad_refresh_token`, given as `invalid_grant` like the
 * other providers, so the connection is marked `needs_reauth`.
 */
@Injectable()
export class GitHubOAuthClient implements OAuthProvider {
  readonly id = 'github';
  readonly identityScopes = GITHUB_OAUTH.identityScopes;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly appSlug: string;

  constructor(config: ConfigService<OAuthEnv, true>) {
    this.clientId = config.get('GITHUB_CLIENT_ID', { infer: true });
    this.clientSecret = config.get('GITHUB_CLIENT_SECRET', { infer: true });
    this.appSlug = config.get('GITHUB_APP_SLUG', { infer: true });
  }

  authorizationUrl(request: AuthorizationRequest): string {
    const url = new URL(GITHUB_OAUTH.authorizationUrl);
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', request.redirectUri);
    url.searchParams.set('state', request.state);
    url.searchParams.set('code_challenge', request.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    // No `scope`: a GitHub App's permissions are set in its settings.
    return url.toString();
  }

  exchangeCode(
    code: string,
    codeVerifier: string,
    redirectUri: string,
  ): Promise<OAuthTokens> {
    return this.requestTokens({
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

  /** The login of the account, such as `octocat`. */
  async fetchAccountLabel(accessToken: string): Promise<string> {
    const response = await this.api('/user', accessToken);
    if (!response.ok) throw new OAuthProviderError(`http_${response.status}`);
    const body = (await response.json().catch(() => ({}))) as {
      login?: unknown;
    };
    if (typeof body.login !== 'string')
      throw new OAuthProviderError('no_login');
    return body.login;
  }

  /**
   * Deletes the grant, which revokes every token of it. GitHub takes only an access
   * token: one that has expired (after 8 hours) is first renewed with the refresh token.
   */
  async revoke(tokens: StoredTokens): Promise<void> {
    let status = await this.deleteGrant(tokens.accessToken);
    if (status === 404 && tokens.refreshToken) {
      const renewed = await this.refresh(tokens.refreshToken);
      status = await this.deleteGrant(renewed.accessToken);
    }
    if (status !== 204) throw new OAuthProviderError(`http_${status}`);
  }

  /**
   * The App's installation page when the user has installed it nowhere: without an
   * installation, no repository sends its events and the REActions reach none.
   */
  async setupUrl(accessToken: string): Promise<string | undefined> {
    const response = await this.api(
      '/user/installations?per_page=1',
      accessToken,
    );
    if (!response.ok) throw new OAuthProviderError(`http_${response.status}`);
    const body = (await response.json().catch(() => ({}))) as {
      total_count?: unknown;
    };
    return body.total_count === 0
      ? GITHUB_OAUTH.installUrl(this.appSlug)
      : undefined;
  }

  private async deleteGrant(accessToken: string): Promise<number> {
    const credentials = Buffer.from(
      `${this.clientId}:${this.clientSecret}`,
    ).toString('base64');
    const response = await this.send(
      `${GITHUB_OAUTH.apiUrl}/applications/${encodeURIComponent(this.clientId)}/grant`,
      {
        method: 'DELETE',
        headers: {
          ...apiHeaders(),
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ access_token: accessToken }),
      },
    );
    return response.status;
  }

  private async requestTokens(
    params: Record<string, string>,
  ): Promise<OAuthTokens> {
    const response = await this.send(GITHUB_OAUTH.tokenUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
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
    if (
      !response.ok ||
      typeof body.error === 'string' ||
      typeof body.access_token !== 'string'
    ) {
      const code =
        typeof body.error === 'string' ? body.error : `http_${response.status}`;
      throw new OAuthProviderError(
        code === 'bad_refresh_token' ? 'invalid_grant' : code,
      );
    }
    return {
      accessToken: body.access_token,
      refreshToken:
        typeof body.refresh_token === 'string' ? body.refresh_token : undefined,
      expiresAt:
        typeof body.expires_in === 'number'
          ? new Date(Date.now() + body.expires_in * 1000)
          : NEVER,
      scopes:
        typeof body.scope === 'string'
          ? body.scope.split(',').filter(Boolean)
          : [],
    };
  }

  private api(path: string, accessToken: string): Promise<Response> {
    return this.send(`${GITHUB_OAUTH.apiUrl}${path}`, {
      headers: { ...apiHeaders(), Authorization: `Bearer ${accessToken}` },
    });
  }

  /** A request to GitHub. Not reaching it, or a timeout, is an `OAuthProviderError` too. */
  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(GITHUB_OAUTH.timeoutMs),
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

function apiHeaders(): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Hooked',
  };
}
