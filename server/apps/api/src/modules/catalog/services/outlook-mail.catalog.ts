import { OUTLOOK_MAIL_ICON } from '../catalog.icons.js';
import type {
  ActionDefinition,
  ReactionDefinition,
  ServiceDefinition,
} from '../catalog.types.js';

/**
 * Outlook Mail, through Microsoft Graph (`libs/connectors/src/outlook`). The Actions are
 * pushed by Graph's change notifications on the owner's Inbox: there is no mailbox to choose,
 * so they have no required param. The REAction params are plain strings, without a pattern,
 * so a template (`{{ trigger.messageId }}`) fits; the connector refuses any value Outlook
 * wouldn't take.
 */

const out = (type: string, description: string, format?: string) => ({
  type,
  description,
  ...(format ? { format } : {}),
});
const text = (title: string, description?: string) => ({
  type: 'string',
  title,
  ...(description ? { description } : {}),
});
const multiline = (title: string, description?: string) => ({
  ...text(title, description),
  'x-multiline': true,
});
const choice = (title: string, values: string[]) => ({
  type: 'string',
  title,
  enum: ['any', ...values],
  default: 'any',
});

/** A filter of a trigger: text found anywhere in the field, case ignored, or empty for any. */
const contains = (title: string, what: string) =>
  text(title, `Only emails whose ${what} contains this. Leave empty for any`);

/** What both Actions give: the email. */
const email = {
  messageId: out('string', 'Id of the email, for the REActions'),
  conversationId: out('string', 'Id of its conversation'),
  subject: out('string', 'Its subject'),
  from: out('string', "Sender's address"),
  fromName: out('string', "Sender's name"),
  to: out('string', 'Recipients, separated by commas'),
  cc: out('string', 'Recipients in copy, separated by commas'),
  preview: out('string', 'The beginning of the body'),
  body: out('string', 'The body as plain text, at most 20,000 characters'),
  receivedAt: out('string', 'When it arrived', 'date-time'),
  importance: out('string', 'low, normal or high'),
  hasAttachments: out('boolean', 'Whether it has attachments'),
  isRead: out('boolean', 'Whether it is read'),
  categories: out('string', 'Its categories, separated by commas'),
  webLink: out('string', 'Link to open it in Outlook on the web', 'uri'),
};
const emailExample = {
  messageId:
    'AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0AGU6yG2ZQ8kq0kKOgtamuXwAAAAAZBgAA',
  conversationId: 'AAQkAGU5ZTFkYzc3LWZhYjItNDg3Ny04MmE3LTYxNGYyMTA5ZDI3NQAQAN',
  subject: 'Invoice 2026-118',
  from: 'billing@contoso.com',
  fromName: 'Contoso Billing',
  to: 'ada@example.com',
  cc: '',
  preview: 'Please find attached the invoice for December.',
  body: 'Please find attached the invoice for December.\r\n\r\nContoso',
  receivedAt: '2026-12-15T09:30:00Z',
  importance: 'normal',
  hasAttachments: true,
  isRead: false,
  categories: '',
  webLink:
    'https://outlook.office365.com/owa/?ItemID=AAkALgAAAAAAHYQDEapmEc2byACqAC',
};

const actions: ActionDefinition[] = [
  {
    id: 'new_email',
    name: 'New email',
    description:
      'Starts when an email arrives in your Inbox, optionally only some emails.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: {
        from: contains('From', 'sender (address or name)'),
        subject: contains('Subject', 'subject'),
        keyword: contains('Keyword', 'subject or body'),
        hasAttachment: choice('With attachments', ['yes', 'no']),
        importance: choice('Importance', ['low', 'normal', 'high']),
      },
      required: [],
    },
    outputs: email,
    example: emailExample,
  },
  {
    id: 'email_flagged',
    name: 'Email flagged',
    description:
      'Starts when you flag an email of your Inbox for follow-up, once per email.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: {
        from: contains('From', 'sender (address or name)'),
        subject: contains('Subject', 'subject'),
      },
      required: [],
    },
    outputs: {
      ...email,
      flagDueAt: out(
        'string',
        'When the follow-up is due, empty when it has no date',
      ),
    },
    example: { ...emailExample, flagDueAt: '2026-12-18T00:00:00.000Z' },
  },
];

