import type { Connector } from '../connector.types.js';
import { outlookListeners } from './outlook.actions.js';
import { outlookOptions } from './outlook.options.js';
import { outlookReactions } from './outlook.reactions.js';

/**
 * Outlook Mail, through Microsoft Graph, with the owner's Microsoft account (work, school or
 * personal). The Actions are pushed: Graph sends a change notification to the API
 * (`POST /api/v1/webhooks/outlook_mail`) when an email of the owner's Inbox is created or
 * updated, and the worker reads that email and dispatches it. Nothing is polled. The events
 * belong to the owner (`push.kind = 'owner'`). The REActions act as the owner.
 */

/**
 * Reading the Inbox and changing emails (read state, flag, folder, drafts), and sending.
 * Short and in lower case: how `MicrosoftOAuthClient` writes the granted scopes.
 */
export const OUTLOOK_MAIL_SCOPES = ['mail.readwrite', 'mail.send'];

export const outlookMailConnector: Connector = {
  serviceId: 'outlook_mail',
  auth: { provider: 'microsoft', scopes: OUTLOOK_MAIL_SCOPES },
  listeners: outlookListeners,
  push: { kind: 'owner' },
  options: outlookOptions,
  reactions: outlookReactions,
};
