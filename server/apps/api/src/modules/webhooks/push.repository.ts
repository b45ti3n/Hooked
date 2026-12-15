import {
  DATABASE,
  type Database,
  pushNotifications,
  pushSubscriptions,
} from '@app/database';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';

/** A stored subscription, as a webhook needs it to check and route a notification. */
export type StoredPushSubscription = Pick<
  typeof pushSubscriptions.$inferSelect,
  'connectionId' | 'userId' | 'externalId' | 'secretHash'
>;

/** A notification to queue for the worker, with the service's own `payload`. */
export interface PushNotificationInput {
  connectionId: string;
  userId: string;
  payload: Record<string, unknown>;
}

/**
 * What the webhooks of services with per-account subscriptions (Outlook Mail…) read and
 * write: `push_subscriptions` to recognize a notification, `push_notifications` to queue it.
 */
@Injectable()
export class PushRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The service's stored subscriptions among `externalIds`. */
  findSubscriptions(
    serviceId: string,
    externalIds: string[],
  ): Promise<StoredPushSubscription[]> {
    if (externalIds.length === 0) return Promise.resolve([]);
    return this.db
      .select({
        connectionId: pushSubscriptions.connectionId,
        userId: pushSubscriptions.userId,
        externalId: pushSubscriptions.externalId,
        secretHash: pushSubscriptions.secretHash,
      })
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.serviceId, serviceId),
          inArray(pushSubscriptions.externalId, externalIds),
        ),
      );
  }

  /** Queues notifications of the service, for the worker. */
  async enqueue(
    serviceId: string,
    notifications: PushNotificationInput[],
  ): Promise<void> {
    if (notifications.length === 0) return;
    await this.db
      .insert(pushNotifications)
      .values(notifications.map((n) => ({ serviceId, ...n })));
  }

  /** The service wants the subscription renewed: the worker renews those that end first. */
  async renewSoon(serviceId: string, externalId: string): Promise<void> {
    await this.db
      .update(pushSubscriptions)
      .set({ expiresAt: sql`now()` })
      .where(this.byExternalId(serviceId, externalId));
  }

  /** The service ended the subscription: the worker subscribes again if still wanted. */
  async forget(serviceId: string, externalId: string): Promise<void> {
    await this.db
      .delete(pushSubscriptions)
      .where(this.byExternalId(serviceId, externalId));
  }

  private byExternalId(serviceId: string, externalId: string) {
    return and(
      eq(pushSubscriptions.serviceId, serviceId),
      eq(pushSubscriptions.externalId, externalId),
    );
  }
}
