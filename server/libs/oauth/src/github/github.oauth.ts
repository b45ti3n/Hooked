export const GITHUB_OAUTH = {
  /** Page where the user signs in and authorizes the Hooked GitHub App. */
  authorizationUrl: 'https://github.com/login/oauth/authorize',
  /** Exchanges an authorization code, or a refresh token, for a user access token. */
  tokenUrl: 'https://github.com/login/oauth/access_token',
  /** The REST API: the account's login, its installations, revoking the grant. */
  apiUrl: 'https://api.github.com',
  /** Where a user installs the App on their repositories (`{slug}` is the App's). */
  installUrl: (slug: string) =>
    `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`,
  /** How long a call to GitHub may take before it counts as a failure. */
  timeoutMs: 10_000,
  /** A GitHub App asks for no scopes: its permissions are set in its settings. */
  identityScopes: [] as string[],
} as const;
