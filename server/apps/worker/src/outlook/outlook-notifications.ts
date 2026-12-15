import {
  fetchMessage,
  type OutlookChange,
  toOutlookPushEvents,
} from '@app/connectors';
import { EventDispatcher } from '@app/events';
import { ConnectionRequiredError, ConnectionTokens } from '@app/oauth';
import { Injectable, Logger } from '@nestjs/common';
import {
  type DrainResult,
  type NotificationHandler,
  PushNotificationQueue,
  type QueuedNotification,
} from '../push/push-notification-queue.js';
import { OUTLOOK_SERVICE_ID } from './outlook-subscriptions.js';

/** How long reading one email may take. */
const GRAPH_TIMEOUT_MS = 15_000;

/** What the API's Outlook webhook queues: `{ changeType, messageId }`. */
function changeOf(
  notification: QueuedNotification,
): { changeType: OutlookChange; messageId: string } | undefined {
  const { changeType, messageId } = notification.payload;
  return (changeType === 'created' || changeType === 'updated') &&
    typeof messageId === 'string'
    ? { changeType, messageId }
    : undefined;
}

/**
 * Reads the emails Graph notified about (queued by the API's Outlook webhook) and dispatches
 * them as `PushEvent`s of their owner, which queues the runs. Run every 2 seconds; only reads
 * the queue (`PushNotificationQueue`), never asks Graph what's new.
 *
 * The notifications of one email are handled together, so it is read once. An email deleted
 * since, or an owner who must reconnect, leaves nothing to do; another failure (Graph down)
 * is tried again later.
 */
@Injectable()
export class OutlookNotifications implements NotificationHandler {
  private readonly logger = new Logger(OutlookNotifications.name);

  constructor(
    private readonly queue: PushNotificationQueue,
    private readonly tokens: ConnectionTokens,
    private readonly dispatcher: EventDispatcher,
  ) {}

  drain(now?: Date): Promise<DrainResult> {
    return this.queue.drain(OUTLOOK_SERVICE_ID, this, now);
  }

  groupBy(notification: QueuedNotification): string {
    return `${notification.connectionId}|${changeOf(notification)?.messageId ?? notification.id}`;
  }

  async handle(group: QueuedNotification[]): Promise<'done' | 'retry'> {
    const changes = group.map(changeOf);
    const [first] = changes;
    if (!first) return 'done';
    const { userId } = group[0];
    try {
      const message = await fetchMessage(first.messageId, {
        accessToken: () =>
          this.tokens.getAccessToken(userId, OUTLOOK_SERVICE_ID),
        signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
      });
      if (!message) return 'done';
      const types = new Set(
        changes.flatMap((change) => (change ? [change.changeType] : [])),
      );
      for (const event of toOutlookPushEvents(types, message)) {
        await this.dispatcher.dispatch(OUTLOOK_SERVICE_ID, {
          ...event,
          scope: userId,
        });
      }
      return 'done';
    } catch (error) {
      if (error instanceof ConnectionRequiredError) return 'done';
      this.logger.warn(
        `Could not read the Outlook email ${first.messageId} of user ${userId}: ${String(error)}`,
      );
      return 'retry';
    }
  }
}
