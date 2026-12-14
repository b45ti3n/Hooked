import {
  DATABASE,
  type Database,
  emailVerificationTokens,
  hookEvents,
  loginCodes,
  oauthFlows,
  refreshTokens,
} from '@app/database';
import { Inject, Injectable } from '@nestjs/common';
import { inArray, isNotNull, lt, or, sql } from 'drizzle-orm';

/**
 * How long an event key stays in `hook_events`. A poller must not return an event older
 * than this: its key would be gone, and it would start a second run.
 */
export const HOOK_EVENT_RETENTION_DAYS = 7;

export type DeletedRows = Record<
  | 'hookEvents'
  | 'oauthFlows'
  | 'loginCodes'
  | 'refreshTokens'
  | 'emailVerificationTokens',
  number
>;

/** Deletes the rows nothing will ever read again. */
@Injectable()
export class ExpiredRows {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async delete(): Promise<DeletedRows> {
    const [hooks, flows, codes, tokens, emails] = await Promise.all([
      this.db
        .delete(hookEvents)
        .where(
          lt(
            hookEvents.createdAt,
            sql`now() - make_interval(days => ${HOOK_EVENT_RETENTION_DAYS})`,
          ),
        ),
      this.db.delete(oauthFlows).where(lt(oauthFlows.expiresAt, sql`now()`)),
      this.db.delete(loginCodes).where(lt(loginCodes.expiresAt, sql`now()`)),
      this.db.delete(refreshTokens).where(
        inArray(
          refreshTokens.familyId,
          this.db
            .select({ familyId: refreshTokens.familyId })
            .from(refreshTokens)
            .groupBy(refreshTokens.familyId)
            .having(sql`max(${refreshTokens.expiresAt}) < now()`),
        ),
      ),
      this.db
        .delete(emailVerificationTokens)
        .where(
          or(
            isNotNull(emailVerificationTokens.usedAt),
            lt(emailVerificationTokens.expiresAt, sql`now()`),
          ),
        ),
    ]);
    return {
      hookEvents: hooks.rowCount ?? 0,
      oauthFlows: flows.rowCount ?? 0,
      loginCodes: codes.rowCount ?? 0,
      refreshTokens: tokens.rowCount ?? 0,
      emailVerificationTokens: emails.rowCount ?? 0,
    };
  }
}
