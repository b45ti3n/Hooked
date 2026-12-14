import { DISCORD_BOT_PERMISSIONS } from '@app/connectors';
import { OAuthProviderError } from '../oauth-provider.js';
import { testOAuthConfig } from '../testing-config.js';
import { DiscordOAuthClient } from './discord-oauth.client.js';

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('DiscordOAuthClient', () => {
  const discord = new DiscordOAuthClient(testOAuthConfig());
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds the consent URL that also adds the bot to a server, with its permissions', () => {
    const url = new URL(
      discord.authorizationUrl({
        redirectUri: 'http://cb',
        scopes: ['identify', 'guilds'],
        state: 'the-state',
        codeChallenge: 'the-challenge',
      }),
    );

    expect(url.origin + url.pathname).toBe(
      'https://discord.com/oauth2/authorize',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'discord-client-id',
      redirect_uri: 'http://cb',
      response_type: 'code',
      scope: 'identify guilds bot applications.commands',
      state: 'the-state',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
      permissions: DISCORD_BOT_PERMISSIONS.toString(),
      integration_type: '0',
      prompt: 'consent',
    });
  });

  it('exchanges a code with the PKCE verifier and the client credentials', async () => {
    fetchMock.mockResolvedValue(
      answer(200, {
        access_token: 'a',
        refresh_token: 'r',
        expires_in: 604800,
        scope: 'identify guilds applications.commands',
      }),
    );

    const tokens = await discord.exchangeCode(
      'the-code',
      'the-verifier',
      'http://cb',
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://discord.com/api/oauth2/token');
    const sent = init.body as URLSearchParams;
    expect(sent.get('grant_type')).toBe('authorization_code');
    expect(sent.get('code_verifier')).toBe('the-verifier');
    expect(sent.get('client_secret')).toBe('discord-client-secret');
    expect(tokens).toMatchObject({
      accessToken: 'a',
      refreshToken: 'r',
      scopes: ['identify', 'guilds', 'applications.commands'],
    });
    expect(tokens.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 6 * 86_400_000,
    );
  });

  it('refreshes, and throws the error code Discord answers', async () => {
    fetchMock.mockResolvedValueOnce(
      answer(200, { access_token: 'new', expires_in: 604800, scope: 'guilds' }),
    );
    await expect(discord.refresh('r')).resolves.toMatchObject({
      accessToken: 'new',
    });
    const sent = (fetchMock.mock.calls[0] as [string, RequestInit])[1]
      .body as URLSearchParams;
    expect(sent.get('grant_type')).toBe('refresh_token');
    expect(sent.get('refresh_token')).toBe('r');

    fetchMock.mockResolvedValueOnce(answer(400, { error: 'invalid_grant' }));
    const refused = discord.refresh('revoked');
    await expect(refused).rejects.toBeInstanceOf(OAuthProviderError);
    await expect(refused).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('labels the account with its display name, else its username', async () => {
    fetchMock.mockResolvedValueOnce(
      answer(200, { username: 'ada', global_name: 'Ada L.' }),
    );
    await expect(discord.fetchAccountLabel('access')).resolves.toBe('Ada L.');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://discord.com/api/v10/users/@me');
    expect(init.headers).toEqual({ Authorization: 'Bearer access' });

    fetchMock.mockResolvedValueOnce(
      answer(200, { username: 'ada', global_name: null }),
    );
    await expect(discord.fetchAccountLabel('access')).resolves.toBe('ada');
  });

  it('revokes a token with the client credentials', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await discord.revoke({
      accessToken: 'the-access',
      refreshToken: 'the-token',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://discord.com/api/oauth2/token/revoke');
    const sent = init.body as URLSearchParams;
    expect(sent.get('token')).toBe('the-token');
    expect(sent.get('client_id')).toBe('discord-client-id');
  });

  it('turns a network failure or a timeout into an OAuthProviderError', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(discord.refresh('r')).rejects.toMatchObject({
      code: 'network_error',
    });
    fetchMock.mockRejectedValueOnce(
      new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      ),
    );
    await expect(discord.fetchAccountLabel('a')).rejects.toMatchObject({
      code: 'timeout',
    });
  });
});
