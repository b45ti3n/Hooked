/** The Microsoft identity platform (v2.0 endpoints) and Microsoft Graph. */
export const MICROSOFT_OAUTH = {
  /** Page where the user signs in and accepts the scopes, under the tenant. */
  authorizationUrl: (tenant: string) =>
    `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
  /** Exchanges an authorization code, or a refresh token, for an access token. */
  tokenUrl: (tenant: string) =>
    `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
  /** The signed-in user, to label the connection. */
  meUrl: 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName',
  /** Prefix of the Graph scopes, as Microsoft may write them in a token response. */
  graphScopePrefix: 'https://graph.microsoft.com/',
  /** How long a call to Microsoft may take before it counts as a failure. */
  timeoutMs: 10_000,
  /**
   * Asked for with every service: `offline_access` for a refresh token, `User.Read` to read
   * the account's address. Lower case, as `normalizeMicrosoftScope` writes them.
   */
  identityScopes: ['openid', 'email', 'offline_access', 'user.read'],
} as const;

/**
 * A scope as the connectors name it: Graph scopes are case insensitive, and Microsoft may
 * give them back as full URIs (`https://graph.microsoft.com/Mail.Send`) or short names, in
 * any case. The connectors write them short and in lower case, so both compare equal.
 */
export function normalizeMicrosoftScope(scope: string): string {
  const lower = scope.toLowerCase();
  return lower.startsWith(MICROSOFT_OAUTH.graphScopePrefix)
    ? lower.slice(MICROSOFT_OAUTH.graphScopePrefix.length)
    : lower;
}
