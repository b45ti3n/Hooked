import { createHash } from 'node:crypto';
import { decrypt, encrypt } from '@app/oauth';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { generateToken, hashToken } from '../../common/cipher/tokens.js';
import { ApiError } from '../../common/errors/api-error.js';
import type { Env } from '../../config/env.validation.js';
import {
  type OAuthFlow,
  OAuthFlowsRepository,
} from '../../services/oauth-flows.repository.js';
import type { CallbackQuery } from '../../services/services.schemas.js';
import { UsersRepository } from '../users/users.repository.js';
import { AuthService, type SignedIn } from './auth.service.js';
import {
  InvalidIdTokenError,
  type OidcProvider,
  OidcProviderError,
} from './oidc/oidc-provider.js';
import { OidcProviders } from './oidc/oidc-providers.js';
import { LoginCodesRepository } from './repositories/login-codes.repository.js';
import type { Client } from './repositories/refresh-tokens.repository.js';

/** How long the user has to sign in at the provider. */
const FLOW_TTL_MS = 10 * 60 * 1000;
/** How long the client has to swap the code of the redirect for tokens. */
const LOGIN_CODE_TTL_MS = 60 * 1000;

/** Codes sent back to the client in the redirect, see docs/api.md. */
type CallbackError =
  | 'access_denied'
  | 'flow_expired'
  | 'invalid_id_token'
  | 'provider_error'
  | 'internal_error';

/** A "Sign in with…" button. */
export interface SignInProvider {
  id: string;
  name: string;
}

/**
 * Sign-in with an OpenID Connect provider (docs/api.md, section 4): the provider says who
 * the user is, AREA finds or creates their account and signs them in.
 */
@Injectable()
export class OidcService {
  private readonly logger = new Logger(OidcService.name);
  private readonly encryptionKey: Buffer;
  private readonly apiUrl: string;
  private readonly webUrl: string;

  constructor(
    private readonly providers: OidcProviders,
    private readonly flows: OAuthFlowsRepository,
    private readonly loginCodes: LoginCodesRepository,
    private readonly users: UsersRepository,
    private readonly auth: AuthService,
    config: ConfigService<Env, true>,
  ) {
    this.encryptionKey = config.get('TOKEN_ENCRYPTION_KEY', { infer: true });
    this.apiUrl = config.get('API_URL', { infer: true });
    this.webUrl = config.get('WEB_URL', { infer: true });
  }

  listProviders(): SignInProvider[] {
    return this.providers.list().map(({ id, name }) => ({ id, name }));
  }

  /** Stores a sign-in flow and returns the URL of the provider's sign-in page. */
  async authorize(providerId: string, client: Client): Promise<string> {
    const provider = this.providers.get(providerId);
    if (!provider) throw ApiError.notFound();

    // 1. Three random secrets: the state (our ticket), the nonce (ties the ID token to this
    //    flow) and the PKCE code verifier (only the server can trade the code).
    const state = generateToken();
    const nonce = generateToken();
    const codeVerifier = generateToken();

    // 2. Remember the flow until the provider sends the user back. No user yet.
    await this.flows.create({
      stateHash: hashToken(state),
      purpose: 'login',
      provider: provider.id,
      client,
      nonce,
      codeVerifierEnc: encrypt(codeVerifier, this.encryptionKey),
      expiresAt: new Date(Date.now() + FLOW_TTL_MS),
    });

    // 3. The provider gets the SHA-256 of the verifier, never the verifier.
    return provider.authorizationUrl({
      redirectUri: this.redirectUri(provider.id),
      state,
      nonce,
      codeChallenge: createHash('sha256')
        .update(codeVerifier)
        .digest('base64url'),
    });
  }

