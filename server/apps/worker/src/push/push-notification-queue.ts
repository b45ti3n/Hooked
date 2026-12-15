import { DATABASE, type Database, pushNotifications } from '@app/database';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lt, lte } from 'drizzle-orm';

/** Notifications taken at once, per service. */
export const BATCH_SIZE = 50;
/** A notification that fails this many times is dropped. */
export const MAX_ATTEMPTS = 5;
/** Waits before the next try: 30 s, then 1, 2, 4 minutes. */
const RETRY_BASE_MS = 30_000;
/** A notification still queued after a day is dropped: what it named is old news. */
const MAX_AGE_MS = 24 * 60 * 60_000;

/** A notification the API queued (`push_notifications`), with its service's `payload`. */
export interface QueuedNotification {
  id: number;
  connectionId: string;
  userId: string;
  payload: Record<string, unknown>;
  attempts: number;
}

/**
 * How a service handles its notifications: those with the same `groupBy` key are handled
 * together, once (the notifications of one email). `handle` answers `done` (handled, or
 * nothing left to do) or `retry` (the service failed: try again later).
 */
export interface NotificationHandler {
  groupBy(notification: QueuedNotification): string;
  handle(group: QueuedNotification[]): Promise<'done' | 'retry'>;
}

export interface DrainResult {
  /** Groups handled, or with nothing left to do. */
  handled: number;
  /** Groups to try again later. */
  retried: number;
  /** Groups given up after `MAX_ATTEMPTS`. */
  dropped: number;
}

/**
 * The worker's side of `push_notifications`: the notifications services pushed to the API,
 * which only checked and stored them. Takes a service's due notifications with
 * `FOR UPDATE SKIP LOCKED`, so two workers never handle the same ones, lets the service
 * handle them, then deletes them, or delays them after a failure, up to `MAX_ATTEMPTS`.
 *
 * A worker that stops between handling and deleting handles the same notifications again:
 * the handler must be idempotent (dispatched events are, through `hook_events`).
 */
@Injectable()
export class PushNotificationQueue {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async drain(
    serviceId: string,
    handler: NotificationHandler,
    now = new Date(),
  ): Promise<DrainResult> {
    const result: DrainResult = { handled: 0, retried: 0, dropped: 0 };
    await this.db.transaction(async (tx) => {
      await tx
        .delete(pushNotifications)
        .where(
          and(
            eq(pushNotifications.serviceId, serviceId),
            lt(
              pushNotifications.receivedAt,
              new Date(now.getTime() - MAX_AGE_MS),
            ),
          ),
        );
      const rows = await tx
        .select({
          id: pushNotifications.id,
          connectionId: pushNotifications.connectionId,
          userId: pushNotifications.userId,
          payload: pushNotifications.payload,
          attempts: pushNotifications.attempts,
        })
        .from(pushNotifications)
        .where(
          and(
            eq(pushNotifications.serviceId, serviceId),
            lte(pushNotifications.notBefore, now),
          ),
        )
        .orderBy(pushNotifications.id)
        .limit(BATCH_SIZE)
        .for('update', { skipLocked: true });

      const groups = new Map<string, QueuedNotification[]>();
      for (const row of rows) {
        const notification = {
          ...row,
          payload: (row.payload ?? {}) as Record<string, unknown>,
        };
        const key = handler.groupBy(notification);
        groups.set(key, [...(groups.get(key) ?? []), notification]);
      }

      const done: number[] = [];
      const retry: QueuedNotification[] = [];
      for (const group of groups.values()) {
        const outcome = await handler.handle(group);
        const attempts = Math.max(...group.map((n) => n.attempts)) + 1;
        if (outcome === 'done') {
          result.handled++;
          done.push(...group.map((n) => n.id));
        } else if (attempts >= MAX_ATTEMPTS) {
          result.dropped++;
          done.push(...group.map((n) => n.id));
        } else {
          result.retried++;
          retry.push(...group.map((n) => ({ ...n, attempts })));
        }
      }

      if (done.length > 0) {
        await tx
          .delete(pushNotifications)
          .where(inArray(pushNotifications.id, done));
      }
      for (const notification of retry) {
        await tx
          .update(pushNotifications)
          .set({
            attempts: notification.attempts,
            notBefore: new Date(
              now.getTime() + RETRY_BASE_MS * 2 ** (notification.attempts - 1),
            ),
          })
          .where(eq(pushNotifications.id, notification.id));
      }
    });
    return result;
  }
}
