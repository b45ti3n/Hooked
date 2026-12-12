import { OAuthProviderError } from '../oauth-provider.js';
import { testOAuthConfig } from '../testing-config.js';
import { GoogleOAuthClient } from './google-oauth.client.js';

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('GoogleOAuthClient', () => {
  const google = new GoogleOAuthClient(testOAuthConfig());
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refreshes with the refresh token and the client credentials', async () => {
    fetchMock.mockResolvedValue(
      answer(200, { access_token: 'new', expires_in: 3600, scope: 'a b' }),
    );

    const tokens = await google.refresh('the-refresh');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    const sent = init.body as URLSearchParams;
    expect(sent.get('grant_type')).toBe('refresh_token');
    expect(sent.get('refresh_token')).toBe('the-refresh');
    expect(sent.get('client_secret')).toBe('client-secret');
    expect(tokens.accessToken).toBe('new');
    expect(tokens.refreshToken).toBeUndefined();
    expect(tokens.scopes).toEqual(['a', 'b']);
    expect(tokens.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('exchanges a code with the PKCE verifier', async () => {
    fetchMock.mockResolvedValue(
      answer(200, { access_token: 'a', refresh_token: 'r', expires_in: 3600 }),
    );

    const tokens = await google.exchangeCode(
      'the-code',
      'the-verifier',
      'http://cb',
    );

    const sent = (fetchMock.mock.calls[0] as [string, RequestInit])[1]
      .body as URLSearchParams;
    expect(sent.get('grant_type')).toBe('authorization_code');
    expect(sent.get('code_verifier')).toBe('the-verifier');
    expect(sent.get('redirect_uri')).toBe('http://cb');
    expect(tokens.refreshToken).toBe('r');
  });

  it("throws Google's error code when it refuses", async () => {
    fetchMock.mockResolvedValue(answer(400, { error: 'invalid_grant' }));

    const refused = google.refresh('revoked');
    await expect(refused).rejects.toBeInstanceOf(OAuthProviderError);
    await expect(refused).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('throws when Google answers without JSON', async () => {
    fetchMock.mockResolvedValue(
      new Response('Service Unavailable', { status: 503 }),
    );

    await expect(google.refresh('r')).rejects.toMatchObject({
      code: 'http_503',
    });
  });

  describe('when Google cannot be reached', () => {
    const calls = {
      refresh: () => google.refresh('r'),
      exchangeCode: () => google.exchangeCode('c', 'v', 'http://cb'),
      fetchAccountLabel: () => google.fetchAccountLabel('access'),
      revoke: () => google.revoke({ accessToken: 't' }),
    };

    it.each(Object.entries(calls))(
      '%s throws network_error, like any other failure of Google',
      async (_name, call) => {
        fetchMock.mockRejectedValue(new TypeError('fetch failed'));

        const failed = call();
        await expect(failed).rejects.toBeInstanceOf(OAuthProviderError);
        await expect(failed).rejects.toMatchObject({ code: 'network_error' });
      },
    );

    it.each(Object.entries(calls))(
      '%s throws timeout when Google does not answer in time',
      async (_name, call) => {
        fetchMock.mockRejectedValue(
          new DOMException(
            'The operation was aborted due to timeout',
            'TimeoutError',
          ),
        );

        await expect(call()).rejects.toMatchObject({ code: 'timeout' });
      },
    );

    it('gives every request a time limit', async () => {
      fetchMock.mockResolvedValue(answer(200, { email: 'me@example.com' }));

      await google.fetchAccountLabel('access');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });
  });

  it('builds the consent URL with offline access and a consent screen', () => {
    const url = new URL(
      google.authorizationUrl({
        redirectUri: 'http://cb',
        scopes: ['openid', 'gmail'],
        state: 'the-state',
        codeChallenge: 'the-challenge',
      }),
    );

    expect(url.origin + url.pathname).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-id',
      redirect_uri: 'http://cb',
      response_type: 'code',
      scope: 'openid gmail',
      state: 'the-state',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
    });
  });

  it('revokes the refresh token, which ends the access tokens too', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    await google.revoke({
      accessToken: 'the-access',
      refreshToken: 'the-token',
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://oauth2.googleapis.com/revoke');
    expect(init.method).toBe('POST');
    expect((init.body as URLSearchParams).get('token')).toBe('the-token');
  });

  it("throws Google's error code when it refuses to revoke", async () => {
    fetchMock.mockResolvedValue(answer(400, { error: 'invalid_token' }));

    await expect(google.revoke({ accessToken: 'gone' })).rejects.toMatchObject({
      code: 'invalid_token',
    });
  });

  it('reads the email of the account', async () => {
    fetchMock.mockResolvedValue(answer(200, { email: 'me@example.com' }));

    await expect(google.fetchAccountLabel('access')).resolves.toBe(
      'me@example.com',
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toEqual({ Authorization: 'Bearer access' });
  });
});
