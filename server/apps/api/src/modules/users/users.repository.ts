import { Inject, Injectable } from '@nestjs/common';
import {
  DATABASE,
  type Database,
  emailVerificationTokens,
  identities,
  userCredentials,
  users,
} from '@app/database';
import { and, asc, eq, sql } from 'drizzle-orm';

export type Locale = 'en' | 'fr';

/** A user as sign-in sees it. `passwordHash` is null for an account without a password. */
export interface UserAccount {
  id: string;
  email: string;
  locale: Locale;
  emailVerifiedAt: Date | null;
  passwordHash: string | null;
}

export interface UserProfile {
  id: string;
  email: string;
  emailVerified: boolean;
  locale: Locale;
  hasPassword: boolean;
  identities: { id: string; provider: string; createdAt: Date }[];
  createdAt: Date;
}

export interface NewLocalUser {
  email: string;
  locale: Locale;
  passwordHash: string;
  verification: { tokenHash: string; expiresAt: Date };
}

/** An account at a sign-in provider, whose email the provider vouches for. */
export interface VerifiedIdentity {
  provider: string;
  subject: string;
  /** In lower case. */
  email: string;
}

@Injectable()
export class UsersRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** `email` must already be in lower case. */
  async findAccountByEmail(email: string): Promise<UserAccount | undefined> {
    const [row] = await this.db
      .select({
        id: users.id,
        email: users.email,
        locale: users.locale,
        emailVerifiedAt: users.emailVerifiedAt,
        passwordHash: userCredentials.passwordHash,
      })
      .from(users)
      .leftJoin(userCredentials, eq(userCredentials.userId, users.id))
      .where(eq(sql`lower(${users.email})`, email));
    return row && { ...row, locale: row.locale as Locale };
  }

  /**
   * Creates the user, its password and its first verification token in one transaction.
   * Returns `undefined`, and writes nothing, when the email is already taken.
   */
  createLocalUser(user: NewLocalUser): Promise<{ id: string } | undefined> {
    return this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({ email: user.email, locale: user.locale })
        .onConflictDoNothing()
        .returning({ id: users.id });
      if (!created) return undefined;

      await tx
        .insert(userCredentials)
        .values({ userId: created.id, passwordHash: user.passwordHash });
      await tx.insert(emailVerificationTokens).values({
        userId: created.id,
        tokenHash: user.verification.tokenHash,
        expiresAt: user.verification.expiresAt,
      });
      return created;
    });
  }

  /**
   * The user who signs in with this identity (docs/api.md, OIDC callback), in one
   * transaction:
   * 1. the user it is already linked to;
   * 2. else the user with its email, to whom it gets linked. When that user had not
   *    confirmed the email, the sign-in takes the account over: its password and pending
   *    links are deleted and the email is marked verified, so whoever registered the
   *    address first can't share the account;
   * 3. else a new user, with a verified email.
   */
  signInWithIdentity(identity: VerifiedIdentity): Promise<string> {
    const { provider, subject, email } = identity;
    return this.db.transaction(async (tx) => {
      const [known] = await tx
        .select({ userId: identities.userId })
        .from(identities)
        .where(
          and(
            eq(identities.provider, provider),
            eq(identities.subject, subject),
          ),
        );
      if (known) return known.userId;

      const [existing] = await tx
        .select({ id: users.id, emailVerifiedAt: users.emailVerifiedAt })
        .from(users)
        .where(eq(sql`lower(${users.email})`, email))
        .for('update');

      let userId: string;
      if (existing) {
        userId = existing.id;
        if (existing.emailVerifiedAt === null) {
          await tx
            .delete(userCredentials)
            .where(eq(userCredentials.userId, userId));
          await tx
            .delete(emailVerificationTokens)
            .where(eq(emailVerificationTokens.userId, userId));
          await tx
            .update(users)
            .set({ emailVerifiedAt: sql`now()` })
            .where(eq(users.id, userId));
        }
      } else {
        const [created] = await tx
          .insert(users)
          .values({ email, emailVerifiedAt: sql`now()` })
          .returning({ id: users.id });
        userId = created.id;
      }

      await tx.insert(identities).values({ userId, provider, subject });
      return userId;
    });
  }

  async findProfile(id: string): Promise<UserProfile | undefined> {
    const [row] = await this.db
      .select({
        id: users.id,
        email: users.email,
        locale: users.locale,
        emailVerifiedAt: users.emailVerifiedAt,
        createdAt: users.createdAt,
        passwordHash: userCredentials.passwordHash,
      })
      .from(users)
      .leftJoin(userCredentials, eq(userCredentials.userId, users.id))
      .where(eq(users.id, id));
    if (!row) return undefined;

    const linked = await this.db
      .select({
        id: identities.id,
        provider: identities.provider,
        createdAt: identities.createdAt,
      })
      .from(identities)
      .where(eq(identities.userId, id))
      .orderBy(asc(identities.createdAt));

    return {
      id: row.id,
      email: row.email,
      emailVerified: row.emailVerifiedAt !== null,
      locale: row.locale as Locale,
      hasPassword: row.passwordHash !== null,
      identities: linked,
      createdAt: row.createdAt,
    };
  }
}
