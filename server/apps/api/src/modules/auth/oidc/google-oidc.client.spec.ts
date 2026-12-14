import type { ConfigService } from '@nestjs/config';
import { exportJWK, generateKeyPair, type JWK, SignJWT } from 'jose';
import type { Env } from '../../../config/env.validation.js';
import { GoogleOidcClient } from './google-oidc.client.js';
import { InvalidIdTokenError, OidcProviderError } from './oidc-provider.js';

const CLIENT_ID = 'area-client.apps.googleusercontent.com';
const REDIRECT_URI = 'https://api.area.test/api/v1/auth/oidc/google/callback';
const CHECKS = { state: 'the-state', nonce: 'the-nonce', codeVerifier: 'v' };
const callbackUrl = () =>
  new URL(`${REDIRECT_URI}?code=the-code&state=the-state`);

/** Google's signing key, and a public key Google doesn't publish. */
const google = await generateKeyPair('RS256');
const stranger = await generateKeyPair('RS256');
const publishedKey: JWK = {
  ...(await exportJWK(google.publicKey)),
  kid: 'google-1',
  alg: 'RS256',
  use: 'sig',
};

/** An ID token as Google signs it, with some claims replaced. */
function idToken(
  claims: Record<string, unknown> = {},
  key: CryptoKey = google.privateKey,
) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    sub: 'google-sub-1',
    iat: now,
    exp: now + 3600,
    email: 'Ada@Example.com',
    email_verified: true,
    nonce: 'the-nonce',
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'google-1' })
    .sign(key);
}

/** The URL `fetch` was called with. */
const urlOf = (input: string | URL | Request) =>
  input instanceof Request ? input.url : input.toString();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('GoogleOidcClient', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let client: GoogleOidcClient;

  /** Google's token endpoint answers `tokenResponse`, its keys endpoint the key. */
  function google(tokenResponse: () => Promise<Response>) {
    fetchMock.mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url === 'https://oauth2.googleapis.com/token') return tokenResponse();
      if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
        return json({ keys: [publishedKey] });
      }
      throw new Error(`Unexpected request to ${url}`);
    });
  }
  const answering = (claims?: Record<string, unknown>, key?: CryptoKey) =>
    google(async () =>
      json({
        access_token: 'access',
        token_type: 'Bearer',
        expires_in: 3599,
        id_token: await idToken(claims, key),
      }),
    );

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    client = new GoogleOidcClient({
      get: (key: string) =>
        ({
          GOOGLE_CLIENT_ID: CLIENT_ID,
          GOOGLE_CLIENT_SECRET: 'the-secret',
        })[key],
    } as unknown as ConfigService<Env, true>);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks Google for the identity only, with PKCE and a nonce', () => {
    const url = new URL(
      client.authorizationUrl({
        redirectUri: REDIRECT_URI,
        state: 'the-state',
        nonce: 'the-nonce',
        codeChallenge: 'the-challenge',
      }),
    );

    expect(`${url.origin}${url.pathname}`).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      scope: 'openid email profile',
      state: 'the-state',
      nonce: 'the-nonce',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
    });
  });

  it('trades the code with the verifier and returns the checked identity', async () => {
    answering();

    await expect(client.identify(callbackUrl(), CHECKS)).resolves.toEqual({
      subject: 'google-sub-1',
      email: 'ada@example.com',
      emailVerified: true,
    });

    const [, init] = fetchMock.mock.calls.find(
      ([url]) => urlOf(url) === 'https://oauth2.googleapis.com/token',
    )!;
    const body = new URLSearchParams(init?.body as URLSearchParams | string);
    expect(Object.fromEntries(body)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'the-code',
      code_verifier: 'v',
      redirect_uri: REDIRECT_URI,
      client_id: CLIENT_ID,
      client_secret: 'the-secret',
    });
  });

  it('says when Google does not vouch for the email', async () => {
    answering({ email_verified: false });

    await expect(client.identify(callbackUrl(), CHECKS)).resolves.toMatchObject(
      { emailVerified: false },
    );
  });

  it.each([
    ['another nonce', { nonce: 'replayed' }],
    ['another audience', { aud: 'someone-else' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['an expired token', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['no email', { email: undefined }],
  ])('refuses an ID token with %s', async (_case, claims) => {
    answering(claims);

    await expect(client.identify(callbackUrl(), CHECKS)).rejects.toBeInstanceOf(
      InvalidIdTokenError,
    );
  });

  it('refuses an ID token signed with a key Google does not publish', async () => {
    answering({}, stranger.privateKey);

    await expect(client.identify(callbackUrl(), CHECKS)).rejects.toBeInstanceOf(
      InvalidIdTokenError,
    );
  });

  it('refuses a callback whose state is not the flow one', async () => {
    answering();

    await expect(
      client.identify(callbackUrl(), { ...CHECKS, state: 'other' }),
    ).rejects.toBeInstanceOf(InvalidIdTokenError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports Google refusing the code as a provider failure', async () => {
    google(async () => json({ error: 'invalid_grant' }, 400));

    await expect(client.identify(callbackUrl(), CHECKS)).rejects.toBeInstanceOf(
      OidcProviderError,
    );
  });

  it('reports Google being unreachable as a provider failure', async () => {
    google(async () => {
      throw new TypeError('fetch failed');
    });

    await expect(client.identify(callbackUrl(), CHECKS)).rejects.toBeInstanceOf(
      OidcProviderError,
    );
  });
});
