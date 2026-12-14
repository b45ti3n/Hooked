import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InMemoryMailTransport, MailModule } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ApiError } from '../../common/errors/api-error.js';
import { AccountExistsMail } from '../mail/templates/account-exists.mail.js';
import { VerifyEmailMail } from '../mail/templates/verify-email.mail.js';
import { UsersRepository } from '../users/users.repository.js';
import { AuthService } from './auth.service.js';
import { EmailVerificationTokensRepository } from './repositories/email-verification-tokens.repository.js';
import { PasswordHasher } from '../../common/cipher/password-hasher.js';
import { RefreshTokensRepository } from './repositories/refresh-tokens.repository.js';
import { FakeAuthStore } from './repositories/testing/fake-auth-store.js';
import { hashToken } from '../../common/cipher/tokens.js';

const JWT_SECRET = 'test-secret-of-at-least-32-characters';
const PASSWORD = 'correct horse battery';

/** Hashing is tested in password-hasher.spec.ts; here it only has to be recognizable. */
class FakeHasher {
  hash = vi.fn(async (password: string) => `hashed:${password}`);
  verify = vi.fn(
    async (hash: string, password: string) => hash === `hashed:${password}`,
  );
  verifyNothing = vi.fn(async () => undefined);
}

describe('AuthService', () => {
  let store: FakeAuthStore;
  let hasher: FakeHasher;
  let mailbox: InMemoryMailTransport;
  let jwt: JwtService;
  let auth: AuthService;

  beforeEach(async () => {
    store = new FakeAuthStore();
    hasher = new FakeHasher();
    mailbox = new InMemoryMailTransport();
    jwt = new JwtService({
      secret: JWT_SECRET,
      signOptions: { expiresIn: 900 },
    });

    const module = await Test.createTestingModule({
      imports: [
        MailModule.forRoot({
          transport: mailbox,
          from: 'Hooked <no-reply@area.test>',
          retry: false,
        }),
      ],
      providers: [
        AuthService,
        { provide: UsersRepository, useValue: store.usersRepository },
        {
          provide: EmailVerificationTokensRepository,
          useValue: store.verificationTokensRepository,
        },
        {
          provide: RefreshTokensRepository,
          useValue: store.refreshTokensRepository,
        },
        { provide: PasswordHasher, useValue: hasher },
        { provide: JwtService, useValue: jwt },
        {
          provide: ConfigService,
          useValue: { get: () => 'https://area.test' },
        },
      ],
    }).compile();
    auth = module.get(AuthService);
  });

  /** Mails go out after the response: wait for the one we expect. */
  const sentMail = (
    query: Parameters<InMemoryMailTransport['assertSent']>[0],
  ) => vi.waitFor(() => mailbox.assertSent(query));

  const tokenFrom = (mail: Awaited<ReturnType<typeof sentMail>>) =>
    mail.link('/verify-email').searchParams.get('token')!;

  describe('register', () => {
    it('creates the account with the hashed password and emails a link valid 24 hours', async () => {
      await auth.register({
        email: 'ada@example.com',
        password: PASSWORD,
        locale: 'fr',
      });

      expect(store.users).toMatchObject([
        {
          email: 'ada@example.com',
          locale: 'fr',
          passwordHash: `hashed:${PASSWORD}`,
          emailVerifiedAt: null,
        },
      ]);
      const mail = await sentMail({
        to: 'ada@example.com',
        mail: VerifyEmailMail,
      });
      expect(mail.locale).toBe('fr');
      expect(mail.link('/verify-email').origin).toBe('https://area.test');

      const [token] = store.verificationTokens;
      expect(token.tokenHash).toBe(hashToken(tokenFrom(mail)));
      const hoursValid = (token.expiresAt.getTime() - Date.now()) / 3_600_000;
      expect(hoursValid).toBeGreaterThan(23.9);
      expect(hoursValid).toBeLessThanOrEqual(24);
    });

    it('tells a verified account owner they already have an account, and changes nothing', async () => {
      const owner = store.addUser({
        email: 'ada@example.com',
        locale: 'fr',
        passwordHash: 'hashed:original password',
        emailVerifiedAt: new Date(),
      });

      await auth.register({
        email: 'ada@example.com',
        password: PASSWORD,
        locale: 'en',
      });

      const mail = await sentMail({
        to: 'ada@example.com',
        mail: AccountExistsMail,
      });
      expect(mail.locale).toBe('fr'); // The owner's language, not the request's.
      mailbox.assertNotSent({ mail: VerifyEmailMail });
      expect(store.users).toEqual([owner]);
      expect(store.verificationTokens).toEqual([]);
    });

    it('sends an account without a password (OIDC only) the same "already have an account" email', async () => {
      store.addUser({ email: 'ada@example.com' });

      await auth.register({
        email: 'ada@example.com',
        password: PASSWORD,
        locale: 'en',
      });

      await sentMail({ to: 'ada@example.com', mail: AccountExistsMail });
      expect(store.users[0].passwordHash).toBeNull();
    });

    it('sends a fresh link to an unconfirmed account, invalidates the old one and keeps the password', async () => {
      await auth.register({
        email: 'ada@example.com',
        password: PASSWORD,
        locale: 'en',
      });
      const firstToken = tokenFrom(await sentMail({ to: 'ada@example.com' }));
      mailbox.clear();

      await auth.register({
        email: 'ada@example.com',
        password: 'attacker password',
        locale: 'en',
      });

      const secondToken = tokenFrom(
        await sentMail({ to: 'ada@example.com', mail: VerifyEmailMail }),
      );
      expect(secondToken).not.toBe(firstToken);
      expect(store.users[0].passwordHash).toBe(`hashed:${PASSWORD}`);
      await expect(auth.verifyEmail(firstToken)).rejects.toMatchObject({
        code: 'invalid_token',
      });
      await expect(auth.verifyEmail(secondToken)).resolves.toBeUndefined();
    });

    it('hashes the password even when the email is taken, so timing tells nothing', async () => {
      store.addUser({ email: 'ada@example.com', emailVerifiedAt: new Date() });

      await auth.register({
        email: 'ada@example.com',
        password: PASSWORD,
        locale: 'en',
      });

      expect(hasher.hash).toHaveBeenCalledWith(PASSWORD);
    });

    it('answers normally when the email cannot be sent, and logs the failure', async () => {
      const logError = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      try {
        mailbox.failNext(new Error('SMTP is down'));

        await expect(
          auth.register({
            email: 'ada@example.com',
            password: PASSWORD,
            locale: 'en',
          }),
        ).resolves.toBeUndefined();
        expect(store.users).toHaveLength(1);
        await vi.waitFor(() =>
          expect(logError).toHaveBeenCalledWith(
            'Could not send an email: SMTP is down',
          ),
        );
      } finally {
        logError.mockRestore();
      }
    });
  });

  describe('verifyEmail', () => {
    async function registeredToken() {
      await auth.register({
        email: 'ada@example.com',
        password: PASSWORD,
        locale: 'en',
      });
      return tokenFrom(await sentMail({ to: 'ada@example.com' }));
    }

    it('confirms the email', async () => {
      await auth.verifyEmail(await registeredToken());

      expect(store.users[0].emailVerifiedAt).toBeInstanceOf(Date);
    });

    it('works only once', async () => {
      const token = await registeredToken();
      await auth.verifyEmail(token);

      await expect(auth.verifyEmail(token)).rejects.toEqual(
        new ApiError(400, 'invalid_token', 'Unknown, used or expired token'),
      );
    });

    it('refuses an expired token', async () => {
      const token = await registeredToken();
      store.verificationTokens[0].expiresAt = new Date(Date.now() - 1000);

      await expect(auth.verifyEmail(token)).rejects.toMatchObject({
        status: 400,
        code: 'invalid_token',
      });
      expect(store.users[0].emailVerifiedAt).toBeNull();
    });

    it('refuses an unknown token', async () => {
      await expect(auth.verifyEmail('made-up')).rejects.toMatchObject({
        code: 'invalid_token',
      });
    });
  });

  describe('login', () => {
    function verifiedUser() {
      return store.addUser({
        email: 'ada@example.com',
        passwordHash: `hashed:${PASSWORD}`,
        emailVerifiedAt: new Date(),
      });
    }

    it('issues a 15 minute JWT for the user and a 30 day refresh token, stored hashed', async () => {
      const user = verifiedUser();

      const signedIn = await auth.login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'mobile',
      });

      const claims = await jwt.verifyAsync<{
        sub: string;
        iat: number;
        exp: number;
      }>(signedIn.accessToken);
      expect(claims.sub).toBe(user.id);
      expect(claims.exp - claims.iat).toBe(900);
      expect(Object.keys(claims).sort()).toEqual(['exp', 'iat', 'sub']);
      expect(signedIn.expiresIn).toBe(900);

      expect(store.refreshTokens).toEqual([
        {
          userId: user.id,
          familyId: expect.any(String),
          tokenHash: hashToken(signedIn.refreshToken),
          client: 'mobile',
          expiresAt: signedIn.refreshTokenExpiresAt,
          id: expect.any(String),
          revokedAt: null,
          replacedBy: null,
        },
      ]);
      const daysValid =
        (signedIn.refreshTokenExpiresAt.getTime() - Date.now()) / 86_400_000;
      expect(daysValid).toBeCloseTo(30, 2);
    });

    it('starts a new refresh token family on every sign-in', async () => {
      verifiedUser();
      await auth.login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'web',
      });
      await auth.login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'mobile',
      });

      const [first, second] = store.refreshTokens;
      expect(first.familyId).not.toBe(second.familyId);
      expect([first.client, second.client]).toEqual(['web', 'mobile']);
    });

    it('refuses a wrong password with invalid_credentials', async () => {
      verifiedUser();

      await expect(
        auth.login({
          email: 'ada@example.com',
          password: 'wrong password',
          client: 'web',
        }),
      ).rejects.toEqual(
        new ApiError(401, 'invalid_credentials', 'Email or password is wrong'),
      );
      expect(store.refreshTokens).toEqual([]);
    });

    it('refuses an unknown email with the same error, after the same work', async () => {
      await expect(
        auth.login({
          email: 'nobody@example.com',
          password: PASSWORD,
          client: 'web',
        }),
      ).rejects.toMatchObject({ status: 401, code: 'invalid_credentials' });
      expect(hasher.verifyNothing).toHaveBeenCalledWith(PASSWORD);
    });

    it('refuses an account without a password with the same error', async () => {
      store.addUser({ email: 'ada@example.com', emailVerifiedAt: new Date() });

      await expect(
        auth.login({
          email: 'ada@example.com',
          password: PASSWORD,
          client: 'web',
        }),
      ).rejects.toMatchObject({ status: 401, code: 'invalid_credentials' });
      expect(hasher.verifyNothing).toHaveBeenCalled();
    });

    it('tells the right password of an unconfirmed account that the email is not verified', async () => {
      store.addUser({
        email: 'ada@example.com',
        passwordHash: `hashed:${PASSWORD}`,
      });

      await expect(
        auth.login({
          email: 'ada@example.com',
          password: PASSWORD,
          client: 'web',
        }),
      ).rejects.toEqual(
        new ApiError(
          403,
          'email_not_verified',
          'Email address is not confirmed yet',
        ),
      );
    });

    it('gives a wrong password of an unconfirmed account invalid_credentials, not email_not_verified', async () => {
      store.addUser({
        email: 'ada@example.com',
        passwordHash: `hashed:${PASSWORD}`,
      });

      await expect(
        auth.login({
          email: 'ada@example.com',
          password: 'wrong password',
          client: 'web',
        }),
      ).rejects.toMatchObject({ code: 'invalid_credentials' });
    });
  });

  describe('refresh', () => {
    let warned: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      warned = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      warned.mockRestore();
    });

    async function signIn(client: 'web' | 'mobile' = 'mobile') {
      store.addUser({
        email: 'ada@example.com',
        passwordHash: `hashed:${PASSWORD}`,
        emailVerifiedAt: new Date(),
      });
      return auth.login({
        email: 'ada@example.com',
        password: PASSWORD,
        client,
      });
    }

    const invalid = { status: 401, code: 'invalid_refresh_token' };

    it('gives a new access token and a new refresh token of the same family', async () => {
      const first = await signIn('web');

      const next = await auth.refresh(first.refreshToken);

      const claims = await jwt.verifyAsync<{ sub: string }>(next.accessToken);
      expect(claims.sub).toBe(store.users[0].id);
      expect(next.refreshToken).not.toBe(first.refreshToken);
      expect(next.client).toBe('web');
      const [old, created] = store.refreshTokens;
      expect(created.familyId).toBe(old.familyId);
      expect(created.tokenHash).toBe(hashToken(next.refreshToken));
      expect(old.revokedAt).not.toBeNull();
      expect(old.replacedBy).toBe(created.id);
    });

    it('keeps rotating: each new token works once', async () => {
      const first = await signIn();
      const second = await auth.refresh(first.refreshToken);
      const third = await auth.refresh(second.refreshToken);

      expect(third.refreshToken).not.toBe(second.refreshToken);
      expect(
        store.refreshTokens.filter((t) => t.revokedAt === null),
      ).toHaveLength(1);
    });

    it('revokes the whole family when a replaced token comes back, and logs it', async () => {
      const first = await signIn();
      const second = await auth.refresh(first.refreshToken);

      await expect(auth.refresh(first.refreshToken)).rejects.toMatchObject(
        invalid,
      );
      // The holder of the newest token is signed out too: who is the thief is unknown.
      await expect(auth.refresh(second.refreshToken)).rejects.toMatchObject(
        invalid,
      );
      expect(store.refreshTokens.every((t) => t.revokedAt !== null)).toBe(true);
      expect(warned).toHaveBeenCalledWith(
        expect.stringContaining('family is revoked'),
      );
    });

    it('leaves the other families alone when one is revoked', async () => {
      const phone = await signIn();
      const laptop = await auth.login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'web',
      });
      await auth.refresh(phone.refreshToken);
      await auth.refresh(phone.refreshToken).catch(() => undefined);

      await expect(auth.refresh(laptop.refreshToken)).resolves.toMatchObject({
        client: 'web',
      });
    });

    it('refuses an unknown, a missing, an expired or a signed-out token', async () => {
      await expect(auth.refresh('unknown')).rejects.toMatchObject(invalid);
      await expect(auth.refresh(undefined)).rejects.toMatchObject(invalid);

      const expired = await signIn();
      store.refreshTokens[0].expiresAt = new Date(Date.now() - 1000);
      await expect(auth.refresh(expired.refreshToken)).rejects.toMatchObject(
        invalid,
      );

      const signedOut = await auth.login({
        email: 'ada@example.com',
        password: PASSWORD,
        client: 'mobile',
      });
      await auth.logout(signedOut.refreshToken);
      await expect(auth.refresh(signedOut.refreshToken)).rejects.toMatchObject(
        invalid,
      );
    });
  });

  describe('logout', () => {
    it('does nothing for an unknown token, or no token', async () => {
      await expect(auth.logout('unknown')).resolves.toBeUndefined();
      await expect(auth.logout(undefined)).resolves.toBeUndefined();
    });
  });
});
