import { testOAuthConfig } from '../testing-config.js';
import { GitHubOAuthClient } from './github-oauth.client.js';

function answer(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
  });
}

describe('GitHubOAuthClient', () => {
  const github = new GitHubOAuthClient(testOAuthConfig());
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds the consent URL with PKCE and no scope: the App has its permissions', () => {
    const url = new URL(
      github.authorizationUrl({
        redirectUri: 'http://cb',
        scopes: [],
        state: 'the-state',
        codeChallenge: 'the-challenge',
      }),
    );
    expect(url.origin + url.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'github-client-id',
      redirect_uri: 'http://cb',
      state: 'the-state',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
    });
  });

  it('trades the code and the verifier for expiring tokens, asking for JSON', async () => {
    fetchMock.mockResolvedValue(
      answer(200, {
        access_token: 'ghu_access',
        refresh_token: 'ghr_refresh',
        expires_in: 28800,
        scope: '',
        token_type: 'bearer',
      }),
    );
    const before = Date.now();

    const tokens = await github.exchangeCode(
      'the-code',
      'the-verifier',
      'http://cb',
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://github.com/login/oauth/access_token');
    expect(init.headers).toMatchObject({ Accept: 'application/json' });
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      code: 'the-code',
      code_verifier: 'the-verifier',
      redirect_uri: 'http://cb',
      client_id: 'github-client-id',
      client_secret: 'github-client-secret',
    });
    expect(tokens).toMatchObject({
      accessToken: 'ghu_access',
      refreshToken: 'ghr_refresh',
      scopes: [],
    });
    expect(tokens.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 28800 * 1000,
    );
  });

  it('keeps a token that never expires when the App has expiring tokens off', async () => {
    fetchMock.mockResolvedValue(answer(200, { access_token: 'ghu_forever' }));
    const tokens = await github.exchangeCode('c', 'v', 'http://cb');
    expect(tokens.refreshToken).toBeUndefined();
    expect(tokens.expiresAt.getUTCFullYear()).toBe(9999);
  });

  it('reads an error GitHub sends with 200, and calls a refused refresh token invalid_grant', async () => {
    fetchMock.mockResolvedValueOnce(
      answer(200, { error: 'bad_verification_code' }),
    );
    await expect(
      github.exchangeCode('c', 'v', 'http://cb'),
    ).rejects.toMatchObject({
      code: 'bad_verification_code',
    });

    fetchMock.mockResolvedValueOnce(
      answer(200, { error: 'bad_refresh_token' }),
    );
    await expect(github.refresh('ghr_old')).rejects.toMatchObject({
      code: 'invalid_grant',
    });
    const sent = (fetchMock.mock.calls[1] as [string, RequestInit])[1]
      .body as URLSearchParams;
    expect(sent.get('grant_type')).toBe('refresh_token');
    expect(sent.get('refresh_token')).toBe('ghr_old');
  });

  it('reads the login of the account', async () => {
    fetchMock.mockResolvedValue(answer(200, { login: 'octocat' }));
    await expect(github.fetchAccountLabel('ghu_a')).resolves.toBe('octocat');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.github.com/user');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer ghu_a' });
  });

  it('deletes the grant with the access token and the client credentials', async () => {
    fetchMock.mockResolvedValue(answer(204));
    await github.revoke({ accessToken: 'ghu_a', refreshToken: 'ghr_r' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.github.com/applications/github-client-id/grant',
    );
    expect(init.method).toBe('DELETE');
    expect(init.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from('github-client-id:github-client-secret').toString('base64')}`,
    });
    expect(JSON.parse(init.body as string)).toEqual({ access_token: 'ghu_a' });
  });

  it('renews an expired access token to delete the grant', async () => {
    fetchMock
      .mockResolvedValueOnce(answer(404, { message: 'Not Found' }))
      .mockResolvedValueOnce(
        answer(200, {
          access_token: 'ghu_new',
          refresh_token: 'ghr_new',
          expires_in: 28800,
        }),
      )
      .mockResolvedValueOnce(answer(204));

    await github.revoke({ accessToken: 'ghu_expired', refreshToken: 'ghr_r' });

    const last = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(JSON.parse(last[1].body as string)).toEqual({
      access_token: 'ghu_new',
    });
  });

  it('throws when GitHub refuses to delete the grant', async () => {
    fetchMock.mockResolvedValue(answer(404, { message: 'Not Found' }));
    await expect(github.revoke({ accessToken: 'ghu_a' })).rejects.toMatchObject(
      {
        code: 'http_404',
      },
    );
  });

  it('sends a user who installed the App nowhere to its installation page', async () => {
    fetchMock.mockResolvedValueOnce(
      answer(200, { total_count: 0, installations: [] }),
    );
    await expect(github.setupUrl('ghu_a')).resolves.toBe(
      'https://github.com/apps/area-test/installations/new',
    );
    fetchMock.mockResolvedValueOnce(
      answer(200, { total_count: 1, installations: [{ id: 1 }] }),
    );
    await expect(github.setupUrl('ghu_a')).resolves.toBeUndefined();
  });

  it('turns a network failure or a timeout into an OAuthProviderError', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(github.refresh('r')).rejects.toMatchObject({
      code: 'network_error',
    });
    fetchMock.mockRejectedValueOnce(
      new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      ),
    );
    await expect(github.fetchAccountLabel('a')).rejects.toMatchObject({
      code: 'timeout',
    });
  });
});
