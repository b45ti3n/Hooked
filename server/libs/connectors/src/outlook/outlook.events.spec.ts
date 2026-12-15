import {
  fetchMessage,
  type GraphMessage,
  HOOKED_HEADER,
  MAX_BODY_LENGTH,
  OUTLOOK_EVENTS,
  toOutlookPushEvents,
} from './outlook.events.js';

const NOW = new Date('2026-12-15T10:00:00Z');

function message(overrides: Partial<GraphMessage> = {}): GraphMessage {
  return {
    id: 'AAkALgAAAA=',
    conversationId: 'conv-1',
    subject: 'Invoice 118',
    bodyPreview: 'Please find attached',
    body: { contentType: 'text', content: 'Please find attached the invoice' },
    from: { emailAddress: { name: 'Contoso', address: 'billing@contoso.com' } },
    toRecipients: [
      { emailAddress: { address: 'ada@example.com' } },
      { emailAddress: { address: 'bob@example.com' } },
    ],
    ccRecipients: [],
    receivedDateTime: '2026-12-15T09:59:00Z',
    importance: 'high',
    hasAttachments: true,
    isRead: false,
    isDraft: false,
    webLink: 'https://outlook.office365.com/owa/?ItemID=1',
    categories: ['Bills', 'Work'],
    flag: { flagStatus: 'notFlagged' },
    internetMessageHeaders: [{ name: 'Received', value: 'from mx' }],
    ...overrides,
  };
}

describe('toOutlookPushEvents', () => {
  it('turns a new email into a received event keyed by its id, with flat outputs', () => {
    const [event, ...rest] = toOutlookPushEvents(
      new Set(['created']),
      message(),
      NOW,
    );
    expect(rest).toEqual([]);
    expect(event).toEqual({
      type: OUTLOOK_EVENTS.received,
      key: 'received:AAkALgAAAA=',
      scope: '',
      data: {
        messageId: 'AAkALgAAAA=',
        conversationId: 'conv-1',
        subject: 'Invoice 118',
        from: 'billing@contoso.com',
        fromName: 'Contoso',
        to: 'ada@example.com, bob@example.com',
        cc: '',
        preview: 'Please find attached',
        body: 'Please find attached the invoice',
        receivedAt: '2026-12-15T09:59:00Z',
        importance: 'high',
        hasAttachments: true,
        isRead: false,
        categories: 'Bills, Work',
        webLink: 'https://outlook.office365.com/owa/?ItemID=1',
      },
    });
  });

  it('gives a flagged event for a flagged email, created or updated, with its due date', () => {
    const flagged = message({
      flag: {
        flagStatus: 'flagged',
        dueDateTime: {
          dateTime: '2026-12-18T00:00:00.0000000',
          timeZone: 'UTC',
        },
      },
    });
    const updated = toOutlookPushEvents(new Set(['updated']), flagged, NOW);
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({
      type: OUTLOOK_EVENTS.flagged,
      key: 'flagged:AAkALgAAAA=',
      data: { subject: 'Invoice 118', flagDueAt: '2026-12-18T00:00:00.000Z' },
    });

    const both = toOutlookPushEvents(new Set(['created']), flagged, NOW);
    expect(both.map((e) => e.type)).toEqual([
      OUTLOOK_EVENTS.received,
      OUTLOOK_EVENTS.flagged,
    ]);
  });

  it('gives nothing for an update of an unflagged email', () => {
    expect(toOutlookPushEvents(new Set(['updated']), message(), NOW)).toEqual(
      [],
    );
  });

  it('ignores drafts, emails Hooked sent, and emails older than 7 days', () => {
    const created = new Set(['created'] as const);
    expect(
      toOutlookPushEvents(created, message({ isDraft: true }), NOW),
    ).toEqual([]);
    expect(
      toOutlookPushEvents(
        created,
        message({
          internetMessageHeaders: [
            { name: HOOKED_HEADER.toLowerCase(), value: 'sent' },
          ],
        }),
        NOW,
      ),
    ).toEqual([]);
    expect(
      toOutlookPushEvents(
        created,
        message({ receivedDateTime: '2026-12-01T09:59:00Z' }),
        NOW,
      ),
    ).toEqual([]);
  });

  it('cuts a long body', () => {
    const [event] = toOutlookPushEvents(
      new Set(['created']),
      message({ body: { content: 'x'.repeat(MAX_BODY_LENGTH + 10) } }),
      NOW,
    );
    expect((event.data.body as string).length).toBe(MAX_BODY_LENGTH);
  });
});

describe('fetchMessage', () => {
  const fetchMock = vi.fn();
  const context = {
    accessToken: async () => 'token',
    signal: new AbortController().signal,
  };

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the email with immutable ids and a text body', async () => {
    fetchMock.mockResolvedValue(Response.json(message()));
    await expect(fetchMessage('AAkALgAAAA=', context)).resolves.toMatchObject({
      id: 'AAkALgAAAA=',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(
      /^https:\/\/graph\.microsoft\.com\/v1\.0\/me\/messages\/AAkALgAAAA%3D\?\$select=/,
    );
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer token',
      Prefer: 'IdType="ImmutableId", outlook.body-content-type="text"',
    });
  });

  it('answers undefined for an email deleted since the notification', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: { code: 'ErrorItemNotFound' } }, { status: 404 }),
    );
    await expect(fetchMessage('gone', context)).resolves.toBeUndefined();
  });

  it('refuses an id that would change the path', async () => {
    await expect(fetchMessage('../../me', context)).rejects.toThrow(
      'messageId must be an Outlook id',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
