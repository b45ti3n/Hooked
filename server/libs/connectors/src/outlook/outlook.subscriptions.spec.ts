import { outlookOptions } from './outlook.options.js';
import {
  createSubscription,
  deleteSubscription,
  OUTLOOK_RESOURCE,
  renewSubscription,
  SUBSCRIPTION_LIFETIME_MS,
} from './outlook.subscriptions.js';

const API = 'https://graph.microsoft.com/v1.0';
const NOW = new Date('2026-12-15T10:00:00Z');
const LATER = new Date(NOW.getTime() + SUBSCRIPTION_LIFETIME_MS);

describe('Outlook subscriptions and options', () => {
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

  const sent = (index = 0) => {
    const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
    return {
      url,
      method: init.method,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    };
  };

  it('subscribes to the Inbox, both kinds of notification to the same URL', async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        { id: 'sub-1', expirationDateTime: LATER.toISOString() },
        { status: 201 },
      ),
    );
    await expect(
      createSubscription(
        {
          notificationUrl:
            'https://hooked.example.com/api/v1/webhooks/outlook_mail',
          clientState: 'secret',
          now: NOW,
        },
        context,
      ),
    ).resolves.toEqual({ id: 'sub-1', expiresAt: LATER });
    expect(sent()).toEqual({
      url: `${API}/subscriptions`,
      method: 'POST',
      body: {
        changeType: 'created,updated',
        notificationUrl:
          'https://hooked.example.com/api/v1/webhooks/outlook_mail',
        lifecycleNotificationUrl:
          'https://hooked.example.com/api/v1/webhooks/outlook_mail',
        resource: OUTLOOK_RESOURCE,
        expirationDateTime: LATER.toISOString(),
        clientState: 'secret',
      },
    });
  });

  it('renews, or tells when Graph no longer has the subscription', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ id: 'sub-1', expirationDateTime: LATER.toISOString() }),
    );
    await expect(renewSubscription('sub-1', context, NOW)).resolves.toEqual({
      id: 'sub-1',
      expiresAt: LATER,
    });
    expect(sent()).toEqual({
      url: `${API}/subscriptions/sub-1`,
      method: 'PATCH',
      body: { expirationDateTime: LATER.toISOString() },
    });

    fetchMock.mockResolvedValueOnce(
      Response.json({ error: { code: 'ResourceNotFound' } }, { status: 404 }),
    );
    await expect(renewSubscription('sub-1', context, NOW)).resolves.toBe(
      undefined,
    );
  });

  it('ends a subscription, one already gone included', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({}, { status: 404 }));
    await deleteSubscription('sub-1', context);
    await deleteSubscription('sub-1', context);
    expect(sent()).toMatchObject({
      url: `${API}/subscriptions/sub-1`,
      method: 'DELETE',
    });
  });

  it('lists the folders by name, page after page', async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          value: [
            { id: 'f-inbox', displayName: 'Inbox' },
            { id: 'f-archive', displayName: 'Archive' },
          ],
          '@odata.nextLink': 'next',
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ value: [{ id: 'f-bills', displayName: 'Bills' }] }),
      );
    await expect(outlookOptions.folders({}, context)).resolves.toEqual([
      { value: 'f-archive', label: 'Archive' },
      { value: 'f-bills', label: 'Bills' },
      { value: 'f-inbox', label: 'Inbox' },
    ]);
    expect(sent(1).url).toContain('$skip=100');
  });
});
