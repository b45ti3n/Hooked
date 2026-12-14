import type { ReactionContext } from '../connector.types.js';
import { gmailConnector } from './gmail.connector.js';

const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

/** The email sent in the n-th fetch, decoded: its headers by name, and its body. */
function sentEmail(fetchMock: ReturnType<typeof vi.fn>, call = 0) {
  const [url, init] = fetchMock.mock.calls[call] as [string, RequestInit];
  expect(url).toBe(SEND_URL);
  const sent = JSON.parse(init.body as string) as {
    raw: string;
    threadId?: string;
  };
  const message = Buffer.from(sent.raw, 'base64url').toString();
  const [head, body] = message.split('\r\n\r\n');
  const headers = new Map(
    head
      .replace(/\r\n /g, ' ')
      .split('\r\n')
      .map((line) => {
        const colon = line.indexOf(': ');
        return [line.slice(0, colon), line.slice(colon + 2)] as const;
      }),
  );
  return {
    headers,
    body: Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString(),
    threadId: sent.threadId,
    init,
  };
}

/** RFC 2047 encoded words back to text. */
function decodeWords(value: string): string {
  return value
    .split(' ')
    .map((word) => {
      const match = /^=\?UTF-8\?B\?(.*)\?=$/.exec(word);
      return match ? Buffer.from(match[1], 'base64').toString() : word;
    })
    .join('');
}

