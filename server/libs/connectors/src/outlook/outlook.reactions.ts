import type { ReactionContext, ReactionHandler } from '../connector.types.js';
import { optionalText, requiredText, toBoolean, toList } from '../params.js';
import { graphFetch, toGraphId } from './outlook.api.js';
import { HOOKED_HEADER } from './outlook.events.js';

/**
 * The REActions, in the owner's mailbox through Microsoft Graph. Emails are sent as a draft
 * then sent (`POST /me/messages`, `POST /me/messages/{id}/send`), not with `sendMail`: that
 * gives back the email's id, which later nodes use. Ids are immutable ones
 * (`GRAPH_PREFER`), so the sent email keeps its id in Sent Items.
 */

const MAX_RECIPIENTS = 100;
const MAX_SUBJECT = 998;
const MAX_BODY = 1_000_000;
const IMPORTANCE = ['low', 'normal', 'high'] as const;

interface Recipient {
  emailAddress: { address: string; name?: string };
}

/** `ada@example.com`, or `Ada Lovelace <ada@example.com>`. */
const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+$/;

/** A list of addresses separated by commas, each one checked. */
function toRecipients(
  name: string,
  value: unknown,
  { required }: { required: boolean },
): Recipient[] {
  const list = toList(name, value, MAX_RECIPIENTS);
  if (required && list.length === 0) {
    throw new Error(`${name} must have at least one address`);
  }
  return list.map((entry) => {
    const named = /^(.*?)\s*<([^<>]+)>$/.exec(entry);
    const address = (named ? named[2] : entry).trim();
    if (!ADDRESS.test(address)) {
      throw new Error(`${name} has an address that is not one: ${entry}`);
    }
    const displayName = named?.[1].trim().replace(/^"(.*)"$/, '$1');
    return {
      emailAddress: displayName ? { address, name: displayName } : { address },
    };
  });
}

function toImportance(value: unknown): (typeof IMPORTANCE)[number] {
  if (value === undefined || value === '') return 'normal';
  if (
    typeof value !== 'string' ||
    !(IMPORTANCE as readonly string[]).includes(value)
  ) {
    throw new Error('importance must be low, normal or high');
  }
  return value as (typeof IMPORTANCE)[number];
}

interface CreatedMessage {
  id: string;
  conversationId?: string;
  webLink?: string;
}

/** Sends a draft of the mailbox. Graph answers `202` with nothing. */
async function sendDraft(
  draft: CreatedMessage,
  context: ReactionContext,
): Promise<Record<string, unknown>> {
  await graphFetch(
    `/me/messages/${toGraphId('messageId', draft.id)}/send`,
    context,
    { method: 'POST' },
  );
  return {
    messageId: draft.id,
    conversationId: draft.conversationId ?? '',
  };
}

/** A new email of the mailbox, as a draft. */
function newMessage(
  params: Record<string, unknown>,
  { recipientsRequired }: { recipientsRequired: boolean },
) {
  return {
    subject: optionalText('subject', params.subject, MAX_SUBJECT) ?? '',
    body: {
      contentType: 'Text',
      content: optionalText('body', params.body, MAX_BODY) ?? '',
    },
    toRecipients: toRecipients('to', params.to, {
      required: recipientsRequired,
    }),
    ccRecipients: toRecipients('cc', params.cc, { required: false }),
    bccRecipients: toRecipients('bcc', params.bcc, { required: false }),
    importance: toImportance(params.importance),
  };
}

/** Changes properties of an email: read state, flag. */
async function updateMessage(
  params: Record<string, unknown>,
  context: ReactionContext,
  changes: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const messageId = toGraphId('messageId', params.messageId);
  const updated = await graphFetch<CreatedMessage>(
    `/me/messages/${messageId}`,
    context,
    { method: 'PATCH', body: changes },
  );
  return { messageId: updated.id };
}

/** Moves an email to a folder; with immutable ids, it keeps its id. */
async function moveMessage(
  messageId: unknown,
  folder: string,
  context: ReactionContext,
): Promise<Record<string, unknown>> {
  const moved = await graphFetch<CreatedMessage>(
    `/me/messages/${toGraphId('messageId', messageId)}/move`,
    context,
    { method: 'POST', body: { destinationId: folder } },
  );
  return { messageId: moved.id };
}

export const outlookReactions: Record<string, ReactionHandler> = {
  send_email: async (params, context) => {
    const draft = await graphFetch<CreatedMessage>('/me/messages', context, {
      method: 'POST',
      body: {
        ...newMessage(params, { recipientsRequired: true }),
        internetMessageHeaders: [{ name: HOOKED_HEADER, value: 'sent' }],
      },
    });
    return sendDraft(draft, context);
  },

  /** Answers the sender (or everyone, with `replyAll`), in the email's conversation. */
  reply_to_email: async (params, context) => {
    const messageId = toGraphId('messageId', params.messageId);
    const replyAll = toBoolean('replyAll', params.replyAll, false);
    const draft = await graphFetch<CreatedMessage>(
      `/me/messages/${messageId}/${replyAll ? 'createReplyAll' : 'createReply'}`,
      context,
      {
        method: 'POST',
        body: { comment: requiredText('body', params.body, MAX_BODY) },
      },
    );
    return sendDraft(draft, context);
  },

  forward_email: async (params, context) => {
    const messageId = toGraphId('messageId', params.messageId);
    const draft = await graphFetch<CreatedMessage>(
      `/me/messages/${messageId}/createForward`,
      context,
      {
        method: 'POST',
        body: {
          toRecipients: toRecipients('to', params.to, { required: true }),
          comment: optionalText('comment', params.comment, MAX_BODY) ?? '',
        },
      },
    );
    return sendDraft(draft, context);
  },

  create_draft: async (params, context) => {
    const draft = await graphFetch<CreatedMessage>('/me/messages', context, {
      method: 'POST',
      body: newMessage(params, { recipientsRequired: false }),
    });
    return { messageId: draft.id, webLink: draft.webLink ?? '' };
  },

  move_email: async (params, context) =>
    moveMessage(
      params.messageId,
      decodeURIComponent(toGraphId('folder', params.folder)),
      context,
    ),

  /** To Deleted Items, where it can still be restored: never deleted for good. */
  delete_email: async (params, context) =>
    moveMessage(params.messageId, 'deleteditems', context),

  mark_as_read: async (params, context) =>
    updateMessage(params, context, { isRead: true }),

  mark_as_unread: async (params, context) =>
    updateMessage(params, context, { isRead: false }),

  flag_email: async (params, context) =>
    updateMessage(params, context, { flag: { flagStatus: 'flagged' } }),
};