const messageId = text(
  'Email',
  'Id of the email, such as {{ trigger.messageId }}',
);
const addresses = (title: string) =>
  text(title, 'One address, or several separated by commas');
const importance = {
  type: 'string',
  title: 'Importance',
  enum: ['low', 'normal', 'high'],
  default: 'normal',
};
const sent = {
  messageId: out('string', 'Id of the sent email'),
  conversationId: out('string', 'Id of its conversation'),
};
const changed = { messageId: out('string', 'Id of the email') };

function reaction(
  id: string,
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
  outputs: Record<string, unknown>,
): ReactionDefinition {
  return {
    id,
    name,
    description,
    params: { type: 'object', properties, required },
    outputs,
  };
}

const reactions: ReactionDefinition[] = [
  reaction(
    'send_email',
    'Send an email',
    'Sends a plain text email from your mailbox.',
    {
      to: addresses('To'),
      cc: addresses('Cc'),
      bcc: addresses('Bcc'),
      subject: text('Subject'),
      body: multiline('Body'),
      importance,
    },
    ['to', 'subject', 'body'],
    sent,
  ),
  reaction(
    'reply_to_email',
    'Reply to an email',
    'Answers an email of your mailbox in its conversation, to its sender or to everyone.',
    {
      messageId,
      body: multiline('Body'),
      replyAll: {
        type: 'boolean',
        title: 'Reply to everyone',
        default: false,
      },
    },
    ['messageId', 'body'],
    sent,
  ),
  reaction(
    'forward_email',
    'Forward an email',
    'Forwards an email of your mailbox, with its attachments.',
    {
      messageId,
      to: addresses('To'),
      comment: multiline('Message', 'Written above the forwarded email'),
    },
    ['messageId', 'to'],
    sent,
  ),
  reaction(
    'create_draft',
    'Create a draft',
    'Saves an email in your Drafts, to finish and send yourself.',
    {
      to: addresses('To'),
      cc: addresses('Cc'),
      bcc: addresses('Bcc'),
      subject: text('Subject'),
      body: multiline('Body'),
      importance,
    },
    ['subject', 'body'],
    {
      messageId: out('string', 'Id of the draft'),
      webLink: out('string', 'Link to open it in Outlook on the web', 'uri'),
    },
  ),
  reaction(
    'move_email',
    'Move an email',
    'Moves an email of your mailbox to a folder.',
    {
      messageId,
      folder: {
        ...text(
          'Folder',
          'A folder of your mailbox, or a well-known name such as archive',
        ),
        'x-options': 'folders',
      },
    },
    ['messageId', 'folder'],
    changed,
  ),
  reaction(
    'delete_email',
    'Delete an email',
    'Moves an email to Deleted Items, where it can still be restored.',
    { messageId },
    ['messageId'],
    changed,
  ),
  reaction(
    'mark_as_read',
    'Mark as read',
    'Marks an email of your mailbox as read.',
    { messageId },
    ['messageId'],
    changed,
  ),
  reaction(
    'mark_as_unread',
    'Mark as unread',
    'Marks an email of your mailbox as unread.',
    { messageId },
    ['messageId'],
    changed,
  ),
  reaction(
    'flag_email',
    'Flag an email',
    'Flags an email of your mailbox for follow-up.',
    { messageId },
    ['messageId'],
    changed,
  ),
];

export const OUTLOOK_MAIL_SERVICE: ServiceDefinition = {
  id: 'outlook_mail',
  name: 'Outlook Mail',
  description:
    'Reacts to the emails of your Microsoft account, and sends and sorts them in your name.',
  icon: OUTLOOK_MAIL_ICON,
  auth: { type: 'oauth2', provider: 'microsoft' },
  actions,
  reactions,
};
