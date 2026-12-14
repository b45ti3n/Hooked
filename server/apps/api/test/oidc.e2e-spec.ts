import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { expectToMatchContract } from './contract.js';
import { createTestApp, type TestApp } from './test-app.js';

/** Google's signing key, for the ID tokens of these tests. */
const google = await generateKeyPair('RS256');
const jwks = {
  keys: [{ ...(await exportJWK(google.publicKey)), kid: 'k1', alg: 'RS256' }],
};

describe('Sign in with Google (e2e)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());
  const fetchMock = vi.fn<typeof fetch>();

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
    await t.db.query('DELETE FROM oauth_flows');
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await t.close();
  });

  /** Google, signing in `sub` with this email, for the nonce of the flow. */
  function googleSignsIn(nonce: string, sub: string, email: string) {
    fetchMock.mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
        return Response.json(jwks);
      }
      if (url !== 'https://oauth2.googleapis.com/token') {
        throw new Error(`Unexpected request to ${url}`);
      }
      const now = Math.floor(Date.now() / 1000);
      const idToken = await new SignJWT({
        iss: 'https://accounts.google.com',
        aud: process.env.GOOGLE_CLIENT_ID,
        sub,
        email,
        email_verified: true,
        nonce,
        iat: now,
        exp: now + 3600,
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .sign(google.privateKey);
      return Response.json({
        access_token: 'access',
        token_type: 'Bearer',
        expires_in: 3599,
        id_token: idToken,
      });
    });
  }

  /** Starts a sign-in, signs in at "Google", and follows the redirect back to the API. */
  async function signInAtGoogle(
    client: 'web' | 'mobile',
    sub = 'google-sub-1',
    email = 'ada@example.com',
  ): Promise<URL> {
    const started = await http()
      .post('/api/v1/auth/oidc/google/authorize')
      .send({ client })
      .expect(200);
    expectToMatchContract(
      started,
      'post',
      '/api/v1/auth/oidc/{provider}/authorize',
    );
    const consent = new URL(started.body.authorizationUrl);
    const state = consent.searchParams.get('state')!;
    googleSignsIn(consent.searchParams.get('nonce')!, sub, email);

    const back = await http()
      .get('/api/v1/auth/oidc/google/callback')
      .query({ code: 'google-code', state, scope: 'openid email profile' })
      .expect(302);
    return new URL(back.headers.location);
  }

  it('lists Google as a sign-in provider', async () => {
    const response = await http().get('/api/v1/auth/providers').expect(200);

    expect(response.body).toEqual([{ id: 'google', name: 'Google' }]);
    expectToMatchContract(response, 'get', '/api/v1/auth/providers');
  });

  it('signs a new web user in: code in the redirect, refresh token in the cookie', async () => {
    const redirect = await signInAtGoogle('web');

    expect(`${redirect.origin}${redirect.pathname}`).toBe(
      `${process.env.WEB_URL}/auth/callback`,
    );
    const exchanged = await http()
      .post('/api/v1/auth/oidc/exchange')
      .send({ code: redirect.searchParams.get('code') })
      .expect(200);
    expectToMatchContract(exchanged, 'post', '/api/v1/auth/oidc/exchange');
    expect(exchanged.body).toEqual({
      accessToken: expect.any(String),
      expiresIn: 900,
    });
    expect(exchanged.headers['set-cookie']?.[0]).toMatch(
      /^area_refresh=.+; Path=\/api\/v1\/auth;.*HttpOnly/,
    );

    const me = await http()
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${exchanged.body.accessToken}`)
      .expect(200);
    expect(me.body).toMatchObject({
      email: 'ada@example.com',
      emailVerified: true,
      hasPassword: false,
      identities: [{ provider: 'google' }],
    });
  });

  it('gives the mobile client its refresh token in the body, and the code works once', async () => {
    const redirect = await signInAtGoogle('mobile');
    expect(redirect.toString()).toMatch(/^area:\/\/auth\/callback\?code=/);
    const code = redirect.searchParams.get('code');

    const exchanged = await http()
      .post('/api/v1/auth/oidc/exchange')
      .send({ code })
      .expect(200);
    expect(exchanged.body.refreshToken).toEqual(expect.any(String));
    expect(exchanged.headers['set-cookie']).toBeUndefined();

    const again = await http()
      .post('/api/v1/auth/oidc/exchange')
      .send({ code })
      .expect(400);
    expect(again.body.code).toBe('invalid_code');
    expectToMatchContract(again, 'post', '/api/v1/auth/oidc/exchange');
  });

  it('signs the same Google account into the same user, linked to the existing account', async () => {
    const { rows } = await t.db.query<{ id: string }>(
      `INSERT INTO users (email, email_verified_at) VALUES ('ada@example.com', now())
       RETURNING id`,
    );

    await signInAtGoogle('web');
    await signInAtGoogle('web', 'google-sub-1', 'ada@new.example');

    const identities = await t.db.query(
      'SELECT user_id, provider, subject FROM identities',
    );
    expect(identities.rows).toEqual([
      { user_id: rows[0].id, provider: 'google', subject: 'google-sub-1' },
    ]);
    const codes = await t.db.query('SELECT user_id FROM login_codes');
    expect(codes.rows).toEqual([
      { user_id: rows[0].id },
      { user_id: rows[0].id },
    ]);
  });

  it('sends the user back with flow_expired for a state it never gave', async () => {
    const back = await http()
      .get('/api/v1/auth/oidc/google/callback')
      .query({ code: 'google-code', state: 'made-up' })
      .expect(302);

    expect(back.headers.location).toBe(
      `${process.env.WEB_URL}/auth/callback?error=flow_expired`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 404 for a provider it does not know', async () => {
    const response = await http()
      .post('/api/v1/auth/oidc/myspace/authorize')
      .send({ client: 'web' })
      .expect(404);
    expectToMatchContract(
      response,
      'post',
      '/api/v1/auth/oidc/{provider}/authorize',
    );
  });
});
