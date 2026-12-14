import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { createTestApp, type TestApp } from './test-app.js';

const PASSWORD = 'correct horse battery';
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

describe('Local accounts (e2e)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
  });
  afterAll(async () => {
    await t.close();
  });

  const register = (body: object) =>
    http().post('/api/v1/auth/register').send(body);
  const verify = (token: string) =>
    http().post('/api/v1/auth/verify-email').send({ token });
  const login = (body: object) => http().post('/api/v1/auth/login').send(body);

  async function tokenSentTo(email: string): Promise<string> {
    const mail = await t.sentMail({ to: email, subject: /confirm/i });
    return mail.link('/verify-email').searchParams.get('token')!;
  }

  /** A confirmed account, ready to sign in. */
  async function confirmedAccount(email = 'ada@example.com') {
    await register({ email, password: PASSWORD }).expect(202);
    await verify(await tokenSentTo(email)).expect(204);
    t.mailbox.clear();
  }

  it('registers, confirms the email, signs in and calls an authenticated route', async () => {
    await register({
      email: '  Ada@Example.com ',
      password: PASSWORD,
      locale: 'fr',
    })
      .expect(202)
      .expect({});

    const { rows } = await t.db.query(
      'SELECT email, locale, email_verified_at FROM users',
    );
    expect(rows).toEqual([
      { email: 'ada@example.com', locale: 'fr', email_verified_at: null },
    ]);

    const mail = await t.sentMail({ to: 'ada@example.com' });
    expect(mail.subject).toBe('Confirmez votre adresse e-mail');
    await verify(mail.link('/verify-email').searchParams.get('token')!).expect(
      204,
    );

    const signedIn = await login({
      email: 'ADA@example.com',
      password: PASSWORD,
      client: 'mobile',
    }).expect(200);
    expect(signedIn.body).toEqual({
      accessToken: expect.any(String),
      expiresIn: 900,
      refreshToken: expect.any(String),
    });

    const me = await http()
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${signedIn.body.accessToken}`)
      .expect(200);
    expect(me.body).toEqual({
      id: expect.any(String),
      email: 'ada@example.com',
      emailVerified: true,
      locale: 'fr',
      hasPassword: true,
      identities: [],
      createdAt: expect.any(String),
    });
  });

  describe('POST /auth/register', () => {
    it('answers 422 problem+json, with one entry per wrong field', async () => {
      const response = await register({
        email: 'not-an-email',
        password: 'short',
        role: 'admin',
      })
        .expect(422)
        .expect('Content-Type', /application\/problem\+json/);

      expect(response.body).toEqual({
        status: 422,
        code: 'validation_failed',
        title: 'Request is not valid',
        errors: [
          {
            path: '/email',
            code: 'invalid_format',
            params: { format: 'email' },
          },
          { path: '/password', code: 'too_short', params: { min: 10 } },
          { path: '/role', code: 'unknown_field' },
        ],
      });
      const { rowCount } = await t.db.query('SELECT 1 FROM users');
      expect(rowCount).toBe(0);
    });

    it('refuses a password longer than 128 characters', async () => {
      const response = await register({
        email: 'ada@example.com',
        password: 'x'.repeat(129),
      }).expect(422);
      expect(response.body.errors).toEqual([
        { path: '/password', code: 'too_long', params: { max: 128 } },
      ]);
    });

    it('answers 202 for a taken email too, and emails the owner instead', async () => {
      await confirmedAccount();

      await register({ email: 'ADA@example.com', password: 'another password' })
        .expect(202)
        .expect({});

      await t.sentMail({
        to: 'ada@example.com',
        subject: 'You already have a Hooked account',
      });
      const { rows } = await t.db.query(
        'SELECT count(*)::int AS users FROM users',
      );
      expect(rows[0].users).toBe(1);
    });

    it('sends a new link to an unconfirmed account, without changing its password', async () => {
      await register({ email: 'ada@example.com', password: PASSWORD }).expect(
        202,
      );
      const firstToken = await tokenSentTo('ada@example.com');
      t.mailbox.clear();

      await register({
        email: 'ada@example.com',
        password: 'attacker password',
      }).expect(202);
      const secondToken = await tokenSentTo('ada@example.com');

      await verify(firstToken).expect(400);
      await verify(secondToken).expect(204);
      await login({
        email: 'ada@example.com',
        password: 'attacker password',
        client: 'web',
      }).expect(401);
      await login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'web',
      }).expect(200);
    });

    it('stores only the hash of the verification token', async () => {
      await register({ email: 'ada@example.com', password: PASSWORD }).expect(
        202,
      );
      const token = await tokenSentTo('ada@example.com');

      const { rows } = await t.db.query(
        'SELECT token_hash FROM email_verification_tokens',
      );
      expect(rows).toEqual([{ token_hash: sha256(token) }]);
    });

    it('answers 400 bad_request to malformed JSON', async () => {
      const response = await http()
        .post('/api/v1/auth/register')
        .set('Content-Type', 'application/json')
        .send('{"email":')
        .expect(400)
        .expect('Content-Type', /application\/problem\+json/);
      expect(response.body).toMatchObject({ status: 400, code: 'bad_request' });
    });
  });

  describe('POST /auth/verify-email', () => {
    const invalidToken = {
      status: 400,
      code: 'invalid_token',
      title: 'Unknown, used or expired token',
    };

    it('refuses an unknown token', async () => {
      await verify('made-up-token').expect(400).expect(invalidToken);
    });

    it('refuses a token used already', async () => {
      await register({ email: 'ada@example.com', password: PASSWORD }).expect(
        202,
      );
      const token = await tokenSentTo('ada@example.com');
      await verify(token).expect(204);

      await verify(token).expect(400).expect(invalidToken);
    });

    it('refuses an expired token', async () => {
      await register({ email: 'ada@example.com', password: PASSWORD }).expect(
        202,
      );
      const token = await tokenSentTo('ada@example.com');
      await t.db.query(
        "UPDATE email_verification_tokens SET expires_at = now() - interval '1 second'",
      );

      await verify(token).expect(400).expect(invalidToken);
      await login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'web',
      }).expect(403);
    });

    it('accepts a token once when two requests carry it at the same time', async () => {
      await register({ email: 'ada@example.com', password: PASSWORD }).expect(
        202,
      );
      const token = await tokenSentTo('ada@example.com');

      const statuses = (await Promise.all([verify(token), verify(token)])).map(
        (r) => r.status,
      );

      expect(statuses.sort((a, b) => a - b)).toEqual([204, 400]);
    });
  });

  describe('POST /auth/login', () => {
    it('sets the refresh token in a cookie for the web client, not in the body', async () => {
      await confirmedAccount();

      const response = await login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'web',
      }).expect(200);

      expect(response.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      const [cookie] = response.get('Set-Cookie') ?? [];
      expect(cookie).toMatch(/^area_refresh=[\w-]{43};/);
      expect(cookie).toContain('Path=/api/v1/auth');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Strict');

      const refreshToken = /^area_refresh=([^;]+)/.exec(cookie)![1];
      const { rows } = await t.db.query(
        "SELECT client, token_hash, expires_at - now() > interval '29 days' AS lasts_30_days FROM refresh_tokens",
      );
      expect(rows).toEqual([
        {
          client: 'web',
          token_hash: sha256(refreshToken),
          lasts_30_days: true,
        },
      ]);
    });

    it('stores the mobile refresh token hashed, with its client', async () => {
      await confirmedAccount();

      const response = await login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'mobile',
      }).expect(200);

      expect(response.get('Set-Cookie')).toBeUndefined();
      const { rows } = await t.db.query(
        'SELECT client, token_hash FROM refresh_tokens',
      );
      expect(rows).toEqual([
        { client: 'mobile', token_hash: sha256(response.body.refreshToken) },
      ]);
    });

    it('answers the same 401 to a wrong password and to an unknown email', async () => {
      await confirmedAccount();
      const invalidCredentials = {
        status: 401,
        code: 'invalid_credentials',
        title: 'Email or password is wrong',
      };

      await login({
        email: 'ada@example.com',
        password: 'wrong password',
        client: 'web',
      })
        .expect(401)
        .expect(invalidCredentials);
      await login({
        email: 'nobody@example.com',
        password: PASSWORD,
        client: 'web',
      })
        .expect(401)
        .expect(invalidCredentials);
    });

    it('answers 403 email_not_verified to the right password of an unconfirmed account', async () => {
      await register({ email: 'ada@example.com', password: PASSWORD }).expect(
        202,
      );

      await login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'web',
      })
        .expect(403)
        .expect({
          status: 403,
          code: 'email_not_verified',
          title: 'Email address is not confirmed yet',
        });
    });

    it('requires the client', async () => {
      const response = await login({
        email: 'ada@example.com',
        password: PASSWORD,
      }).expect(422);
      expect(response.body.errors).toEqual([
        { path: '/client', code: 'required' },
      ]);
    });
  });

  describe('POST /auth/refresh and /auth/logout', () => {
    const invalidRefreshToken = {
      status: 401,
      code: 'invalid_refresh_token',
      title: 'Unknown, expired, revoked or reused refresh token',
    };
    const refresh = () => http().post('/api/v1/auth/refresh');
    const logout = () => http().post('/api/v1/auth/logout');

    /** The `area_refresh` cookie a response sets, as a `Cookie` header. */
    function cookieOf(response: request.Response): string {
      const [cookie] = response.get('Set-Cookie') ?? [];
      const match = /^(area_refresh=[^;]*)/.exec(cookie ?? '');
      if (!match) throw new Error('No area_refresh cookie');
      return match[1];
    }

    async function signIn(client: 'web' | 'mobile') {
      await confirmedAccount();
      return login({
        email: 'ada@example.com',
        password: PASSWORD,
        client,
      }).expect(200);
    }

    it('web: rotates the cookie, and the new access token works', async () => {
      const cookie = cookieOf(await signIn('web'));

      const response = await refresh().set('Cookie', cookie).expect(200);

      expect(response.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      const next = cookieOf(response);
      expect(next).not.toBe(cookie);
      const [setCookie] = response.get('Set-Cookie') ?? [];
      expect(setCookie).toContain('Path=/api/v1/auth');
      expect(setCookie).toContain('HttpOnly');
      await http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${response.body.accessToken}`)
        .expect(200);

      const { rows } = await t.db.query<{
        id: string;
        family_id: string;
        revoked: boolean;
        replaced_by: string | null;
      }>(
        'SELECT id, family_id, revoked_at IS NOT NULL AS revoked, replaced_by FROM refresh_tokens ORDER BY created_at, revoked_at NULLS LAST',
      );
      expect(rows).toHaveLength(2);
      const [old, created] = rows;
      expect(old).toMatchObject({ revoked: true, replaced_by: created.id });
      expect(created).toMatchObject({
        revoked: false,
        replaced_by: null,
        family_id: old.family_id,
      });
    });

    it('mobile: takes the token in the body and answers it in the body', async () => {
      const signedIn = await signIn('mobile');

      const response = await refresh()
        .send({ refreshToken: signedIn.body.refreshToken })
        .expect(200);

      expect(response.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
        refreshToken: expect.any(String),
      });
      expect(response.body.refreshToken).not.toBe(signedIn.body.refreshToken);
      expect(response.get('Set-Cookie')).toBeUndefined();
    });

    it('signs the family out when a replaced token comes back', async () => {
      const cookie = cookieOf(await signIn('web'));
      const next = cookieOf(await refresh().set('Cookie', cookie).expect(200));

      await refresh()
        .set('Cookie', cookie)
        .expect(401)
        .expect(invalidRefreshToken);
      await refresh().set('Cookie', next).expect(401);
    });

    it('gives one new token when two requests carry the same one at once', async () => {
      const cookie = cookieOf(await signIn('web'));

      const statuses = await Promise.all([
        refresh().set('Cookie', cookie),
        refresh().set('Cookie', cookie),
      ]);

      expect(statuses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 401,
      ]);
    });

    it('refuses no token, an unknown one, and an unknown field', async () => {
      await refresh().expect(401).expect(invalidRefreshToken);
      await refresh()
        .set('Cookie', 'area_refresh=unknown')
        .expect(401)
        .expect(invalidRefreshToken);
      await refresh().send({ refreshToken: 'unknown' }).expect(401);
      const response = await refresh().send({ token: 'x' }).expect(422);
      expect(response.body.errors).toEqual([
        { path: '/token', code: 'unknown_field' },
      ]);
    });

    it('web logout: revokes the token and clears the cookie', async () => {
      const cookie = cookieOf(await signIn('web'));

      const response = await logout().set('Cookie', cookie).expect(204);

      const [cleared] = response.get('Set-Cookie') ?? [];
      expect(cleared).toMatch(/^area_refresh=;/);
      expect(cleared).toContain('Path=/api/v1/auth');
      expect(cleared).toContain('Expires=Thu, 01 Jan 1970');
      await refresh().set('Cookie', cookie).expect(401);
    });

    it('mobile logout: revokes the token from the body', async () => {
      const signedIn = await signIn('mobile');

      const response = await logout()
        .send({ refreshToken: signedIn.body.refreshToken })
        .expect(204);

      expect(response.get('Set-Cookie')).toBeUndefined();
      await refresh()
        .send({ refreshToken: signedIn.body.refreshToken })
        .expect(401);
    });

    it('logout answers 204 even without a valid token', async () => {
      await logout().expect(204);
      await logout().send({ refreshToken: 'unknown' }).expect(204);
    });
  });

  describe('rate limits', () => {
    const rateLimited = {
      status: 429,
      code: 'rate_limited',
      title: 'Too many requests',
    };

    it('refuses the 11th sign-in of an IP in a minute, and only on that route', async () => {
      for (let i = 0; i < 10; i++) {
        await login({
          email: `user${i}@example.com`,
          password: PASSWORD,
          client: 'web',
        }).expect(401);
      }

      const response = await login({
        email: 'other@example.com',
        password: PASSWORD,
        client: 'web',
      })
        .expect(429)
        .expect(rateLimited);

      expect(response.type).toBe('application/problem+json');
      const retryAfter = Number(response.get('Retry-After'));
      expect(retryAfter).toBeGreaterThan(0);
      expect(retryAfter).toBeLessThanOrEqual(60);
      expect(response.get('X-RateLimit-Limit-ip')).toBeUndefined();
      await register({ email: 'ada@example.com', password: PASSWORD }).expect(
        202,
      );
    });

    it('refuses the 4th registration of an email in an hour, whatever its case', async () => {
      for (let i = 0; i < 3; i++) {
        await register({ email: 'ada@example.com', password: PASSWORD }).expect(
          202,
        );
      }

      await register({ email: ' ADA@Example.com', password: PASSWORD })
        .expect(429)
        .expect(rateLimited);
      await register({ email: 'bob@example.com', password: PASSWORD }).expect(
        202,
      );
    });
  });

  describe('authenticated routes', () => {
    const unauthenticated = {
      status: 401,
      code: 'unauthenticated',
      title: 'Missing, invalid or expired access token',
    };
    const jwtWithSecret = new JwtService({ secret: process.env.JWT_SECRET });

    it('refuses a request without a token', async () => {
      await http().get('/api/v1/users/me').expect(401).expect(unauthenticated);
    });

    it('refuses a token that is not a valid JWT of this server', async () => {
      const forged = new JwtService({
        secret: 'another-secret-of-32-characters!!',
      }).sign({ sub: 'x' });
      await http()
        .get('/api/v1/users/me')
        .set('Authorization', 'Bearer nonsense')
        .expect(401)
        .expect(unauthenticated);
      await http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${forged}`)
        .expect(401)
        .expect(unauthenticated);
    });

    it('refuses an expired token', async () => {
      await confirmedAccount();
      const { rows } = await t.db.query('SELECT id FROM users');
      const expired = jwtWithSecret.sign({
        sub: rows[0].id,
        exp: Math.floor(Date.now() / 1000) - 1,
      });

      await http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${expired}`)
        .expect(401)
        .expect(unauthenticated);
    });

    it('refuses the token of an account deleted since', async () => {
      await confirmedAccount();
      const signedIn = await login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'mobile',
      });
      await t.db.query('DELETE FROM users');

      await http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${signedIn.body.accessToken}`)
        .expect(401)
        .expect(unauthenticated);
    });
  });
});
