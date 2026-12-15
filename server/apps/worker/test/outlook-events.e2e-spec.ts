import { createHash } from 'node:crypto';
import { SUBSCRIPTION_LIFETIME_MS } from '@app/connectors';
import { MAX_ATTEMPTS } from '../src/push/push-notification-queue.js';
import { RENEW_BEFORE_MS } from '../src/outlook/outlook-subscriptions.js';
import {
  createTestWorker,
  type TestWorker,
  type WorkflowFixture,
} from './test-worker.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const NOTIFICATION_URL =
  'https://hooked.example.com/api/v1/webhooks/outlook_mail';

function outlookWorkflow(
  action: string,
  params: Record<string, unknown> = {},
): WorkflowFixture {
  return {
    nodes: [
      {
        id: 'trigger',
        type: 'trigger',
        service: 'outlook_mail',
        action,
        params,
      },
      {
        id: 'read',
        type: 'reaction',
        service: 'outlook_mail',
        reaction: 'mark_as_read',
        params: { messageId: '{{ trigger.messageId }}' },
      },
    ],
    edges: [{ from: 'trigger', to: 'read' }],
  };
}

/** An email as Graph gives it, received a minute ago. */
function email(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    conversationId: `conv-${id}`,
    subject: 'Invoice 118',
    bodyPreview: 'Please pay',
    body: { contentType: 'text', content: 'Please pay' },
    from: { emailAddress: { name: 'Contoso', address: 'billing@contoso.com' } },
    toRecipients: [{ emailAddress: { address: 'ada@example.com' } }],
    receivedDateTime: new Date(Date.now() - 60_000).toISOString(),
    importance: 'normal',
    hasAttachments: false,
    isRead: false,
    isDraft: false,
    flag: { flagStatus: 'notFlagged' },
    internetMessageHeaders: [],
    ...overrides,
  };
}

