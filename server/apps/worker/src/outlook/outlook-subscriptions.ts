import { createHash, randomBytes } from 'node:crypto';
import {
  createSubscription,
  deleteSubscription,
  OUTLOOK_RESOURCE,
  type OwnerContext,
  renewSubscription,
} from '@app/connectors';
import {
  connections,
  DATABASE,
  type Database,
  pushSubscriptions,
  type Transaction,
  workflows,
  workflowTriggers,
} from '@app/database';
import { ConnectionRequiredError, ConnectionTokens } from '@app/oauth';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, exists, sql } from 'drizzle-orm';
import type { WorkerEnv } from '../config/env.js';

export const OUTLOOK_SERVICE_ID = 'outlook_mail';
/** Held by the worker reconciling, so two workers never subscribe the same mailbox. */
export const OUTLOOK_SUBSCRIPTIONS_LOCK_KEY = 7_462_181_904;
/** A subscription ending sooner than this is renewed. */
export const RENEW_BEFORE_MS = 24 * 60 * 60_000;
/** How long one call to Graph may take. */
const GRAPH_TIMEOUT_MS = 15_000;

export interface ReconcileResult {
  created: number;
  renewed: number;
  ended: number;
}

/**
 * Keeps one Graph subscription (a `push_subscriptions` row of `outlook_mail`, on the Inbox)
 * per Outlook Mail connection that needs one: active, and whose
 * owner has an enabled workflow started by Outlook Mail. Run every minute; a quiet minute is
 * one query and no call to Graph.
 *
 * - Wanted with no subscription: subscribe, with a new `clientState` secret.
 * - Ending within a day (or asked by Graph, `reauthorizationRequired`): renew; when Graph
 *   no longer has it, subscribe again.
 * - No longer wanted: end it at Graph (best effort) and forget it.
 *
 * Without `OUTLOOK_NOTIFICATION_URL`, nothing is subscribed: Graph only calls public HTTPS
 * URLs, so the Outlook Actions never start (local development without a tunnel).
 */
@Injectable()
export class OutlookSubscriptions {
  private readonly logger = new Logger(OutlookSubscriptions.name);
  private readonly notificationUrl: string | undefined;
  private warnedNoUrl = false;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tokens: ConnectionTokens,
    config: ConfigService<WorkerEnv, true>,
  ) {
    this.notificationUrl = config.get('OUTLOOK_NOTIFICATION_URL', {
      infer: true,
    });
  }

  async reconcile(now = new Date()): Promise<ReconcileResult> {
    const result: ReconcileResult = { created: 0, renewed: 0, ended: 0 };
    await this.db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ locked: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(${OUTLOOK_SUBSCRIPTIONS_LOCK_KEY}) AS locked`,
      );
      if (!rows[0]?.locked) return;

      const wanted = await this.wanted(tx);
      const stored = await tx
        .select()
        .from(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.serviceId, OUTLOOK_SERVICE_ID),
            eq(pushSubscriptions.resource, OUTLOOK_RESOURCE),
          ),
        );
      const storedBy = new Map(stored.map((s) => [s.connectionId, s]));

      for (const row of stored) {
        if (wanted.has(row.connectionId)) continue;
        await this.end(tx, row);
        result.ended++;
      }

      if (wanted.size > 0 && !this.notificationUrl) {
        if (!this.warnedNoUrl) {
          this.logger.warn(
            'OUTLOOK_NOTIFICATION_URL is not set: Outlook Mail triggers will not start',
          );
          this.warnedNoUrl = true;
        }
        return;
      }

      for (const [connectionId, userId] of wanted) {
        const row = storedBy.get(connectionId);
        try {
          if (!row) {
            await this.subscribe(tx, connectionId, userId, now);
            result.created++;
          } else if (
            row.expiresAt.getTime() - now.getTime() <
            RENEW_BEFORE_MS
          ) {
            const renewed = await renewSubscription(
              row.externalId,
              this.context(userId),
              now,
            );
            if (renewed) {
              await tx
                .update(pushSubscriptions)
                .set({ expiresAt: renewed.expiresAt })
                .where(eq(pushSubscriptions.id, row.id));
              result.renewed++;
            } else {
              await tx
                .delete(pushSubscriptions)
                .where(eq(pushSubscriptions.id, row.id));
              await this.subscribe(tx, connectionId, userId, now);
              result.created++;
            }
          }
        } catch (error) {
          if (error instanceof ConnectionRequiredError) continue;
          this.logger.error(
            `Could not subscribe to the Outlook mailbox of connection ${connectionId}: ${String(error)}`,
          );
        }
      }
    });
    return result;
  }

  /** `connectionId → userId` of the mailboxes to watch. */
  private async wanted(tx: Transaction): Promise<Map<string, string>> {
    const rows = await tx
      .select({ id: connections.id, userId: connections.userId })
      .from(connections)
      .where(
        and(
          eq(connections.serviceId, OUTLOOK_SERVICE_ID),
          eq(connections.status, 'active'),
          exists(
            tx
              .select({ one: sql`1` })
              .from(workflows)
              .innerJoin(
                workflowTriggers,
                eq(workflowTriggers.workflowId, workflows.id),
              )
              .where(
                and(
                  eq(workflows.userId, connections.userId),
                  eq(workflows.enabled, true),
                  eq(workflowTriggers.serviceId, OUTLOOK_SERVICE_ID),
                ),
              ),
          ),
        ),
      );
    return new Map(rows.map((row) => [row.id, row.userId]));
  }

  private async subscribe(
    tx: Transaction,
    connectionId: string,
    userId: string,
    now: Date,
  ): Promise<void> {
    const clientState = randomBytes(32).toString('base64url');
    const subscription = await createSubscription(
      { notificationUrl: this.notificationUrl!, clientState, now },
      this.context(userId),
    );
    await tx.insert(pushSubscriptions).values({
      serviceId: OUTLOOK_SERVICE_ID,
      connectionId,
      userId,
      resource: OUTLOOK_RESOURCE,
      externalId: subscription.id,
      secretHash: createHash('sha256').update(clientState).digest('hex'),
      expiresAt: subscription.expiresAt,
    });
  }

  /** Best effort at Graph: a subscription left there ends on its own within days. */
  private async end(
    tx: Transaction,
    row: typeof pushSubscriptions.$inferSelect,
  ): Promise<void> {
    try {
      await deleteSubscription(row.externalId, this.context(row.userId));
    } catch (error) {
      if (!(error instanceof ConnectionRequiredError)) {
        this.logger.warn(
          `Could not end the Outlook subscription ${row.externalId}: ${String(error)}`,
        );
      }
    }
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.id, row.id));
  }

  private context(userId: string): OwnerContext {
    return {
      accessToken: () => this.tokens.getAccessToken(userId, OUTLOOK_SERVICE_ID),
      signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
    };
  }
}
