import { OAuthProviderError } from '../oauth-provider.js';
import { testOAuthConfig } from '../testing-config.js';
import { MicrosoftOAuthClient } from './microsoft-oauth.client.js';
import { normalizeMicrosoftScope } from './microsoft.oauth.js';

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

const TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

describe('MicrosoftOAuthClient', () => {
  const microsoft = new MicrosoftOAuthClient(testOAuthConfig());
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds a consent URL with PKCE, under the tenant', () => {
    const url = new URL(
      microsoft.authorizationUrl({
        redirectUri: 'http://cb',
        scopes: ['openid', 'mail.send'],
        state: 'the-state',
        codeChallenge: 'the-challenge',
      }),
    );
    expect(url.origin + url.pathname).toBe(
      'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'microsoft-client-id',
      redirect_uri: 'http://cb',
      response_type: 'code',
      scope: 'openid mail.send',
      state: 'the-state',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
    });
  });

  it('exchanges a code with the PKCE verifier, and normalizes the scopes', async () => {
    fetchMock.mockResolvedValue(
      answer(200, {
        access_token: 'a',
        refresh_token: 'r',
        expires_in: 3600,
        scope:
          'https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/mail.send User.Read openid',
      }),
    );

    const tokens = await microsoft.exchangeCode(
      'the-code',
      'the-verifier',
      'http://cb',
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(TOKEN_URL);
    const sent = init.body as URLSearchParams;
    expect(sent.get('grant_type')).toBe('authorization_code');
    expect(sent.get('code_verifier')).toBe('the-verifier');
    expect(sent.get('redirect_uri')).toBe('http://cb');
    expect(sent.get('client_secret')).toBe('microsoft-client-secret');
    expect(tokens.refreshToken).toBe('r');
    expect(tokens.scopes).toEqual([
      'mail.readwrite',
      'mail.send',
      'user.read',
      'openid',
    ]);
  });

  it('refreshes, keeping the new refresh token Microsoft gives each time', async () => {
    fetchMock.mockResolvedValue(
      answer(200, {
        access_token: 'new',
        refresh_token: 'next-refresh',
        expires_in: 3600,
      }),
    );

    const tokens = await microsoft.refresh('the-refresh');

    const sent = (fetchMock.mock.calls[0] as [string, RequestInit])[1]
      .body as URLSearchParams;
    expect(sent.get('grant_type')).toBe('refresh_token');
    expect(sent.get('refresh_token')).toBe('the-refresh');
    expect(tokens.accessToken).toBe('new');
    expect(tokens.refreshToken).toBe('next-refresh');
    expect(tokens.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("throws Microsoft's error code when it refuses", async () => {
    fetchMock.mockResolvedValue(
      answer(400, { error: 'invalid_grant', error_description: 'AADSTS…' }),
    );
    await expect(microsoft.refresh('gone')).rejects.toEqual(
      new OAuthProviderError('invalid_grant'),
    );
  });

  it('turns a network failure into a provider error', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(microsoft.refresh('r')).rejects.toEqual(
      new OAuthProviderError('network_error'),
    );
  });

  it("labels the connection with the account's address, or its sign-in name", async () => {
    fetchMock.mockResolvedValueOnce(
      answer(200, { mail: 'ada@contoso.com', userPrincipalName: 'ada_upn' }),
    );
    await expect(microsoft.fetchAccountLabel('token')).resolves.toBe(
      'ada@contoso.com',
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://graph.microsoft.com/v1.0/me');
    expect(init.headers).toEqual({ Authorization: 'Bearer token' });

    fetchMock.mockResolvedValueOnce(
      answer(200, { mail: null, userPrincipalName: 'ada@outlook.com' }),
    );
    await expect(microsoft.fetchAccountLabel('token')).resolves.toBe(
      'ada@outlook.com',
    );

    fetchMock.mockResolvedValueOnce(answer(401, {}));
    await expect(microsoft.fetchAccountLabel('token')).rejects.toEqual(
      new OAuthProviderError('http_401'),
    );
  });

  it('revokes nothing: Microsoft has no endpoint for it', async () => {
    await expect(
      microsoft.revoke({ accessToken: 'a', refreshToken: 'r' }),
    ).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('normalizeMicrosoftScope', () => {
  it('writes Graph scopes short and in lower case', () => {
    expect(
      normalizeMicrosoftScope('https://graph.microsoft.com/Mail.Send'),
    ).toBe('mail.send');
    expect(normalizeMicrosoftScope('Mail.ReadWrite')).toBe('mail.readwrite');
    expect(normalizeMicrosoftScope('offline_access')).toBe('offline_access');
  });
});
