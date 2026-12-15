import { HOOKED_HEADER } from './outlook.events.js';
import { outlookReactions as r } from './outlook.reactions.js';

const API = 'https://graph.microsoft.com/v1.0';

describe('outlookReactions', () => {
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

  /** Graph's answers, in order: JSON for an object, an empty 202 for `null`. */
  function answers(...bodies: (object | null)[]) {
    for (const body of bodies) {
      fetchMock.mockResolvedValueOnce(
        body === null
          ? new Response(null, { status: 202 })
          : Response.json(body, { status: 201 }),
      );
    }
  }

  function call(index: number) {
    const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
    return {
      url,
      method: init.method,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    };
  }

  describe('send_email', () => {
    it('creates a marked draft then sends it, giving its id', async () => {
      answers({ id: 'draft-1', conversationId: 'conv-1' }, null);

      await expect(
        r.send_email(
          {
            to: 'ada@example.com, Bob Smith <bob@example.com>',
            cc: '',
            subject: 'Report',
            body: 'Hello',
            importance: 'high',
          },
          context,
        ),
      ).resolves.toEqual({ messageId: 'draft-1', conversationId: 'conv-1' });

      expect(call(0)).toEqual({
        url: `${API}/me/messages`,
        method: 'POST',
        body: {
          subject: 'Report',
          body: { contentType: 'Text', content: 'Hello' },
          toRecipients: [
            { emailAddress: { address: 'ada@example.com' } },
            { emailAddress: { address: 'bob@example.com', name: 'Bob Smith' } },
          ],
          ccRecipients: [],
          bccRecipients: [],
          importance: 'high',
          internetMessageHeaders: [{ name: HOOKED_HEADER, value: 'sent' }],
        },
      });
      expect(call(1)).toMatchObject({
        url: `${API}/me/messages/draft-1/send`,
        method: 'POST',
      });
    });

    it('refuses a missing or malformed address before calling Outlook', async () => {
      await expect(
        r.send_email({ to: '', subject: 's', body: 'b' }, context),
      ).rejects.toThrow('to must have at least one address');
      await expect(
        r.send_email(
          { to: 'not an address', subject: 's', body: 'b' },
          context,
        ),
      ).rejects.toThrow('to has an address that is not one');
      await expect(
        r.send_email(
          { to: 'a@b.c', subject: 's', body: 'b', importance: 'urgent' },
          context,
        ),
      ).rejects.toThrow('importance must be low, normal or high');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("shows Outlook's message when it refuses", async () => {
      fetchMock.mockResolvedValueOnce(
        Response.json(
          { error: { code: 'ErrorQuotaExceeded', message: 'Mailbox is full' } },
          { status: 507 },
        ),
      );
      await expect(
        r.send_email({ to: 'a@b.c', subject: 's', body: 'b' }, context),
      ).rejects.toThrow('Outlook answered 507: Mailbox is full');
    });
  });

  it('replies, to everyone when asked, in the conversation', async () => {
    answers({ id: 'reply-1', conversationId: 'conv-1' }, null);
    await expect(
      r.reply_to_email(
        { messageId: 'AAk=', body: 'Thanks', replyAll: 'true' },
        context,
      ),
    ).resolves.toEqual({ messageId: 'reply-1', conversationId: 'conv-1' });
    expect(call(0)).toEqual({
      url: `${API}/me/messages/AAk%3D/createReplyAll`,
      method: 'POST',
      body: { comment: 'Thanks' },
    });
    expect(call(1).url).toBe(`${API}/me/messages/reply-1/send`);
  });

  it('forwards with a comment', async () => {
    answers({ id: 'fwd-1' }, null);
    await r.forward_email(
      { messageId: 'AAk', to: 'bob@example.com', comment: 'FYI' },
      context,
    );
    expect(call(0)).toEqual({
      url: `${API}/me/messages/AAk/createForward`,
      method: 'POST',
      body: {
        toRecipients: [{ emailAddress: { address: 'bob@example.com' } }],
        comment: 'FYI',
      },
    });
  });

  it('creates a draft without recipients', async () => {
    answers({ id: 'draft-2', webLink: 'https://outlook/draft-2' });
    await expect(
      r.create_draft({ subject: 'Later', body: 'Text' }, context),
    ).resolves.toEqual({
      messageId: 'draft-2',
      webLink: 'https://outlook/draft-2',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('moves to a folder, and deletes by moving to Deleted Items', async () => {
    answers({ id: 'AAk' }, { id: 'AAk' });
    await r.move_email({ messageId: 'AAk', folder: 'archive' }, context);
    await r.delete_email({ messageId: 'AAk' }, context);
    expect(call(0)).toEqual({
      url: `${API}/me/messages/AAk/move`,
      method: 'POST',
      body: { destinationId: 'archive' },
    });
    expect(call(1).body).toEqual({ destinationId: 'deleteditems' });
  });

  it('marks as read or unread, and flags', async () => {
    answers({ id: 'AAk' }, { id: 'AAk' }, { id: 'AAk' });
    await r.mark_as_read({ messageId: 'AAk' }, context);
    await r.mark_as_unread({ messageId: 'AAk' }, context);
    await r.flag_email({ messageId: 'AAk' }, context);
    expect([0, 1, 2].map((i) => [call(i).method, call(i).body])).toEqual([
      ['PATCH', { isRead: true }],
      ['PATCH', { isRead: false }],
      ['PATCH', { flag: { flagStatus: 'flagged' } }],
    ]);
  });

  it('refuses ids that would change the path', async () => {
    await expect(
      r.mark_as_read({ messageId: '../me' }, context),
    ).rejects.toThrow('messageId must be an Outlook id');
    await expect(
      r.move_email({ messageId: 'AAk', folder: 'a/b' }, context),
    ).rejects.toThrow('folder must be an Outlook id');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks to reconnect when Outlook refuses the scope', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: { code: 'ErrorAccessDenied' } }, { status: 403 }),
    );
    await expect(r.flag_email({ messageId: 'AAk' }, context)).rejects.toThrow(
      'reconnect Outlook Mail',
    );
  });
});
