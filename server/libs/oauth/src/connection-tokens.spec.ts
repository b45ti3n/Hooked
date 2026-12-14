import { ConnectorRegistry } from '@app/connectors';
import {
  ConnectionRequiredError,
  ProviderUnavailableError,
} from './connection-errors.js';
import { ConnectionTokens } from './connection-tokens.js';
import type {
  Connection,
  ConnectionsRepository,
} from './connections.repository.js';
import { OAuthProviderError } from './oauth-provider.js';
import type { OAuthProviders } from './oauth-providers.js';
import { testOAuthConfig } from './testing-config.js';
import { decrypt, encrypt } from './token-cipher.js';

const HOUR = 60 * 60 * 1000;

describe('ConnectionTokens', () => {
  const config = testOAuthConfig();
  const key = config.get('TOKEN_ENCRYPTION_KEY', { infer: true });

  let connection: Connection;
  let repository: {
    find: ReturnType<typeof vi.fn>;
    updateTokens: ReturnType<typeof vi.fn>;
    markNeedsReauth: ReturnType<typeof vi.fn>;
  };
  let google: { refresh: ReturnType<typeof vi.fn> };
  let tokens: ConnectionTokens;

  beforeEach(() => {
    connection = {
      id: 'connection-1',
      userId: 'user-1',
      serviceId: 'gmail',
      accountLabel: 'me@example.com',
      accessTokenEnc: encrypt('old-access', key),
      refreshTokenEnc: encrypt('the-refresh', key),
      keyId: 'k1',
      accessExpiresAt: new Date(Date.now() + HOUR),
      status: 'active',
      createdAt: new Date(),
      connectedAt: new Date(),
    };
    repository = {
      find: vi.fn(async () => connection),
      updateTokens: vi.fn(async () => undefined),
      markNeedsReauth: vi.fn(async () => undefined),
    };
    google = {
      refresh: vi.fn(async () => ({
        accessToken: 'new-access',
        refreshToken: undefined,
        expiresAt: new Date(Date.now() + HOUR),
        scopes: [],
      })),
    };
    const providers = {
      get: (id: string) => {
        expect(id).toBe('google');
        return google;
      },
    };
    tokens = new ConnectionTokens(
      repository as unknown as ConnectionsRepository,
      new ConnectorRegistry(),
      providers as unknown as OAuthProviders,
      config,
    );
  });

  it('returns the stored token while it is valid, without calling Google', async () => {
    await expect(tokens.getAccessToken('user-1', 'gmail')).resolves.toBe(
      'old-access',
    );
    expect(google.refresh).not.toHaveBeenCalled();
  });

  it('refreshes an expired token and stores the new one encrypted', async () => {
    connection.accessExpiresAt = new Date(Date.now() - 1000);

    await expect(tokens.getAccessToken('user-1', 'gmail')).resolves.toBe(
      'new-access',
    );

    expect(google.refresh).toHaveBeenCalledWith('the-refresh');
    const [read, saved] = repository.updateTokens.mock.calls[0] as [
      Connection,
      { accessTokenEnc: string; refreshTokenEnc: string | undefined },
    ];
    expect(read).toBe(connection);
    expect(saved.accessTokenEnc).not.toContain('new-access');
    expect(decrypt(saved.accessTokenEnc, key)).toBe('new-access');
    expect(saved.refreshTokenEnc).toBeUndefined();
  });

  it('refreshes a token that expires within the next minute', async () => {
    connection.accessExpiresAt = new Date(Date.now() + 30 * 1000);
    await tokens.getAccessToken('user-1', 'gmail');
    expect(google.refresh).toHaveBeenCalled();
  });

  it('marks the connection needs_reauth when Google refuses the refresh token', async () => {
    connection.accessExpiresAt = new Date(Date.now() - 1000);
    google.refresh.mockRejectedValue(new OAuthProviderError('invalid_grant'));

    await expect(tokens.getAccessToken('user-1', 'gmail')).rejects.toThrow(
      new ConnectionRequiredError('gmail'),
    );
    expect(repository.markNeedsReauth).toHaveBeenCalledWith(connection);
    expect(repository.updateTokens).not.toHaveBeenCalled();
  });

  it('throws ProviderUnavailableError and keeps the connection when Google is down', async () => {
    connection.accessExpiresAt = new Date(Date.now() - 1000);
    google.refresh.mockRejectedValue(new OAuthProviderError('http_503'));

    await expect(
      tokens.getAccessToken('user-1', 'gmail'),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
    expect(repository.markNeedsReauth).not.toHaveBeenCalled();
  });

  it('marks needs_reauth when an expired token has no refresh token', async () => {
    connection.accessExpiresAt = new Date(Date.now() - 1000);
    connection.refreshTokenEnc = null;

    await expect(
      tokens.getAccessToken('user-1', 'gmail'),
    ).rejects.toBeInstanceOf(ConnectionRequiredError);
    expect(repository.markNeedsReauth).toHaveBeenCalledWith(connection);
    expect(google.refresh).not.toHaveBeenCalled();
  });

  it('refuses a service that is not connected, or waiting for a new consent', async () => {
    repository.find.mockResolvedValueOnce(undefined);
    await expect(
      tokens.getAccessToken('user-1', 'gmail'),
    ).rejects.toBeInstanceOf(ConnectionRequiredError);

    connection.status = 'needs_reauth';
    await expect(
      tokens.getAccessToken('user-1', 'gmail'),
    ).rejects.toBeInstanceOf(ConnectionRequiredError);
    expect(google.refresh).not.toHaveBeenCalled();
  });
});
