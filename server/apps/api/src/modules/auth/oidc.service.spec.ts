import { createHash } from 'node:crypto';
import { decrypt } from '@app/oauth';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { hashToken } from '../../common/cipher/tokens.js';
import { ApiError } from '../../common/errors/api-error.js';
import type { Env } from '../../config/env.validation.js';
import type { OAuthFlowsRepository } from '../../services/oauth-flows.repository.js';
import type { UsersRepository } from '../users/users.repository.js';
import type { AuthService, SignedIn } from './auth.service.js';
import { OidcService } from './oidc.service.js';
import type { GoogleOidcClient } from './oidc/google-oidc.client.js';
import {
  InvalidIdTokenError,
  type OidcChecks,
  type OidcIdentity,
  type OidcProvider,
  OidcProviderError,
} from './oidc/oidc-provider.js';
import { OidcProviders } from './oidc/oidc-providers.js';
import type { LoginCodesRepository } from './repositories/login-codes.repository.js';
import type { Client } from './repositories/refresh-tokens.repository.js';
import { FakeAuthStore } from './repositories/testing/fake-auth-store.js';

const KEY = Buffer.alloc(32, 7);
const ENV = {
  TOKEN_ENCRYPTION_KEY: KEY,
  API_URL: 'https://api.area.test',
  WEB_URL: 'https://area.test',
};

class FakeProvider implements OidcProvider {
  readonly id = 'google';
  readonly name = 'Google';
  identity: OidcIdentity = {
    subject: 'google-sub-1',
    email: 'ada@example.com',
    emailVerified: true,
  };
  authorizationUrl = vi.fn(
    (request: { state: string }) =>
      `https://idp.test/auth?state=${request.state}`,
  );
  identify = vi.fn(
    async (_url: URL, _checks: OidcChecks): Promise<OidcIdentity> =>
      this.identity,
  );
}

