import {
  MAX_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
  TIMEZONES,
  WEEKDAYS,
} from '@app/connectors';
import { GMAIL_ICON, TIMER_ICON } from './catalog.icons.js';
import type { Catalog } from './catalog.types.js';
import { DISCORD_SERVICE } from './services/discord.catalog.js';
import { GITHUB_SERVICE } from './services/github.catalog.js';
import { OUTLOOK_MAIL_SERVICE } from './services/outlook-mail.catalog.js';

/**
 * Only what the server can run: every Action and REAction here has its code in
 * `libs/connectors`, and `catalog-connectors.spec.ts` fails when the two disagree.
 */
export const CATALOG: Catalog = {
  version: '1.2.0',
  services: [
    {
      id: 'timer',
      name: 'Timer',
      description: 'Starts a workflow at set times.',
      icon: TIMER_ICON,
      auth: { type: 'none' },
      actions: [
        {
          id: 'schedule',
          name: 'On a schedule',
          description:
            'Starts at a time of day, on the chosen days of the week.',
          detection: 'polling',
          params: {
            type: 'object',
            properties: {
              days: {
                type: 'array',
                title: 'Days',
                items: { type: 'string', enum: [...WEEKDAYS] },
                minItems: 1,
                uniqueItems: true,
              },
              time: {
                type: 'string',
                title: 'Time (HH:MM)',
                pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$',
              },
              timezone: {
                type: 'string',
                title: 'Time zone',
                enum: [...TIMEZONES],
              },
            },
            required: ['days', 'time', 'timezone'],
          },
          outputs: {
            firedAt: {
              type: 'string',
              format: 'date-time',
              description: 'The scheduled time, in UTC',
            },
            date: {
              type: 'string',
              description: 'Date in the time zone, YYYY-MM-DD',
            },
            time: {
              type: 'string',
              description: 'Time in the time zone, HH:MM',
            },
            weekday: {
              type: 'string',
              description: 'Day of the week in the time zone: monday to sunday',
            },
          },
          example: {
            firedAt: '2026-12-07T07:00:00.000Z',
            date: '2026-12-07',
            time: '08:00',
            weekday: 'monday',
          },
        },
        {
          id: 'every_n_minutes',
          name: 'Every few minutes',
          description: 'Starts again and again, at a fixed interval.',
          detection: 'polling',
          params: {
            type: 'object',
            properties: {
              minutes: {
                type: 'integer',
                title: 'Minutes',
                minimum: MIN_INTERVAL_MINUTES,
                maximum: MAX_INTERVAL_MINUTES,
              },
            },
            required: ['minutes'],
          },
          outputs: {
            firedAt: {
              type: 'string',
              format: 'date-time',
              description: 'When it started, in UTC',
            },
          },
          example: { firedAt: '2026-12-07T08:00:00.000Z' },
        },
      ],
      reactions: [],
    },
    DISCORD_SERVICE,
    GITHUB_SERVICE,
    {
      id: 'gmail',
      name: 'Gmail',
      description: 'Sends emails from your Google account.',
      icon: GMAIL_ICON,
      auth: { type: 'oauth2', provider: 'google' },
      actions: [],
      reactions: [
        {
          id: 'send_email',
          name: 'Send an email',
          description: 'Sends a plain text email from the connected account.',
          params: {
            type: 'object',
            properties: {
              to: {
                type: 'string',
                title: 'To',
                description: 'One address, or several separated by commas',
              },
              subject: { type: 'string', title: 'Subject' },
              body: { type: 'string', title: 'Body', 'x-multiline': true },
            },
            required: ['to', 'subject', 'body'],
          },
          outputs: {
            messageId: { type: 'string', description: 'Id of the sent email' },
            threadId: {
              type: 'string',
              description: 'Id of the conversation of the email',
            },
          },
        },
        {
          id: 'reply_to_email',
          name: 'Reply to an email',
          description:
            'Answers an email of the connected account in its conversation, to its sender.',
          params: {
            type: 'object',
            properties: {
              messageId: {
                type: 'string',
                title: 'Id of the email to answer',
              },
              body: { type: 'string', title: 'Body', 'x-multiline': true },
            },
            required: ['messageId', 'body'],
          },
          outputs: {
            messageId: { type: 'string', description: 'Id of the reply' },
            threadId: {
              type: 'string',
              description: 'Id of the conversation of the email',
            },
          },
        },
      ],
    },
    OUTLOOK_MAIL_SERVICE,
  ],
  conditionOperators: [
    { id: 'equals', name: 'is equal to', operands: 2 },
    { id: 'not_equals', name: 'is not equal to', operands: 2 },
    { id: 'contains', name: 'contains', operands: 2 },
    { id: 'not_contains', name: 'does not contain', operands: 2 },
    { id: 'starts_with', name: 'starts with', operands: 2 },
    { id: 'greater_than', name: 'is greater than', operands: 2 },
    { id: 'less_than', name: 'is less than', operands: 2 },
    { id: 'is_empty', name: 'is empty', operands: 1 },
    { id: 'is_not_empty', name: 'is not empty', operands: 1 },
  ],
};
