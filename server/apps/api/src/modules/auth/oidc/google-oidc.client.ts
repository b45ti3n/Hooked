import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from 'jose';
import * as oidc from 'openid-client';
import type { Env } from '../../../config/env.validation.js';
import { GOOGLE_OIDC } from './google.oidc.js';
import {
  InvalidIdTokenError,
  type OidcAuthorizationRequest,
  type OidcChecks,
  type OidcIdentity,
  type OidcProvider,
  OidcProviderError,
} from './oidc-provider.js';

/**
 * "Sign in with Google", with `openid-client`. The same OAuth client as the Gmail
 * connection, with only the identity scopes. Touches no database.
 */
@Injectable()
export class GoogleOidcClient implements OidcProvider {
  readonly id = 'google';
  readonly name = 'Google';
  private readonly clientId: string;
  private readonly config: oidc.Configuration;
  /** Google's public keys, fetched when first needed and cached. */
  private readonly keys = createRemoteJWKSet(new URL(GOOGLE_OIDC.jwksUrl), {
    timeoutDuration: GOOGLE_OIDC.timeoutMs,
  });

  constructor(config: ConfigService<Env, true>) {
    this.clientId = config.get('GOOGLE_CLIENT_ID', { infer: true });
    const clientSecret = config.get('GOOGLE_CLIENT_SECRET', { infer: true });
    // Google's metadata is written here instead of discovered, so starting needs no network.
    this.config = new oidc.Configuration(
      {
        issuer: GOOGLE_OIDC.issuer,
        authorization_endpoint: GOOGLE_OIDC.authorizationUrl,
        token_endpoint: GOOGLE_OIDC.tokenUrl,
        jwks_uri: GOOGLE_OIDC.jwksUrl,
      },
      this.clientId,
      { client_secret: clientSecret },
      oidc.ClientSecretPost(clientSecret),
    );
    this.config.timeout = GOOGLE_OIDC.timeoutMs / 1000;
  }

  authorizationUrl(request: OidcAuthorizationRequest): string {
    return oidc
      .buildAuthorizationUrl(this.config, {
        redirect_uri: request.redirectUri,
        scope: GOOGLE_OIDC.scopes.join(' '),
        state: request.state,
        nonce: request.nonce,
        code_challenge: request.codeChallenge,
        code_challenge_method: 'S256',
      })
      .toString();
  }

  async identify(callbackUrl: URL, checks: OidcChecks): Promise<OidcIdentity> {
    // 1. The code and the PKCE verifier for tokens. openid-client checks the state, and the
    //    ID token's `iss`, `aud`, `exp` and `nonce`.
    let idToken: string | undefined;
    try {
      const tokens = await oidc.authorizationCodeGrant(
        this.config,
        callbackUrl,
        {
          pkceCodeVerifier: checks.codeVerifier,
          expectedState: checks.state,
          expectedNonce: checks.nonce,
          idTokenExpected: true,
        },
      );
      idToken = tokens.id_token;
    } catch (error) {
      throw classify(error);
    }
    if (!idToken) throw new InvalidIdTokenError('No ID token');

    // 2. Its signature, with Google's public keys. openid-client may skip it for a token
    //    received straight from Google over TLS; AREA checks it anyway.
    let claims: Record<string, unknown>;
    try {
      ({ payload: claims } = await jwtVerify(idToken, this.keys, {
        issuer: GOOGLE_OIDC.issuer,
        audience: this.clientId,
      }));
    } catch (error) {
      throw classify(error);
    }

    const { sub, email, email_verified: emailVerified } = claims;
    if (typeof sub !== 'string' || !sub || typeof email !== 'string') {
      throw new InvalidIdTokenError('The ID token has no subject or no email');
    }
    return {
      subject: sub,
      email: email.trim().toLowerCase(),
      emailVerified: emailVerified === true,
    };
  }
}

/**
 * Google failing, refusing the code or not answering in time is the provider's problem; any
 * other failure of the checks means the ID token can't be trusted.
 */
function classify(error: unknown): Error {
  if (error instanceof InvalidIdTokenError) return error;
  const providerFailed =
    error instanceof TypeError || // fetch failed: Google unreachable
    error instanceof oidc.ResponseBodyError || // Google refused the code
    error instanceof joseErrors.JWKSTimeout ||
    error instanceof joseErrors.JWKSInvalid ||
    // The keys' URL didn't answer 200 or JSON.
    (error instanceof joseErrors.JOSEError &&
      error.code === 'ERR_JOSE_GENERIC') ||
    (error instanceof oidc.ClientError &&
      [
        'OAUTH_TIMEOUT',
        'OAUTH_ABORT',
        'OAUTH_RESPONSE_IS_NOT_CONFORM',
        'OAUTH_RESPONSE_IS_NOT_JSON',
      ].includes(error.code ?? ''));
  const message = error instanceof Error ? error.message : String(error);
  return providerFailed
    ? new OidcProviderError(message, { cause: error })
    : new InvalidIdTokenError(message, { cause: error });
}
