import { createHash, randomUUID } from 'node:crypto';
import { encrypt, TOKEN_KEY_ID } from '@app/oauth';
import request from 'supertest';
import { expectToMatchContract } from './contract.js';
import { createTestApp, type TestApp } from './test-app.js';

const PATH = '/api/v1/webhooks/outlook_mail';
const CLIENT_STATE = 'the-client-state-secret';

describe('Outlook webhooks (e2e)', () => {
  let t: TestApp;
  const fetchMock = vi.fn();
  const key = () => Buffer.from(process.env.TOKEN_ENCRYPTION_KEY!, 'base64');

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await t.close();
  });

  /** A user connected to Outlook Mail, with a stored Graph subscription. */
  async function subscribed(subscriptionId = 'sub-1') {
    const { rows: users } = await t.db.query<{ id: string }>(
      'INSERT INTO users (email) VALUES ($1) RETURNING id',
      [`${randomUUID()}@example.com`],
    );
    const userId = users[0].id;
    const connectionId = randomUUID();
    await t.db.query(
      `INSERT INTO connections
         (id, user_id, service_id, account_label, access_token_enc, key_id,
          access_expires_at, status)
       VALUES ($1, $2, 'outlook_mail', 'ada@contoso.com', $3, $4,
               now() + interval '1 hour', 'active')`,
      [connectionId, userId, encrypt('graph-token', key()), TOKEN_KEY_ID],
    );
    await t.db.query(
      `INSERT INTO push_subscriptions
         (service_id, connection_id, user_id, resource, external_id, secret_hash, expires_at)
       VALUES ('outlook_mail', $1, $2, $3, $4, $5, now() + interval '3 days')`,
      [
        connectionId,
        userId,
        `resource-of-${subscriptionId}`,
        subscriptionId,
        createHash('sha256').update(CLIENT_STATE).digest('hex'),
      ],
    );
    return { userId, connectionId };
  }

  const change = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    subscriptionId: 'sub-1',
    clientState: CLIENT_STATE,
    changeType: 'created',
    resource: 'Users/u-1/Messages/AAkALg=',
    resourceData: { '@odata.type': '#Microsoft.Graph.Message', id: 'AAkALg=' },
    tenantId: 't-1',
    ...overrides,
  });

  const deliver = (value: unknown[]) =>
    request(t.app.getHttpServer())
      .post(PATH)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ value }));

  async function queued() {
    const { rows } = await t.db.query<{
      service_id: string;
      user_id: string;
      payload: Record<string, unknown>;
    }>(
      'SELECT service_id, user_id, payload FROM push_notifications ORDER BY id',
    );
    return rows;
  }

  it('answers the validation with the token, as plain text', async () => {
    const response = await request(t.app.getHttpServer())
      .post(
        `${PATH}?validationToken=${encodeURIComponent('Validation: Token <1>')}`,
      )
      .set('Content-Type', 'text/plain; charset=utf-8')
      .send('')
      .expect(200);
    expect(response.headers['content-type']).toMatch(/^text\/plain/);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.text).toBe('Validation: Token <1>');
  });

  it('queues the emails of known subscriptions, and calls nobody', async () => {
    const { userId } = await subscribed();

    const response = await deliver([
      change(),
      change({
        changeType: 'updated',
        resourceData: undefined,
        resource: "Users('u-1')/Messages('AAkBBB=')",
      }),
      change({ changeType: 'deleted' }),
    ]).expect(202);

    expect(response.body).toEqual({ accepted: 2 });
    expectToMatchContract(response, 'post', '/api/v1/webhooks/outlook_mail');
    expect(await queued()).toEqual([
      {
        service_id: 'outlook_mail',
        user_id: userId,
        payload: { changeType: 'created', messageId: 'AAkALg=' },
      },
      {
        service_id: 'outlook_mail',
        user_id: userId,
        payload: { changeType: 'updated', messageId: 'AAkBBB=' },
      },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores a subscription it does not know, without asking Graph to retry', async () => {
    await subscribed();
    await deliver([change({ subscriptionId: 'sub-of-a-deleted-connection' })])
      .expect(202)
      .expect({ accepted: 0 });
    expect(await queued()).toEqual([]);
  });

  it('refuses a delivery with a wrong or missing clientState', async () => {
    await subscribed();
    await deliver([change(), change({ clientState: 'guessed' })])
      .expect(401)
      .expect((res) => expect(res.body.code).toBe('invalid_signature'));
    await deliver([change({ clientState: undefined })]).expect(401);
    expect(await queued()).toEqual([]);
  });

  it('refuses a body that is not a Graph notification', async () => {
    await request(t.app.getHttpServer())
      .post(PATH)
      .set('Content-Type', 'application/json')
      .send('{ not json')
      .expect(400);
    await request(t.app.getHttpServer())
      .post(PATH)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ value: [{ changeType: 'created' }] }))
      .expect(400);
  });

  it('skips an id that could change a path', async () => {
    await subscribed();
    await deliver([
      change({
        resourceData: { id: '../../me' },
        resource: 'Users/u/Messages/x/y',
      }),
    ])
      .expect(202)
      .expect({ accepted: 0 });
  });

  it('renews a subscription Graph wants reauthorized, and forgets one it removed', async () => {
    await subscribed('sub-1');
    await subscribed('sub-2');

    await deliver([
      {
        subscriptionId: 'sub-1',
        clientState: CLIENT_STATE,
        lifecycleEvent: 'reauthorizationRequired',
      },
      {
        subscriptionId: 'sub-2',
        clientState: CLIENT_STATE,
        lifecycleEvent: 'subscriptionRemoved',
      },
    ])
      .expect(202)
      .expect({ accepted: 0 });

    const { rows } = await t.db.query<{
      external_id: string;
      soon: boolean;
    }>(
      `SELECT external_id, expires_at <= now() AS soon
       FROM push_subscriptions ORDER BY external_id`,
    );
    expect(rows).toEqual([{ external_id: 'sub-1', soon: true }]);
  });
});
