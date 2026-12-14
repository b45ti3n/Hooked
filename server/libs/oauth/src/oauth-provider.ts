/** Tokens given by a provider, with the absolute time the access token stops working. */
export interface OAuthTokens {
  accessToken: string;
  /** Not always given: Google sends one only on a consent screen. */
  refreshToken?: string;
  expiresAt: Date;
  scopes: string[];
}

/** The tokens of a stored connection, as given to `revoke`. */
export interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
}

/** What the consent page needs. */
export interface AuthorizationRequest {
  redirectUri: string;
  scopes: string[];
  state: string;
  /** SHA-256 of the PKCE code verifier, in base64url. */
  codeChallenge: string;
}

/** The provider refused or failed. `code` is its error code, like `invalid_grant`. */
export class OAuthProviderError extends Error {
  constructor(readonly code: string) {
    super(`The provider answered: ${code}`);
    this.name = 'OAuthProviderError';
  }
}

/**
 * An OAuth 2.0 provider (Google…): server-to-server calls, no database. Which scopes to ask
 * for comes from the connector of the service, not from the provider.
 */
export interface OAuthProvider {
  /** Matches `auth.provider` of the connectors and `oauth_flows.provider`. */
  readonly id: string;
  /** Scopes always asked for, so `fetchAccountLabel` works. */
  readonly identityScopes: readonly string[];
  /** URL of the consent page. */
  authorizationUrl(request: AuthorizationRequest): string;
  /** Trades the code of the callback, and the PKCE verifier, for tokens. */
  exchangeCode(
    code: string,
    codeVerifier: string,
    redirectUri: string,
  ): Promise<OAuthTokens>;
  /** A new access token. `invalid_grant` means access was lost. */
  refresh(refreshToken: string): Promise<OAuthTokens>;
  /** Something to show which account is connected, like its email. */
  fetchAccountLabel(accessToken: string): Promise<string>;
  /**
   * Tells the provider to forget the grant, with the connection's tokens: each provider
   * uses the one it takes. Throws `OAuthProviderError` when it refuses.
   */
  revoke(tokens: StoredTokens): Promise<void>;
  /**
   * Where to send the user after connecting, to finish the setup at the provider
   * (installing the GitHub App on repositories), or `undefined` when nothing is left.
   * Only for the web client: a mobile client waits for its own redirect.
   */
  setupUrl?(accessToken: string): Promise<string | undefined>;
}
