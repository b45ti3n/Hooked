import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { ApiError } from '../../common/errors/api-error.js';
import {
  type PushNotificationInput,
  PushRepository,
  type StoredPushSubscription,
} from './push.repository.js';

/** The service whose subscriptions and notifications these are. */
const SERVICE_ID = 'outlook_mail';

/** Graph sends at most a few hundred notifications at once: more is not Graph. */
const MAX_NOTIFICATIONS = 1000;
/** A Graph validation token is short; a long one is not Graph. */
export const MAX_VALIDATION_TOKEN_LENGTH = 2048;
const MESSAGE_ID = /^[A-Za-z0-9_=+-]{1,1024}$/;

const notificationSchema = z.object({
  subscriptionId: z.string().min(1).max(200),
  clientState: z.string().max(1024).optional(),
  /** Set on a change notification. */
  changeType: z.string().optional(),
  resource: z.string().max(2048).optional(),
  resourceData: z.object({ id: z.string().optional() }).loose().optional(),
  /** Set on a lifecycle notification instead. */
  lifecycleEvent: z.string().optional(),
});
type Notification = z.infer<typeof notificationSchema>;

const bodySchema = z.object({
  value: z.array(notificationSchema.loose()).max(MAX_NOTIFICATIONS),
});

/**
 * Receives Microsoft Graph's notifications for Outlook Mail
 * (`POST /api/v1/webhooks/outlook_mail`).
 *
 * Graph waits 3 seconds at most, and the notification only names the email: reading it
 * takes a call to Graph with the owner's token. So the API only checks the notification and
 * queues it (`push_notifications`); the worker reads the email and starts the runs.
 *
 * A notification is Graph's when it names a stored subscription and carries its
 * `clientState`, a secret only Graph and Hooked know. One naming an unknown subscription
 * (one whose connection was deleted, which Graph ends on its own) is ignored with `202`, so
 * Graph doesn't retry it for hours.
 */
@Injectable()
export class OutlookWebhooksService {
  private readonly logger = new Logger(OutlookWebhooksService.name);

  constructor(private readonly repository: PushRepository) {}

  /**
   * Graph checks the URL when a subscription is created: it must get the token back as
   * plain text, within 10 seconds.
   */
  validate(token: string): string {
    if (token.length > MAX_VALIDATION_TOKEN_LENGTH) {
      throw new ApiError(
        400,
        'bad_request',
        'The validation token is too long',
      );
    }
    return token;
  }

  /** Checks and queues a delivery. Returns how many notifications were accepted. */
  async receive(body: Buffer | undefined): Promise<number> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body?.toString('utf8') ?? '');
    } catch {
      throw new ApiError(400, 'bad_request', 'The body is not JSON');
    }
    const result = bodySchema.safeParse(parsed);
    if (!result.success) {
      throw new ApiError(
        400,
        'bad_request',
        'The body is not a Microsoft Graph notification',
      );
    }
    const notifications = result.data.value;

    const stored = new Map(
      (
        await this.repository.findSubscriptions(SERVICE_ID, [
          ...new Set(notifications.map((n) => n.subscriptionId)),
        ])
      ).map((s) => [s.externalId, s]),
    );
    const known = notifications.flatMap((notification) => {
      const subscription = stored.get(notification.subscriptionId);
      return subscription ? [{ notification, subscription }] : [];
    });
    if (
      known.some(
        ({ notification, subscription }) =>
          !hasClientState(subscription, notification.clientState),
      )
    ) {
      throw new ApiError(
        401,
        'invalid_signature',
        'The clientState does not match the subscription',
      );
    }

    const queued: PushNotificationInput[] = [];
    for (const { notification, subscription } of known) {
      if (notification.lifecycleEvent !== undefined) {
        await this.lifecycle(notification.lifecycleEvent, subscription);
        continue;
      }
      const changeType = notification.changeType;
      const messageId = messageIdOf(notification);
      if (
        (changeType === 'created' || changeType === 'updated') &&
        messageId !== undefined
      ) {
        queued.push({
          connectionId: subscription.connectionId,
          userId: subscription.userId,
          payload: { changeType, messageId },
        });
      }
    }
    await this.repository.enqueue(SERVICE_ID, queued);
    return queued.length;
  }

  /**
   * `reauthorizationRequired`: renew it (the worker, within a minute).
   * `subscriptionRemoved`: Graph ended it; the worker subscribes again if still wanted.
   * `missed`: Graph dropped notifications; those emails start nothing.
   */
  private async lifecycle(
    event: string,
    subscription: StoredPushSubscription,
  ): Promise<void> {
    switch (event) {
      case 'reauthorizationRequired':
        await this.repository.renewSoon(SERVICE_ID, subscription.externalId);
        return;
      case 'subscriptionRemoved':
        await this.repository.forget(SERVICE_ID, subscription.externalId);
        return;
      case 'missed':
        this.logger.warn(
          `Microsoft Graph missed notifications of the Outlook subscription ${subscription.externalId}`,
        );
        return;
      default:
        this.logger.warn(`Unknown Outlook lifecycle event ${event}`);
    }
  }
}

/**
 * Compared as SHA-256 hashes, in constant time. Every Outlook subscription has a secret: one
 * without it accepts nothing.
 */
function hasClientState(
  subscription: StoredPushSubscription,
  clientState: string | undefined,
): boolean {
  if (clientState === undefined || subscription.secretHash === null) {
    return false;
  }
  const received = createHash('sha256').update(clientState).digest();
  const expected = Buffer.from(subscription.secretHash, 'hex');
  return (
    received.length === expected.length && timingSafeEqual(received, expected)
  );
}

/**
 * The email's id: `resourceData.id`, or the end of `resource`
 * (`Users/{user}/Messages/{id}` or `Users('{user}')/Messages('{id}')`).
 */
function messageIdOf(notification: Notification): string | undefined {
  const fromResource = /Messages(?:\('([^']+)'\)|\/([^/]+))$/i.exec(
    notification.resource ?? '',
  );
  const id =
    notification.resourceData?.id ?? fromResource?.[1] ?? fromResource?.[2];
  return id !== undefined && MESSAGE_ID.test(id) ? id : undefined;
}
