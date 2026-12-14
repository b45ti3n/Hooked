/** Google as an OpenID Connect provider, from https://accounts.google.com/.well-known/openid-configuration. */
export const GOOGLE_OIDC = {
  issuer: 'https://accounts.google.com',
  authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  /** Google's public keys, which sign its ID tokens. */
  jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
  /** Who the user is, and nothing else. */
  scopes: ['openid', 'email', 'profile'],
  /** How long a call to Google may take before it counts as a failure. */
  timeoutMs: 10_000,
} as const;
