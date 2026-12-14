import { vi } from 'vitest';
import type { ServicesApi } from '../services/api';
import type { Catalog, ServiceState } from '../services/types';

export type FakeServicesApi = {
  [K in keyof ServicesApi]: ReturnType<typeof vi.fn<ServicesApi[K]>>;
};

const none = { type: 'object' as const, properties: {}, required: [] };

/** A service logo as the server sends it: a standalone SVG and its tile colour. */
export function testIcon(color: string) {
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="${color}"><circle cx="12" cy="12" r="10"/></svg>`,
    color,
  };
}

export const testCatalog: Catalog = {
  version: '1.0.0',
  services: [
    {
      id: 'gmail',
      name: 'Gmail',
      description: "Google's email service.",
      icon: testIcon('#f472b6'),
      auth: { type: 'oauth2', provider: 'google' },
      actions: [
        {
          id: 'new_email',
          name: 'New email',
          description: 'An email arrives.',
          detection: 'polling',
          params: none,
          outputs: {
            subject: { type: 'string', description: 'Subject of the email' },
            from: { type: 'string', description: 'Sender' },
          },
        },
      ],
      reactions: [
        {
          id: 'send_email',
          name: 'Send an email',
          description: 'Sends one.',
          params: {
            type: 'object',
            properties: {
              to: { type: 'string', title: 'To' },
              subject: { type: 'string', title: 'Subject' },
              body: { type: 'string', title: 'Body', 'x-multiline': true },
            },
            required: ['to', 'subject', 'body'],
          },
          outputs: {
            messageId: { type: 'string', description: 'Id of the sent email' },
          },
        },
      ],
    },
    {
      id: 'timer',
      name: 'Timer',
      description: 'Time-based triggers.',
      icon: testIcon('#fb923c'),
      auth: { type: 'none' },
      actions: [
        {
          id: 'every_day',
          name: 'Every day',
          description: 'Daily.',
          detection: 'polling',
          params: {
            type: 'object',
            properties: {
              time: { type: 'string', title: 'Time (HH:MM)' },
              days: {
                type: 'array',
                title: 'Days',
                items: { type: 'string', enum: ['monday', 'tuesday'] },
              },
            },
            required: ['time'],
          },
          outputs: {
            firedAt: { type: 'string', description: 'When it fired' },
          },
        },
      ],
      reactions: [],
    },
  ],
  conditionOperators: [
    { id: 'contains', name: 'contains', operands: 2 },
    { id: 'is_empty', name: 'is empty', operands: 1 },
  ],
};

export const notSubscribed: ServiceState[] = [
  { id: 'gmail', subscribed: false, connection: null },
  { id: 'timer', subscribed: false, connection: null },
];

/**
 * A ServicesApi for tests: the catalogue above, nothing connected, every call
 * succeeds unless overridden, and every method is a spy.
 *
 * @param overrides Methods to replace.
 */
export function createFakeServicesApi(
  overrides: Partial<FakeServicesApi> = {},
): FakeServicesApi {
  return {
    catalog: vi.fn<ServicesApi['catalog']>(() => Promise.resolve(testCatalog)),
    states: vi.fn<ServicesApi['states']>(() => Promise.resolve(notSubscribed)),
    authorizeConnection: vi.fn<ServicesApi['authorizeConnection']>(() =>
      Promise.resolve('https://accounts.example/connect'),
    ),
    disconnect: vi.fn<ServicesApi['disconnect']>(() => Promise.resolve()),
    options: vi.fn<ServicesApi['options']>(() => Promise.resolve([])),
    ...overrides,
  };
}
