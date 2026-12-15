import type { OwnerContext, PushEvent } from '../connector.types.js';
import { GraphApiError, graphFetch, toGraphId } from './outlook.api.js';

/**
 * Turns the emails Microsoft Graph notified about into flat `PushEvent`s.
 *
 * Graph's change notifications only say "this email of the Inbox was created / updated",
 * with its id. Whoever receives them (the worker) reads the email with `fetchMessage`, then
 * calls `toOutlookPushEvents`. The events have no scope: the worker sets it to the id of the
 * mailbox's owner, since the connector doesn't know Hooked's users.
 */

/** The types of `PushEvent` Outlook produces, which the listeners subscribe to. */
export const OUTLOOK_EVENTS = {
  /** An email arrived in the Inbox. */
  received: 'message_received',
  /** An email of the Inbox is flagged. */
  flagged: 'message_flagged',
} as const;

/**
 * Marks the emails Hooked sends (`send_email`), so that one arriving in the sender's own
 * Inbox doesn't start `new_email` again: a workflow can't start itself in a loop.
 */
export const HOOKED_HEADER = 'X-Hooked';

/** At most this much of an email's body goes into a run, which stores it. */
export const MAX_BODY_LENGTH = 20_000;

/**
 * Older emails don't start `new_email` (one moved back into the Inbox): `hook_events`
 * forgets keys after 7 days, so an older email could start a second run.
 */
const MAX_RECEIVED_AGE_MS = 7 * 24 * 60 * 60_000;

interface Recipient {
  emailAddress?: { name?: string; address?: string };
}

/** An email, with the fields `fetchMessage` selects. */
export interface GraphMessage {
  id: string;
  conversationId?: string;
  subject?: string | null;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  from?: Recipient | null;
  toRecipients?: Recipient[];
  ccRecipients?: Recipient[];
  receivedDateTime?: string;
  importance?: string;
  hasAttachments?: boolean;
  isRead?: boolean;
  isDraft?: boolean;
  webLink?: string;
  categories?: string[];
  flag?: {
    flagStatus?: string;
    dueDateTime?: { dateTime?: string; timeZone?: string } | null;
  };
  internetMessageHeaders?: { name?: string; value?: string }[] | null;
}

const MESSAGE_FIELDS = [
  'id',
  'conversationId',
  'subject',
  'bodyPreview',
  'body',
  'from',
  'toRecipients',
  'ccRecipients',
  'receivedDateTime',
  'importance',
  'hasAttachments',
  'isRead',
  'isDraft',
  'webLink',
  'categories',
  'flag',
  'internetMessageHeaders',
].join(',');

/**
 * The email `messageId`, read with the owner's token, or `undefined` when it no longer
 * exists (deleted since the notification).
 */
export async function fetchMessage(
  messageId: string,
  context: OwnerContext,
): Promise<GraphMessage | undefined> {
  try {
    return await graphFetch<GraphMessage>(
      `/me/messages/${toGraphId('messageId', messageId)}?$select=${MESSAGE_FIELDS}`,
      context,
    );
  } catch (error) {
    if (error instanceof GraphApiError && error.status === 404)
      return undefined;
    throw error;
  }
}

/** What Graph told about an email: `created` and `updated` notifications. */
export type OutlookChange = 'created' | 'updated';

/**
 * The events of an email Graph notified about: `message_received` for a new email of the
 * Inbox (keyed by its id: an email arrives once), `message_flagged` when it is flagged
 * (keyed by its id too, so updating a flagged email doesn't start it again).
 */
export function toOutlookPushEvents(
  changes: ReadonlySet<OutlookChange>,
  message: GraphMessage,
  now: Date = new Date(),
): PushEvent[] {
  if (message.isDraft) return [];
  const data = summarize(message);
  const events: PushEvent[] = [];

  const receivedAt = Date.parse(message.receivedDateTime ?? '');
  if (
    changes.has('created') &&
    !sentByHooked(message) &&
    Number.isFinite(receivedAt) &&
    now.getTime() - receivedAt <= MAX_RECEIVED_AGE_MS
  ) {
    events.push({
      type: OUTLOOK_EVENTS.received,
      key: `received:${message.id}`,
      scope: '',
      data,
    });
  }
  if (message.flag?.flagStatus === 'flagged') {
    events.push({
      type: OUTLOOK_EVENTS.flagged,
      key: `flagged:${message.id}`,
      scope: '',
      data: {
        ...data,
        flagDueAt: message.flag.dueDateTime?.dateTime
          ? toIso(message.flag.dueDateTime.dateTime)
          : '',
      },
    });
  }
  return events;
}

function sentByHooked(message: GraphMessage): boolean {
  return (message.internetMessageHeaders ?? []).some(
    (header) => header.name?.toLowerCase() === HOOKED_HEADER.toLowerCase(),
  );
}

/** The outputs of the Actions: flat strings, booleans, for templates and filters. */
function summarize(message: GraphMessage): Record<string, unknown> {
  const body = message.body?.content ?? '';
  return {
    messageId: message.id,
    conversationId: message.conversationId ?? '',
    subject: message.subject ?? '',
    from: message.from?.emailAddress?.address ?? '',
    fromName: message.from?.emailAddress?.name ?? '',
    to: addresses(message.toRecipients),
    cc: addresses(message.ccRecipients),
    preview: message.bodyPreview ?? '',
    body: body.length > MAX_BODY_LENGTH ? body.slice(0, MAX_BODY_LENGTH) : body,
    receivedAt: message.receivedDateTime ?? '',
    importance: message.importance ?? 'normal',
    hasAttachments: message.hasAttachments === true,
    isRead: message.isRead === true,
    categories: (message.categories ?? []).join(', '),
    webLink: message.webLink ?? '',
  };
}

function addresses(recipients: Recipient[] | undefined): string {
  return (recipients ?? [])
    .map((recipient) => recipient.emailAddress?.address)
    .filter((address): address is string => !!address)
    .join(', ');
}

/** Graph writes `dueDateTime` in UTC without a zone (`2026-12-15T00:00:00.0000000`). */
function toIso(dateTime: string): string {
  const parsed = Date.parse(
    /[zZ]|[+-]\d\d:\d\d$/.test(dateTime) ? dateTime : `${dateTime}Z`,
  );
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
}