describe('Outlook events (e2e)', () => {
  let w: TestWorker;
  const fetchMock = vi.fn();
  /** The emails Graph has, by id. */
  let mailbox: Map<string, Record<string, unknown>>;
  /** When set, Graph answers every read of an email with this status. */
  let graphDown: number | undefined;

  beforeAll(async () => {
    vi.stubEnv('OUTLOOK_NOTIFICATION_URL', NOTIFICATION_URL);
    w = await createTestWorker();
  });
  beforeEach(async () => {
    await w.reset();
    mailbox = new Map();
    graphDown = undefined;
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      const message = /\/me\/messages\/([^/?]+)\?/.exec(url);
      if (message && (init.method ?? 'GET') === 'GET') {
        if (graphDown) return Response.json({}, { status: graphDown });
        const found = mailbox.get(decodeURIComponent(message[1]));
        return found
          ? Response.json(found)
          : Response.json(
              { error: { code: 'ErrorItemNotFound' } },
              { status: 404 },
            );
      }
      if (url === `${GRAPH}/subscriptions` && init.method === 'POST') {
        return Response.json(
          {
            id: `sub-${fetchMock.mock.calls.length}`,
            expirationDateTime: new Date(
              Date.now() + SUBSCRIPTION_LIFETIME_MS,
            ).toISOString(),
          },
          { status: 201 },
        );
      }
      if (url.startsWith(`${GRAPH}/subscriptions/`)) {
        if (init.method === 'DELETE')
          return new Response(null, { status: 204 });
        if (url.endsWith('/gone')) return Response.json({}, { status: 404 });
        return Response.json({
          id: url.split('/').pop(),
          expirationDateTime: new Date(
            Date.now() + SUBSCRIPTION_LIFETIME_MS,
          ).toISOString(),
        });
      }
      return Response.json({ error: { code: 'Unexpected' } }, { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await w.close();
  });

  async function connectionOf(workflowId: string): Promise<{
    connectionId: string;
    userId: string;
  }> {
    const { rows } = await w.db.query<{ id: string; user_id: string }>(
      `SELECT c.id, c.user_id FROM connections c
       JOIN workflows wf ON wf.user_id = c.user_id
       WHERE wf.id = $1 AND c.service_id = 'outlook_mail'`,
      [workflowId],
    );
    return { connectionId: rows[0].id, userId: rows[0].user_id };
  }

  /** What the API's webhook queues when Graph notifies. */
  async function notify(
    workflowId: string,
    messageId: string,
    changeType: 'created' | 'updated' = 'created',
  ) {
    const { connectionId, userId } = await connectionOf(workflowId);
    await w.db.query(
      `INSERT INTO push_notifications (service_id, connection_id, user_id, payload)
       VALUES ('outlook_mail', $1, $2, $3)`,
      [connectionId, userId, JSON.stringify({ changeType, messageId })],
    );
  }

  async function connectedWorkflow(
    action: string,
    params: Record<string, unknown> = {},
    { enabled = true }: { enabled?: boolean } = {},
  ) {
    const id = await w.workflow(outlookWorkflow(action, params), { enabled });
    await w.connect(id, 'outlook_mail', `token-${id}`);
    return id;
  }

  async function runsOf(workflowId: string) {
    const { rows } = await w.db.query<{
      trigger_payload: Record<string, unknown>;
    }>('SELECT trigger_payload FROM runs WHERE workflow_id = $1', [workflowId]);
    return rows.map((row) => row.trigger_payload);
  }

  const queue = async () =>
    (
      await w.db.query<{ attempts: number }>(
        'SELECT attempts FROM push_notifications',
      )
    ).rows;

  const emailReads = () =>
    fetchMock.mock.calls.filter(([url]) =>
      (url as string).includes('/me/messages/'),
    );

  describe('reading notifications', () => {
    it("starts the owner's matching workflows once per email, never another user's", async () => {
      const invoices = await connectedWorkflow('new_email', {
        subject: 'invoice',
      });
      const others = await connectedWorkflow('new_email', {
        subject: 'receipt',
      });
      const stranger = await connectedWorkflow('new_email');
      mailbox.set('AAk1', email('AAk1'));

      await notify(invoices, 'AAk1');
      await notify(invoices, 'AAk1');
      await expect(w.outlookNotifications.drain()).resolves.toEqual({
        handled: 1,
        retried: 0,
        dropped: 0,
      });

      expect(emailReads()).toHaveLength(1);
      const [auth] = emailReads().map(
        ([, init]) =>
          ((init as RequestInit).headers as Record<string, string>)
            .Authorization,
      );
      expect(auth).toBe(`Bearer token-${invoices}`);
      const runs = await runsOf(invoices);
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        messageId: 'AAk1',
        subject: 'Invoice 118',
        from: 'billing@contoso.com',
      });
      expect(await runsOf(others)).toEqual([]);
      expect(await runsOf(stranger)).toEqual([]);
      expect(await queue()).toEqual([]);

      await notify(invoices, 'AAk1', 'updated');
      await w.outlookNotifications.drain();
      expect(await runsOf(invoices)).toHaveLength(1);
    });

    it('starts email_flagged once, however often the flagged email changes', async () => {
      const flagged = await connectedWorkflow('email_flagged');
      const received = await w.workflow(outlookWorkflow('new_email'));
      await w.db.query(
        `UPDATE workflows SET user_id = (SELECT user_id FROM workflows WHERE id = $1)
         WHERE id = $2`,
        [flagged, received],
      );
      mailbox.set('AAk2', email('AAk2', { flag: { flagStatus: 'flagged' } }));

      await notify(flagged, 'AAk2', 'updated');
      await w.outlookNotifications.drain();
      await notify(flagged, 'AAk2', 'updated');
      await w.outlookNotifications.drain();

      expect(await runsOf(flagged)).toHaveLength(1);
      expect(await runsOf(received)).toEqual([]);
    });

    it('leaves the queued notifications of other services alone', async () => {
      const workflowId = await connectedWorkflow('new_email');
      const { connectionId, userId } = await connectionOf(workflowId);
      await w.db.query(
        `INSERT INTO push_notifications (service_id, connection_id, user_id, payload)
         VALUES ('another_service', $1, $2, '{}')`,
        [connectionId, userId],
      );
      await expect(w.outlookNotifications.drain()).resolves.toEqual({
        handled: 0,
        retried: 0,
        dropped: 0,
      });
      expect(await queue()).toEqual([{ attempts: 0 }]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('starts nothing for disabled workflows', async () => {
      const disabled = await connectedWorkflow(
        'new_email',
        {},
        { enabled: false },
      );
      mailbox.set('AAk3', email('AAk3'));
      await notify(disabled, 'AAk3');
      await w.outlookNotifications.drain();
      expect(await runsOf(disabled)).toEqual([]);
      expect(await queue()).toEqual([]);
    });

    it('drops the notification of an email deleted since, or of a disconnected owner', async () => {
      const workflowId = await connectedWorkflow('new_email');
      await notify(workflowId, 'deleted-since');
      await w.outlookNotifications.drain();
      expect(await queue()).toEqual([]);

      mailbox.set('AAk4', email('AAk4'));
      await w.db.query(
        `UPDATE connections SET status = 'needs_reauth' WHERE service_id = 'outlook_mail'`,
      );
      await notify(workflowId, 'AAk4');
      await expect(w.outlookNotifications.drain()).resolves.toMatchObject({
        handled: 1,
      });
      expect(await queue()).toEqual([]);
      expect(await runsOf(workflowId)).toEqual([]);
    });

    it('tries again later when Graph fails, then gives up', async () => {
      const workflowId = await connectedWorkflow('new_email');
      mailbox.set('AAk5', email('AAk5'));
      graphDown = 503;
      await notify(workflowId, 'AAk5');

      await expect(w.outlookNotifications.drain()).resolves.toMatchObject({
        retried: 1,
      });
      expect(await queue()).toEqual([{ attempts: 1 }]);
      await w.outlookNotifications.drain();
      expect(emailReads()).toHaveLength(1);

      graphDown = undefined;
      await w.outlookNotifications.drain(new Date(Date.now() + 60 * 60_000));
      expect(await runsOf(workflowId)).toHaveLength(1);

      graphDown = 503;
      await notify(workflowId, 'AAk5');
      let later = Date.now();
      for (let i = 0; i < MAX_ATTEMPTS; i++) {
        later += 60 * 60_000;
        await w.outlookNotifications.drain(new Date(later));
      }
      expect(await queue()).toEqual([]);
    });
  });

  describe('keeping subscriptions', () => {
    const subscriptions = async () =>
      (
        await w.db.query<{
          external_id: string;
          secret_hash: string;
        }>(
          `SELECT external_id, secret_hash FROM push_subscriptions
           WHERE service_id = 'outlook_mail'`,
        )
      ).rows;

    const graphCalls = (method: string) =>
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          (url as string).startsWith(`${GRAPH}/subscriptions`) &&
          (init as RequestInit).method === method,
      );

    it('subscribes the mailboxes of owners with an enabled Outlook workflow, once', async () => {
      await connectedWorkflow('new_email');
      await connectedWorkflow('new_email', {}, { enabled: false });
      const timer = await w.workflow({
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            service: 'timer',
            action: 'every_n_minutes',
            params: { minutes: 5 },
          },
        ],
        edges: [],
      });
      await w.connect(timer, 'outlook_mail', 'token-timer');

      await expect(w.outlookSubscriptions.reconcile()).resolves.toEqual({
        created: 1,
        renewed: 0,
        ended: 0,
      });
      const [created] = graphCalls('POST');
      const body = JSON.parse((created[1] as RequestInit).body as string);
      expect(body).toMatchObject({
        notificationUrl: NOTIFICATION_URL,
        lifecycleNotificationUrl: NOTIFICATION_URL,
        changeType: 'created,updated',
      });
      const [stored] = await subscriptions();
      expect(stored.secret_hash).toBe(
        createHash('sha256').update(body.clientState).digest('hex'),
      );

      await expect(w.outlookSubscriptions.reconcile()).resolves.toEqual({
        created: 0,
        renewed: 0,
        ended: 0,
      });
      expect(graphCalls('POST')).toHaveLength(1);
    });

    it('renews a subscription ending soon, and subscribes again when Graph lost it', async () => {
      await connectedWorkflow('new_email');
      await w.outlookSubscriptions.reconcile();
      const soon = new Date(
        Date.now() + SUBSCRIPTION_LIFETIME_MS - RENEW_BEFORE_MS + 60_000,
      );

      await expect(
        w.outlookSubscriptions.reconcile(soon),
      ).resolves.toMatchObject({
        renewed: 1,
      });
      expect(graphCalls('PATCH')).toHaveLength(1);

      await w.db.query(
        `UPDATE push_subscriptions SET external_id = 'gone', expires_at = now()`,
      );
      await expect(w.outlookSubscriptions.reconcile()).resolves.toMatchObject({
        created: 1,
      });
      expect((await subscriptions())[0].external_id).not.toBe('gone');
    });

    it('ends the subscription when no enabled workflow needs it', async () => {
      const workflowId = await connectedWorkflow('new_email');
      await w.outlookSubscriptions.reconcile();
      await w.db.query('UPDATE workflows SET enabled = false WHERE id = $1', [
        workflowId,
      ]);

      await expect(w.outlookSubscriptions.reconcile()).resolves.toMatchObject({
        ended: 1,
      });
      expect(graphCalls('DELETE')).toHaveLength(1);
      expect(await subscriptions()).toEqual([]);
    });

    it('skips an owner who must reconnect', async () => {
      const workflowId = await connectedWorkflow('new_email');
      await w.db.query(
        `UPDATE connections SET status = 'needs_reauth' WHERE service_id = 'outlook_mail'`,
      );
      await expect(w.outlookSubscriptions.reconcile()).resolves.toEqual({
        created: 0,
        renewed: 0,
        ended: 0,
      });
      expect(await runsOf(workflowId)).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