describe('gmailConnector', () => {
  const fetchMock = vi.fn();
  let context: ReactionContext & { accessToken: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    context = {
      accessToken: vi.fn(async () => 'the-token'),
      signal: new AbortController().signal,
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks Google for reading and sending', () => {
    expect(gmailConnector.auth).toEqual({
      provider: 'google',
      scopes: [
        'https://www.googleapis.com/auth/gmail.readonly',
        'https://www.googleapis.com/auth/gmail.send',
      ],
    });
  });

  describe('send_email', () => {
    const sendEmail = (params: Record<string, unknown>) =>
      gmailConnector.reactions.send_email(params, context);

    it('sends a plain text email with the access token and returns its ids', async () => {
      fetchMock.mockResolvedValue(json(200, { id: 'm1', threadId: 't1' }));

      const outputs = await sendEmail({
        to: 'ada@example.com',
        subject: 'Hello',
        body: 'First line\nSecond line',
      });

      expect(outputs).toEqual({ messageId: 'm1', threadId: 't1' });
      const sent = sentEmail(fetchMock);
      expect(sent.init.method).toBe('POST');
      expect(sent.init.headers).toMatchObject({
        Authorization: 'Bearer the-token',
      });
      expect(sent.init.signal).toBe(context.signal);
      expect(sent.headers.get('To')).toBe('ada@example.com');
      expect(sent.headers.get('Subject')).toBe('Hello');
      expect(sent.headers.get('Content-Type')).toBe(
        'text/plain; charset=UTF-8',
      );
      expect(sent.body).toBe('First line\nSecond line');
      expect(sent.threadId).toBeUndefined();
    });

    it('encodes a subject and a body that are not ASCII', async () => {
      fetchMock.mockResolvedValue(json(200, { id: 'm1', threadId: 't1' }));
      const subject = 'Réunion à 10h — café ☕ '.repeat(4);

      await sendEmail({ to: 'ada@example.com', subject, body: 'Ça va ? 🎉' });

      const sent = sentEmail(fetchMock);
      expect(sent.headers.get('Subject')).toMatch(/^=\?UTF-8\?B\?/);
      expect(decodeWords(sent.headers.get('Subject')!)).toBe(subject);
      expect(sent.body).toBe('Ça va ? 🎉');
    });

    it.each(['to', 'subject'])(
      'refuses a line break in %s, which would add headers',
      async (field) => {
        const params = { to: 'ada@example.com', subject: 'Hi', body: 'x' };
        await expect(
          sendEmail({ ...params, [field]: 'x\r\nBcc: eve@example.com' }),
        ).rejects.toThrow(`${field} must be a single line`);
        expect(context.accessToken).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it('refuses an empty recipient', async () => {
      await expect(
        sendEmail({ to: ' ', subject: 'Hi', body: 'x' }),
      ).rejects.toThrow('to must not be empty');
    });

    it('fails with the error of the access token', async () => {
      context.accessToken.mockRejectedValue(
        new Error('The service gmail is not connected, or needs a new consent'),
      );

      await expect(
        sendEmail({ to: 'ada@example.com', subject: 'Hi', body: 'x' }),
      ).rejects.toThrow('The service gmail is not connected');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('fails clearly when Gmail refuses the token or fails', async () => {
      const params = { to: 'ada@example.com', subject: 'Hi', body: 'x' };
      fetchMock.mockResolvedValueOnce(json(401, {}));
      await expect(sendEmail(params)).rejects.toThrow(
        'Gmail refused the access token',
      );
      fetchMock.mockResolvedValueOnce(json(500, {}));
      await expect(sendEmail(params)).rejects.toThrow('Gmail answered 500');
    });
  });

  describe('reply_to_email', () => {
    const replyToEmail = (params: Record<string, unknown>) =>
      gmailConnector.reactions.reply_to_email(params, context);

    function original(headers: Record<string, string>) {
      return json(200, {
        id: 'orig',
        threadId: 'thread-1',
        payload: {
          headers: Object.entries(headers).map(([name, value]) => ({
            name,
            value,
          })),
        },
      });
    }

    it('reads the email, then replies in its thread', async () => {
      fetchMock
        .mockResolvedValueOnce(
          original({
            From: 'Ada <ada@example.com>',
            Subject: 'Invoice 42',
            'Message-ID': '<abc@mail.example.com>',
            References: '<first@mail.example.com>',
          }),
        )
        .mockResolvedValueOnce(json(200, { id: 'm2', threadId: 'thread-1' }));

      const outputs = await replyToEmail({ messageId: 'orig', body: 'Thanks' });

      expect(outputs).toEqual({ messageId: 'm2', threadId: 'thread-1' });
      const [readUrl, readInit] = fetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      const read = new URL(readUrl);
      expect(read.pathname).toBe('/gmail/v1/users/me/messages/orig');
      expect(read.searchParams.get('format')).toBe('metadata');
      expect(read.searchParams.getAll('metadataHeaders')).toContain(
        'Message-ID',
      );
      expect(readInit.headers).toMatchObject({
        Authorization: 'Bearer the-token',
      });

      const sent = sentEmail(fetchMock, 1);
      expect(sent.threadId).toBe('thread-1');
      expect(sent.headers.get('To')).toBe('Ada <ada@example.com>');
      expect(sent.headers.get('Subject')).toBe('Re: Invoice 42');
      expect(sent.headers.get('In-Reply-To')).toBe('<abc@mail.example.com>');
      expect(sent.headers.get('References')).toBe(
        '<first@mail.example.com> <abc@mail.example.com>',
      );
      expect(sent.body).toBe('Thanks');
    });

    it('answers the Reply-To, and keeps a subject that starts with Re:', async () => {
      fetchMock
        .mockResolvedValueOnce(
          original({
            From: 'ada@example.com',
            'Reply-To': 'team@example.com',
            Subject: 'RE: Invoice 42',
          }),
        )
        .mockResolvedValueOnce(json(200, { id: 'm2', threadId: 'thread-1' }));

      await replyToEmail({ messageId: 'orig', body: 'Thanks' });

      const sent = sentEmail(fetchMock, 1);
      expect(sent.headers.get('To')).toBe('team@example.com');
      expect(sent.headers.get('Subject')).toBe('RE: Invoice 42');
      expect(sent.headers.has('In-Reply-To')).toBe(false);
    });

    it('refuses a message id that could change the path', async () => {
      await expect(
        replyToEmail({ messageId: '../drafts', body: 'x' }),
      ).rejects.toThrow('messageId must be a Gmail message id');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('fails clearly when the email does not exist', async () => {
      fetchMock.mockResolvedValueOnce(json(404, {}));

      await expect(
        replyToEmail({ messageId: 'gone', body: 'x' }),
      ).rejects.toThrow('Gmail has no email with id gone');
    });

    it('refuses a header of the original that has a line break', async () => {
      fetchMock.mockResolvedValueOnce(
        original({ From: 'ada@example.com\r\nBcc: eve@example.com' }),
      );

      await expect(
        replyToEmail({ messageId: 'orig', body: 'x' }),
      ).rejects.toThrow('From must be a single line');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