describe('OidcService', () => {
  let store: FakeAuthStore;
  let provider: FakeProvider;
  let startSession: ReturnType<typeof vi.fn>;
  let oidc: OidcService;
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    store = new FakeAuthStore();
    provider = new FakeProvider();
    startSession = vi.fn(
      async (userId: string, client: Client): Promise<SignedIn> => ({
        accessToken: `access-of-${userId}`,
        expiresIn: 900,
        refreshToken: 'refresh',
        refreshTokenExpiresAt: new Date(),
        client,
      }),
    );
    oidc = new OidcService(
      new OidcProviders(provider as unknown as GoogleOidcClient),
      store.flowsRepository as OAuthFlowsRepository,
      store.loginCodesRepository as LoginCodesRepository,
      store.usersRepository as UsersRepository,
      { startSession } as unknown as AuthService,
      {
        get: (key: keyof typeof ENV) => ENV[key],
      } as unknown as ConfigService<Env, true>,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Starts a sign-in and returns the state the provider would send back. */
  async function started(client: Client = 'web'): Promise<string> {
    const url = new URL(await oidc.authorize('google', client));
    return url.searchParams.get('state')!;
  }

  /** The provider sends the user back with a code. */
  const callback = async (state: string, query: object = { code: 'c0de' }) =>
    new URL(await oidc.callback('google', { state, ...query }));

  describe('providers', () => {
    it('lists the sign-in buttons', () => {
      expect(oidc.listProviders()).toEqual([{ id: 'google', name: 'Google' }]);
    });
  });

  describe('authorize', () => {
    it('stores a 10 minute login flow with a hashed state and an encrypted PKCE verifier', async () => {
      const state = await started('mobile');

      const [flow] = store.flows;
      expect(flow).toMatchObject({
        stateHash: hashToken(state),
        purpose: 'login',
        provider: 'google',
        serviceId: null,
        userId: null,
        client: 'mobile',
        nonce: expect.any(String),
      });
      const minutes = (flow.expiresAt.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(9.9);
      expect(minutes).toBeLessThanOrEqual(10);

      const verifier = decrypt(flow.codeVerifierEnc!, KEY);
      expect(provider.authorizationUrl).toHaveBeenCalledWith({
        redirectUri: 'https://api.area.test/api/v1/auth/oidc/google/callback',
        state,
        nonce: flow.nonce,
        codeChallenge: createHash('sha256')
          .update(verifier)
          .digest('base64url'),
      });
    });

    it('refuses an unknown provider with 404', async () => {
      await expect(oidc.authorize('myspace', 'web')).rejects.toEqual(
        ApiError.notFound(),
      );
      expect(store.flows).toEqual([]);
    });
  });

  describe('callback', () => {
    it('creates a verified user with the identity, and redirects the web client with a one-time code', async () => {
      const state = await started();
      const { nonce, codeVerifierEnc } = store.flows[0];

      const redirect = await callback(state);

      expect(`${redirect.origin}${redirect.pathname}`).toBe(
        'https://area.test/auth/callback',
      );
      const code = redirect.searchParams.get('code')!;
      const [user] = store.users;
      expect(user).toMatchObject({
        email: 'ada@example.com',
        emailVerifiedAt: expect.any(Date),
        passwordHash: null,
      });
      expect(store.identities).toMatchObject([
        { userId: user.id, provider: 'google', subject: 'google-sub-1' },
      ]);
      expect(store.loginCodes).toEqual([
        {
          codeHash: hashToken(code),
          userId: user.id,
          client: 'web',
          expiresAt: expect.any(Date),
        },
      ]);
      const seconds =
        (store.loginCodes[0].expiresAt.getTime() - Date.now()) / 1000;
      expect(seconds).toBeGreaterThan(59);
      expect(seconds).toBeLessThanOrEqual(60);

      const [url, checks] = provider.identify.mock.calls[0];
      expect(url.toString()).toBe(
        `https://api.area.test/api/v1/auth/oidc/google/callback?code=c0de&state=${state}`,
      );
      expect(checks).toEqual({
        state,
        nonce,
        codeVerifier: decrypt(codeVerifierEnc!, KEY),
      });
    });

    it('redirects the mobile client to the app', async () => {
      const redirect = await callback(await started('mobile'));

      expect(redirect.protocol).toBe('area:');
      expect(redirect.toString()).toMatch(/^area:\/\/auth\/callback\?code=/);
      expect(store.loginCodes[0].client).toBe('mobile');
    });

    it('signs in the user the identity is linked to, even with another email now', async () => {
      const ada = store.addUser({
        email: 'ada@example.com',
        emailVerifiedAt: new Date(),
      });
      store.identities.push({
        id: 'identity',
        userId: ada.id,
        provider: 'google',
        subject: 'google-sub-1',
        createdAt: new Date(),
      });
      provider.identity = { ...provider.identity, email: 'ada@new.example' };

      await callback(await started());

      expect(store.users).toHaveLength(1);
      expect(store.identities).toHaveLength(1);
      expect(store.loginCodes[0].userId).toBe(ada.id);
    });

    it('links the identity to the user with the same verified email, who keeps their password', async () => {
      const ada = store.addUser({
        email: 'ada@example.com',
        passwordHash: 'hashed:pw',
        emailVerifiedAt: new Date(),
      });

      await callback(await started());

      expect(store.users).toEqual([ada]);
      expect(ada.passwordHash).toBe('hashed:pw');
      expect(store.identities).toMatchObject([{ userId: ada.id }]);
      expect(store.loginCodes[0].userId).toBe(ada.id);
    });

    it('takes over an unconfirmed account with the same email: its password and links are dropped', async () => {
      const squatter = store.addUser({
        email: 'ada@example.com',
        passwordHash: 'hashed:squatter',
      });
      store.verificationTokens.push({
        userId: squatter.id,
        tokenHash: 'pending',
        expiresAt: new Date(Date.now() + 60_000),
        usedAt: null,
      });

      await callback(await started());

      expect(squatter.passwordHash).toBeNull();
      expect(squatter.emailVerifiedAt).toBeInstanceOf(Date);
      expect(store.verificationTokens).toEqual([]);
      expect(store.loginCodes[0].userId).toBe(squatter.id);
    });

    it('refuses an email the provider does not vouch for', async () => {
      store.addUser({
        email: 'ada@example.com',
        emailVerifiedAt: new Date(),
      });
      provider.identity = { ...provider.identity, emailVerified: false };

      const redirect = await callback(await started());

      expect(redirect.searchParams.get('error')).toBe('invalid_id_token');
      expect(store.identities).toEqual([]);
      expect(store.loginCodes).toEqual([]);
    });

    it.each([
      ['an unknown state', async () => 'made-up'],
      [
        'an expired flow',
        async () => {
          const state = await started();
          store.flows[0].expiresAt = new Date(Date.now() - 1000);
          return state;
        },
      ],
      [
        'a connect flow',
        async () => {
          const state = await started();
          store.flows[0].purpose = 'connect';
          return state;
        },
      ],
      [
        'a flow of another provider',
        async () => {
          const state = await started();
          store.flows[0].provider = 'github';
          return state;
        },
      ],
    ])('answers flow_expired for %s', async (_case, state) => {
      const redirect = await callback(await state());

      expect(redirect.toString()).toBe(
        'https://area.test/auth/callback?error=flow_expired',
      );
      expect(provider.identify).not.toHaveBeenCalled();
    });

    it('works once per state', async () => {
      const state = await started();
      await callback(state);

      const again = await callback(state);

      expect(again.searchParams.get('error')).toBe('flow_expired');
      expect(store.loginCodes).toHaveLength(1);
    });

    it('answers access_denied when the user refused, without calling the provider', async () => {
      const redirect = await callback(await started('mobile'), {
        error: 'access_denied',
      });

      expect(redirect.toString()).toBe(
        'area://auth/callback?error=access_denied',
      );
      expect(provider.identify).not.toHaveBeenCalled();
    });

    it.each([
      [new InvalidIdTokenError('bad nonce'), 'invalid_id_token'],
      [new OidcProviderError('timeout'), 'provider_error'],
    ])('answers %s with %s', async (error, code) => {
      provider.identify.mockRejectedValueOnce(error);

      const redirect = await callback(await started());

      expect(redirect.searchParams.get('error')).toBe(code);
      expect(store.users).toEqual([]);
    });

    it('answers internal_error, and logs it, when something else fails', async () => {
      const failure = new Error('database is down');
      vi.spyOn(store.usersRepository, 'signInWithIdentity').mockRejectedValue(
        failure,
      );

      const redirect = await callback(await started());

      expect(redirect.searchParams.get('error')).toBe('internal_error');
      expect(logError).toHaveBeenCalledWith(
        expect.stringContaining('database is down'),
      );
    });
  });

  describe('exchange', () => {
    async function codeFor(client: Client) {
      const redirect = await callback(await started(client));
      return redirect.searchParams.get('code')!;
    }

    it('signs in the user of the code, for the client that started', async () => {
      const code = await codeFor('mobile');

      const signedIn = await oidc.exchange(code);

      expect(startSession).toHaveBeenCalledWith(store.users[0].id, 'mobile');
      expect(signedIn.client).toBe('mobile');
    });

    const invalidCode = new ApiError(
      400,
      'invalid_code',
      'Unknown, used or expired code',
    );

    it('works only once', async () => {
      const code = await codeFor('web');
      await oidc.exchange(code);

      await expect(oidc.exchange(code)).rejects.toEqual(invalidCode);
      expect(startSession).toHaveBeenCalledOnce();
    });

    it('refuses an expired code', async () => {
      const code = await codeFor('web');
      store.loginCodes[0].expiresAt = new Date(Date.now() - 1);

      await expect(oidc.exchange(code)).rejects.toEqual(invalidCode);
      expect(startSession).not.toHaveBeenCalled();
    });

    it('refuses an unknown code', async () => {
      await expect(oidc.exchange('made-up')).rejects.toEqual(invalidCode);
    });
  });
});
