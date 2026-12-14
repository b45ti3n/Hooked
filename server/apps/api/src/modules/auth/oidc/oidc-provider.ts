/** What the provider's consent page needs. */
export interface OidcAuthorizationRequest {
  redirectUri: string;
  state: string;
  nonce: string;
  /** SHA-256 of the PKCE code verifier, in base64url. */
  codeChallenge: string;
}

/** The secrets of the flow, kept by AREA while the user was at the provider. */
export interface OidcChecks {
  state: string;
  nonce: string;
  codeVerifier: string;
}

/** Who signed in, as the checked ID token says. */
export interface OidcIdentity {
  /** The provider's stable id of the account (`sub`): never reused, unlike the email. */
  subject: string;
  /** In lower case. */
  email: string;
  /** Whether the provider vouches that the account owns this email. */
  emailVerified: boolean;
}

/** The provider refused the code, failed, or could not be reached in time. */
export class OidcProviderError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'OidcProviderError';
  }
}

/** The ID token is missing, badly signed, expired, or not for this client or this flow. */
export class InvalidIdTokenError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'InvalidIdTokenError';
  }
}

/**
 * An OpenID Connect provider users sign in with (Google…). It says who the user is and
 * gives AREA no access to their data: that is a connection, `@app/oauth`.
 */
export interface OidcProvider {
  /** In the routes (`/auth/oidc/{id}/…`), `oauth_flows.provider` and `identities.provider`. */
  readonly id: string;
  /** Shown on the "Sign in with…" button. */
  readonly name: string;
  /** URL of the provider's sign-in page. */
  authorizationUrl(request: OidcAuthorizationRequest): string;
  /**
   * Trades the code of `callbackUrl` (the redirect URI with the query the provider sent)
   * for an ID token, server to server, and checks it. Throws `OidcProviderError` or
   * `InvalidIdTokenError`.
   */
  identify(callbackUrl: URL, checks: OidcChecks): Promise<OidcIdentity>;
}
