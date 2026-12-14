import { ConnectorRegistry } from '@app/connectors';
import {
  type Connection,
  type ConnectionsRepository,
  decrypt,
  encrypt,
  GoogleOAuthClient,
  type OAuthEnv,
  OAuthProviderError,
  type OAuthProviders,
} from '@app/oauth';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { hashToken } from '../common/cipher/tokens.js';
import type { Env } from '../config/env.validation.js';
import { CatalogService } from '../modules/catalog/catalog.service.js';
import type {
  OAuthFlow,
  OAuthFlowsRepository,
} from './oauth-flows.repository.js';
import { ServicesService } from './services.service.js';
import { testConfig } from './testing-config.js';

const GMAIL_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];

describe('ServicesService', () => {
  const config = testConfig();
  const key = config.get('TOKEN_ENCRYPTION_KEY' as keyof Env) as Buffer;
  /** The real consent URL of Google: only the calls to Google are replaced. */
  const realGoogle = new GoogleOAuthClient(
    config as unknown as ConfigService<OAuthEnv, true>,
  );

  let stored: OAuthFlow[];
  let flows: {
    create: ReturnType<typeof vi.fn>;
    consume: ReturnType<typeof vi.fn>;
  };
  let connections: {
    save: ReturnType<typeof vi.fn>;
    listForUser: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let google: {
    id: string;
    identityScopes: readonly string[];
    authorizationUrl: GoogleOAuthClient['authorizationUrl'];
    exchangeCode: ReturnType<typeof vi.fn>;
    fetchAccountLabel: ReturnType<typeof vi.fn>;
    revoke: ReturnType<typeof vi.fn>;
  };
  /** A provider with a setup left after connecting, as GitHub's App installation. */
  let github: {
    id: string;
    identityScopes: readonly string[];
    authorizationUrl: () => string;
    exchangeCode: ReturnType<typeof vi.fn>;
    fetchAccountLabel: ReturnType<typeof vi.fn>;
    revoke: ReturnType<typeof vi.fn>;
    setupUrl: ReturnType<typeof vi.fn>;
  };
  let services: ServicesService;

  beforeEach(() => {
    stored = [];
    flows = {
      create: vi.fn(async (flow: OAuthFlow) => {
        stored.push(flow);
      }),
      consume: vi.fn(async (stateHash: string) => {
        const index = stored.findIndex((f) => f.stateHash === stateHash);
        return index === -1 ? undefined : stored.splice(index, 1)[0];
      }),
    };
    connections = {
      save: vi.fn(async () => undefined),
      listForUser: vi.fn(async () => []),
      delete: vi.fn(async () => undefined),
    };
    google = {
      id: 'google',
      identityScopes: realGoogle.identityScopes,
      authorizationUrl: (request) => realGoogle.authorizationUrl(request),
      exchangeCode: vi.fn(async () => ({
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresAt: new Date(Date.now() + 3600 * 1000),
        scopes: GMAIL_SCOPES,
      })),
      fetchAccountLabel: vi.fn(async () => 'me@example.com'),
      revoke: vi.fn(async () => undefined),
    };
    github = {
      id: 'github',
      identityScopes: [],
      authorizationUrl: () => 'https://github.com/login/oauth/authorize',
      exchangeCode: vi.fn(async () => ({
        accessToken: 'ghu_access',
        refreshToken: 'ghr_refresh',
        expiresAt: new Date(Date.now() + 8 * 3600 * 1000),
        scopes: [],
      })),
      fetchAccountLabel: vi.fn(async () => 'octocat'),
      revoke: vi.fn(async () => undefined),
      setupUrl: vi.fn(
        async () => 'https://github.com/apps/area-test/installations/new',
      ),
    };
    const providers = {
      get: (id: string) => {
        if (id === 'github') return github;
        if (id !== 'google') throw new Error(`No OAuth provider ${id}`);
        return google;
      },
    };
    services = new ServicesService(
      flows as unknown as OAuthFlowsRepository,
      connections as unknown as ConnectionsRepository,
      providers as unknown as OAuthProviders,
      new CatalogService(),
      new ConnectorRegistry(),
      config,
    );
  });

  /** Starts a flow and returns the state Google would send back. */
  async function start(client: 'web' | 'mobile' = 'web'): Promise<string> {
    const url = new URL(await services.authorize('gmail', 'user-1', client));
    return url.searchParams.get('state') ?? '';
  }

  describe('authorize', () => {
    it('stores a flow for the user and builds the consent URL', async () => {
      const url = new URL(await services.authorize('gmail', 'user-1', 'web'));

      expect(url.origin + url.pathname).toBe(
        'https://accounts.google.com/o/oauth2/v2/auth',
      );
      expect(url.searchParams.get('access_type')).toBe('offline');
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(url.searchParams.get('scope')?.split(' ')).toEqual(GMAIL_SCOPES);
      expect(url.searchParams.get('redirect_uri')).toBe(
        'http://api.test/api/v1/services/gmail/connection/callback',
      );
      const state = url.searchParams.get('state') ?? '';
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({
        stateHash: hashToken(state),
        purpose: 'connect',
        provider: 'google',
        serviceId: 'gmail',
        userId: 'user-1',
        client: 'web',
      });
    });

    it('refuses an unknown service', async () => {
      await expect(
        services.authorize('spotify', 'user-1', 'web'),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('refuses a service that needs no connection', async () => {
      await expect(
        services.authorize('timer', 'user-1', 'web'),
      ).rejects.toMatchObject({ status: 409, code: 'no_auth_needed' });
      expect(stored).toEqual([]);
    });
  });

  describe('callback', () => {
    it('saves the encrypted tokens for the user who started the flow', async () => {
      const state = await start();

      const redirect = await services.callback('gmail', { code: 'c', state });

      expect(redirect).toBe(
        'http://web.test/services?service=gmail&status=connected',
      );
      const [verifierSent] = google.exchangeCode.mock.calls[0] as [
        string,
        string,
      ];
      expect(verifierSent).toBe('c');
      const saved = connections.save.mock.calls[0]?.[0] as {
        userId: string;
        accountLabel: string;
        accessTokenEnc: string;
        refreshTokenEnc: string;
        keyId: string;
      };
      expect(saved.userId).toBe('user-1');
      expect(saved.accountLabel).toBe('me@example.com');
      expect(saved.keyId).toBe('k1');
      expect(saved.accessTokenEnc).not.toContain('access');
      expect(decrypt(saved.accessTokenEnc, key)).toBe('access');
      expect(decrypt(saved.refreshTokenEnc, key)).toBe('refresh');
    });

    it('sends the PKCE verifier matching the challenge', async () => {
      const url = new URL(await services.authorize('gmail', 'user-1', 'web'));
      const state = url.searchParams.get('state') ?? '';

      await services.callback('gmail', { code: 'c', state });

      const verifier = (google.exchangeCode.mock.calls[0] as string[])[1] ?? '';
      const { createHash } = await import('node:crypto');
      expect(createHash('sha256').update(verifier).digest('base64url')).toBe(
        url.searchParams.get('code_challenge'),
      );
    });

    it('redirects the mobile client to the app', async () => {
      const state = await start('mobile');
      await expect(
        services.callback('gmail', { code: 'c', state }),
      ).resolves.toBe('area://services?service=gmail&status=connected');
    });

    it('answers flow_expired for an unknown state, and for a state used twice', async () => {
      await expect(
        services.callback('gmail', { code: 'c', state: 'made-up' }),
      ).resolves.toContain('error=flow_expired');

      const state = await start();
      await services.callback('gmail', { code: 'c', state });
      await expect(
        services.callback('gmail', { code: 'c', state }),
      ).resolves.toContain('error=flow_expired');
      expect(connections.save).toHaveBeenCalledTimes(1);
    });

    it('answers flow_expired after 10 minutes', async () => {
      const state = await start();
      const flow = stored[0];
      if (flow) flow.expiresAt = new Date(Date.now() - 1000);

      await expect(
        services.callback('gmail', { code: 'c', state }),
      ).resolves.toContain('error=flow_expired');
      expect(google.exchangeCode).not.toHaveBeenCalled();
    });

    it('answers access_denied when the user refuses at Google', async () => {
      const state = await start();
      await expect(
        services.callback('gmail', { error: 'access_denied', state }),
      ).resolves.toContain('error=access_denied');
      expect(connections.save).not.toHaveBeenCalled();
    });

    it('answers missing_scopes when a Gmail permission was unticked', async () => {
      google.exchangeCode.mockResolvedValueOnce({
        accessToken: 'access',
        expiresAt: new Date(),
        scopes: ['openid', 'https://www.googleapis.com/auth/gmail.readonly'],
      });
      const state = await start();

      await expect(
        services.callback('gmail', { code: 'c', state }),
      ).resolves.toContain('error=missing_scopes');
      expect(connections.save).not.toHaveBeenCalled();
    });

    it('answers provider_error when Google refuses the code', async () => {
      google.exchangeCode.mockRejectedValueOnce(
        new OAuthProviderError('invalid_grant'),
      );
      const state = await start();

      await expect(
        services.callback('gmail', { code: 'c', state }),
      ).resolves.toContain('error=provider_error');
      expect(connections.save).not.toHaveBeenCalled();
    });

    describe('on an unexpected error', () => {
      let logged: ReturnType<typeof vi.spyOn>;

      beforeEach(() => {
        logged = vi
          .spyOn(Logger.prototype, 'error')
          .mockImplementation(() => undefined);
      });

      afterEach(() => {
        logged.mockRestore();
      });

      it('still redirects to the client, with internal_error, and logs it', async () => {
        connections.save.mockRejectedValueOnce(new Error('database down'));
        const state = await start('mobile');

        const redirect = await services.callback('gmail', { code: 'c', state });

        expect(redirect).toBe(
          'area://services?service=gmail&error=internal_error',
        );
        expect(logged).toHaveBeenCalledWith(
          expect.stringContaining('database down'),
        );
      });

      it('redirects to the web client when the flow could not be read', async () => {
        flows.consume.mockRejectedValueOnce(new Error('database down'));

        await expect(
          services.callback('gmail', { code: 'c', state: 'any' }),
        ).resolves.toBe(
          'http://web.test/services?service=gmail&error=internal_error',
        );
      });
    });
  });

  describe('callback of a provider with a setup left (GitHub)', () => {
    /**
     * Starts connecting GitHub. The fake consent URL carries no state, so the callback
     * takes the last flow whatever state it gets.
     */
    async function startGitHub(client: 'web' | 'mobile'): Promise<void> {
      flows.consume.mockImplementation(async () => stored.pop());
      await services.authorize('github', 'user-1', client);
    }
    it('saves the connection, then sends the web client to install the App', async () => {
      await startGitHub('web');
      await expect(
        services.callback('github', { code: 'c', state: 'the-state' }),
      ).resolves.toBe('https://github.com/apps/area-test/installations/new');
      expect(github.setupUrl).toHaveBeenCalledWith('ghu_access');
      expect(connections.save).toHaveBeenCalledWith(
        expect.objectContaining({
          serviceId: 'github',
          accountLabel: 'octocat',
        }),
      );
    });

    it('goes back to the client when the App is already installed', async () => {
      github.setupUrl.mockResolvedValue(undefined);
      await startGitHub('web');
      await expect(
        services.callback('github', { code: 'c', state: 'the-state' }),
      ).resolves.toBe(
        'http://web.test/services?service=github&status=connected',
      );
    });

    it('sends the mobile client back to the app, without asking', async () => {
      await startGitHub('mobile');
      await expect(
        services.callback('github', { code: 'c', state: 'the-state' }),
      ).resolves.toBe('area://services?service=github&status=connected');
      expect(github.setupUrl).not.toHaveBeenCalled();
    });

    it('still connects when the setup check fails', async () => {
      github.setupUrl.mockRejectedValue(new OAuthProviderError('http_502'));
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      await startGitHub('web');
      await expect(
        services.callback('github', { code: 'c', state: 'the-state' }),
      ).resolves.toBe(
        'http://web.test/services?service=github&status=connected',
      );
      expect(connections.save).toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  describe('callback for another service', () => {
    it('answers flow_expired for a service that needs no connection, or is unknown', async () => {
      for (const serviceId of ['timer', 'spotify']) {
        const state = await start();
        await expect(
          services.callback(serviceId, { code: 'c', state }),
        ).resolves.toBe(
          `http://web.test/services?service=${serviceId}&error=flow_expired`,
        );
      }
      expect(google.exchangeCode).not.toHaveBeenCalled();
    });

    it('answers flow_expired for a flow of another service at the same provider', async () => {
      // A second Google service (Drive…): its consent must not connect Gmail.
      const state = await start();
      stored[0].serviceId = 'google_drive';

      await expect(
        services.callback('gmail', { code: 'c', state }),
      ).resolves.toBe(
        'http://web.test/services?service=gmail&error=flow_expired',
      );
      expect(google.exchangeCode).not.toHaveBeenCalled();
      expect(connections.save).not.toHaveBeenCalled();
    });

    it('answers flow_expired for a flow started at another provider', async () => {
      const state = await start();
      stored[0].provider = 'github';

      await expect(
        services.callback('gmail', { code: 'c', state }),
      ).resolves.toContain('error=flow_expired');
      expect(google.exchangeCode).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('gives every service of the catalogue, with what the user subscribed and connected', async () => {
      const connectedAt = new Date('2026-12-07T13:30:00Z');
      connections.listForUser.mockResolvedValue([
        {
          serviceId: 'gmail',
          connection: {
            status: 'needs_reauth',
            accountLabel: 'me@example.com',
            connectedAt,
          },
        },
        { serviceId: 'discord', connection: null },
      ]);

      await expect(services.list('user-1')).resolves.toEqual([
        { id: 'timer', subscribed: false, connection: null },
        { id: 'discord', subscribed: true, connection: null },
        { id: 'github', subscribed: false, connection: null },
        {
          id: 'gmail',
          subscribed: true,
          connection: {
            status: 'needs_reauth',
            accountLabel: 'me@example.com',
            connectedAt,
          },
        },
      ]);
      expect(connections.listForUser).toHaveBeenCalledWith('user-1');
    });
  });

  describe('disconnect', () => {
    function connection(overrides: Partial<Connection> = {}): Connection {
      return {
        id: 'connection-1',
        userId: 'user-1',
        serviceId: 'gmail',
        accountLabel: 'me@example.com',
        accessTokenEnc: encrypt('the-access', key),
        refreshTokenEnc: encrypt('the-refresh', key),
        keyId: 'k1',
        accessExpiresAt: new Date(),
        status: 'active',
        createdAt: new Date(),
        connectedAt: new Date(),
        ...overrides,
      };
    }

    it('deletes the connection and revokes its refresh token at Google', async () => {
      connections.delete.mockResolvedValue(connection());

      await services.disconnect('user-1', 'gmail');

      expect(connections.delete).toHaveBeenCalledWith('user-1', 'gmail');
      expect(google.revoke).toHaveBeenCalledWith({
        accessToken: 'the-access',
        refreshToken: 'the-refresh',
      });
    });

    it('gives only the access token when there is no refresh token', async () => {
      connections.delete.mockResolvedValue(
        connection({ refreshTokenEnc: null }),
      );
      await services.disconnect('user-1', 'gmail');
      expect(google.revoke).toHaveBeenCalledWith({
        accessToken: 'the-access',
        refreshToken: undefined,
      });
    });

    it('still disconnects when Google fails to revoke', async () => {
      connections.delete.mockResolvedValue(connection());
      google.revoke.mockRejectedValue(new OAuthProviderError('http_503'));
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);

      await expect(
        services.disconnect('user-1', 'gmail'),
      ).resolves.toBeUndefined();
      expect(connections.delete).toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not revoke the gmail connection'),
      );
      warn.mockRestore();
    });

    it('answers 404 when the service is not connected, unknown, or needs no connection', async () => {
      for (const serviceId of ['gmail', 'spotify', 'timer']) {
        await expect(
          services.disconnect('user-1', serviceId),
        ).rejects.toMatchObject({ status: 404 });
      }
      expect(google.revoke).not.toHaveBeenCalled();
    });
  });
});
