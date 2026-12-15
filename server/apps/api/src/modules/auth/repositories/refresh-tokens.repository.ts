import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database, refreshTokens } from '@app/database';
import { and, eq, isNull, sql } from 'drizzle-orm';

export type Client = 'web' | 'mobile';

export interface NewRefreshToken {
  userId: string;
  familyId: string;
  tokenHash: string;
  client: Client;
  expiresAt: Date;
}

/**
 * What became of a refresh token presented to `/auth/refresh`:
 * - `rotated`: it was valid, and is now replaced by the new token, of the same family;
 * - `reused`: it had already been replaced, so someone else has a copy: its whole family
 *   is now revoked;
 * - `invalid`: unknown, expired or revoked.
 */
export type RotateResult =
  | { status: 'rotated'; userId: string; client: Client }
  | { status: 'reused'; userId: string }
  | { status: 'invalid' };

@Injectable()
export class RefreshTokensRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async create(token: NewRefreshToken): Promise<void> {
    await this.db.insert(refreshTokens).values(token);
  }

  /**
   * Exchanges the token for `next`, in one transaction. The row is locked, so two requests
   * with the same token can't both get a new one: the second finds it replaced, as a thief
   * would, and revokes the family.
   */
  rotate(
    tokenHash: string,
    next: { tokenHash: string; expiresAt: Date },
  ): Promise<RotateResult> {
    return this.db.transaction(async (tx): Promise<RotateResult> => {
      const [current] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, tokenHash))
        .for('update');
      if (!current) return { status: 'invalid' };

      if (current.replacedBy !== null) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: sql`now()` })
          .where(
            and(
              eq(refreshTokens.familyId, current.familyId),
              isNull(refreshTokens.revokedAt),
            ),
          );
        return { status: 'reused', userId: current.userId };
      }
      if (
        current.revokedAt !== null ||
        current.expiresAt.getTime() <= Date.now()
      ) {
        return { status: 'invalid' };
      }

      const [created] = await tx
        .insert(refreshTokens)
        .values({
          userId: current.userId,
          familyId: current.familyId,
          tokenHash: next.tokenHash,
          client: current.client,
          expiresAt: next.expiresAt,
        })
        .returning({ id: refreshTokens.id });
      await tx
        .update(refreshTokens)
        .set({ revokedAt: sql`now()`, replacedBy: created.id })
        .where(eq(refreshTokens.id, current.id));
      return {
        status: 'rotated',
        userId: current.userId,
        client: current.client as Client,
      };
    });
  }

  /** Revokes the token, if it is still valid. Nothing happens for any other token. */
  async revoke(tokenHash: string): Promise<void> {
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(refreshTokens.tokenHash, tokenHash),
          isNull(refreshTokens.revokedAt),
        ),
      );
  }
}