  /**
   * Finishes the sign-in when the provider sends the user back, and returns where to
   * redirect them: the client's callback page with a one-time code, or with the error.
   * Never throws: the user is in a browser tab, and must land back on the client.
   */
  async callback(providerId: string, query: CallbackQuery): Promise<string> {
    let client: Client = 'web';
    try {
      // 1. Find the flow by its state, and delete it: a state works only once.
      const flow = query.state
        ? await this.flows.consume(hashToken(query.state))
        : undefined;
      if (flow?.client === 'mobile') client = 'mobile';

      const result = await this.signIn(providerId, query, flow);
      if ('error' in result) return this.clientRedirect(client, result);

      // 6. A one-time code for the client to swap for tokens: tokens never go in a URL.
      const code = generateToken();
      await this.loginCodes.create({
        codeHash: hashToken(code),
        userId: result.userId,
        client,
        expiresAt: new Date(Date.now() + LOGIN_CODE_TTL_MS),
      });
      return this.clientRedirect(client, { code });
    } catch (error) {
      // A bug or the database: the details go to the log, never to the redirect.
      this.logger.error(
        `Signing in with ${providerId} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      return this.clientRedirect(client, { error: 'internal_error' });
    }
  }

  /** Steps 2 to 5 of the callback: the user who signed in, or the error to send back. */
  private async signIn(
    providerId: string,
    query: CallbackQuery,
    flow: OAuthFlow | undefined,
  ): Promise<{ error: CallbackError } | { userId: string }> {
    // 2. The flow must be a sign-in started at this provider, and still be valid.
    const provider = this.providers.get(providerId);
    if (
      !flow ||
      !provider ||
      flow.purpose !== 'login' ||
      flow.provider !== provider.id ||
      !flow.nonce ||
      !flow.codeVerifierEnc ||
      flow.expiresAt.getTime() < Date.now()
    ) {
      return { error: 'flow_expired' };
    }

    // 3. The user refused on the provider's page.
    if (query.error || !query.code || !query.state) {
      return { error: 'access_denied' };
    }

    // 4. Trade the code for an ID token, and check it.
    let identity;
    try {
      identity = await provider.identify(
        this.callbackUrl(provider, query.code, query.state),
        {
          state: query.state,
          nonce: flow.nonce,
          codeVerifier: decrypt(flow.codeVerifierEnc, this.encryptionKey),
        },
      );
    } catch (error) {
      if (error instanceof OidcProviderError) {
        this.logger.warn(`${provider.id} failed: ${error.message}`);
        return { error: 'provider_error' };
      }
      if (error instanceof InvalidIdTokenError) {
        this.logger.warn(
          `Refused an ID token of ${provider.id}: ${error.message}`,
        );
        return { error: 'invalid_id_token' };
      }
      throw error;
    }

    // An email the provider doesn't vouch for proves nothing: it must not reach the
    // account of whoever owns that address.
    if (!identity.emailVerified) return { error: 'invalid_id_token' };

    // 5. The account: the one linked, the one with this email, or a new one.
    const userId = await this.users.signInWithIdentity({
      provider: provider.id,
      subject: identity.subject,
      email: identity.email,
    });
    return { userId };
  }

  /** Swaps the code of the callback for tokens, once, within a minute. */
  async exchange(code: string): Promise<SignedIn> {
    const stored = await this.loginCodes.consume(hashToken(code));
    if (!stored || stored.expiresAt.getTime() < Date.now()) {
      throw new ApiError(400, 'invalid_code', 'Unknown, used or expired code');
    }
    return this.auth.startSession(stored.userId, stored.client);
  }

  /** The callback page of the web or mobile client, with the code or the error. */
  private clientRedirect(
    client: Client,
    result: { code: string } | { error: CallbackError },
  ): string {
    const base =
      client === 'mobile'
        ? 'area://auth/callback'
        : `${this.webUrl}/auth/callback`;
    return `${base}?${new URLSearchParams(result).toString()}`;
  }

  /** The URL the provider sent the user to, with only what the grant reads. */
  private callbackUrl(
    provider: OidcProvider,
    code: string,
    state: string,
  ): URL {
    const url = new URL(this.redirectUri(provider.id));
    url.searchParams.set('code', code);
    url.searchParams.set('state', state);
    return url;
  }

  /** Where the provider sends the user back: must match the URI declared at the provider. */
  private redirectUri(providerId: string): string {
    return `${this.apiUrl}/api/v1/auth/oidc/${providerId}/callback`;
  }
}
