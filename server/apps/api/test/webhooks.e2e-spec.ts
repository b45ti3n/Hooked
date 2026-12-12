import { createHmac, randomUUID } from 'node:crypto';
import { encrypt, TOKEN_KEY_ID } from '@app/oauth';
import request from 'supertest';
import { expectToMatchContract } from './contract.js';
import { createTestApp, type TestApp } from './test-app.js';

const PATH = '/api/v1/webhooks/github';
const REPO_API = 'https://api.github.com/repos/octo-org/website';

describe('Webhooks (e2e)', () => {
  let t: TestApp;
  const fetchMock = vi.fn();
  const secret = () => process.env.GITHUB_WEBHOOK_SECRET!;
  const key = () => Buffer.from(process.env.TOKEN_ENCRYPTION_KEY!, 'base64');
  /** The owner's permissions on the repository, as GitHub gives them. */
  let permissions: Record<string, boolean> | undefined;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
    permissions = { pull: true, push: false, admin: false };
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) =>
      url === REPO_API && permissions
        ? new Response(JSON.stringify({ permissions }), { status: 200 })
        : new Response(JSON.stringify({ message: 'Not Found' }), {
            status: 404,
          }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await t.close();
  });

  const sign = (body: string | Buffer, withSecret = secret()) =>
    `sha256=${createHmac('sha256', withSecret).update(body).digest('hex')}`;

  /** A delivery as GitHub sends it, signed with the webhook secret unless told otherwise. */
  function deliver(
    event: string,
    payload: unknown,
    {
      deliveryId = randomUUID(),
      signature,
    }: { deliveryId?: string; signature?: string } = {},
  ) {
    const body =
      typeof payload === 'string' ? payload : JSON.stringify(payload);
    return request(t.app.getHttpServer())
      .post(PATH)
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Event', event)
      .set('X-GitHub-Delivery', deliveryId)
      .set('X-Hub-Signature-256', signature ?? sign(body))
      .send(body);
  }

  /** An enabled workflow started by a GitHub Action, its owner connected to GitHub. */
  async function workflow(
    action: string,
    params: Record<string, unknown>,
  ): Promise<string> {
    const { rows: users } = await t.db.query<{ id: string }>(
      'INSERT INTO users (email) VALUES ($1) RETURNING id',
      [`${randomUUID()}@example.com`],
    );
    const userId = users[0].id;
    const definition = {
      nodes: [
        { id: 'trigger', type: 'trigger', service: 'github', action, params },
      ],
      edges: [],
    };
    const { rows } = await t.db.query<{ id: string }>(
      `INSERT INTO workflows (user_id, name, enabled, definition)
       VALUES ($1, 'Test', true, $2) RETURNING id`,
      [userId, JSON.stringify(definition)],
    );
    await t.db.query(
      `INSERT INTO workflow_triggers (workflow_id, service_id, action_id, params)
       VALUES ($1, 'github', $2, $3)`,
      [rows[0].id, action, JSON.stringify(params)],
    );
    await t.db.query(
      `INSERT INTO connections
         (id, user_id, service_id, account_label, access_token_enc, key_id,
          access_expires_at, status)
       VALUES (gen_random_uuid(), $1, 'github', 'octocat', $2, $3,
               now() + interval '1 hour', 'active')`,
      [userId, encrypt('ghu_owner', key()), TOKEN_KEY_ID],
    );
    return rows[0].id;
  }

  async function runsOf(workflowId: string) {
    const { rows } = await t.db.query<{
      status: string;
      trigger_payload: Record<string, unknown>;
    }>('SELECT status, trigger_payload FROM runs WHERE workflow_id = $1', [
      workflowId,
    ]);
    return rows;
  }

  const repository = {
    full_name: 'Octo-Org/Website',
    html_url: 'https://github.com/Octo-Org/Website',
  };
  const issueOpened = {
    action: 'opened',
    repository,
    sender: { login: 'hubot' },
    issue: {
      number: 40,
      title: 'Too bright',
      body: 'Please',
      html_url: 'https://github.com/Octo-Org/Website/issues/40',
      user: { login: 'hubot' },
      state: 'open',
      labels: [],
    },
  };

  it('queues a run of the workflows of the repository, once per delivery', async () => {
    const workflowId = await workflow('issue_opened', {
      repo: 'octo-org/WEBSITE',
    });

    const response = await deliver('issues', issueOpened, {
      deliveryId: 'delivery-1',
    }).expect(202);
    expect(response.body).toEqual({ queued: 1 });
    expectToMatchContract(response, 'post', '/api/v1/webhooks/{serviceId}');

    const runs = await runsOf(workflowId);
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('pending');
    expect(runs[0].trigger_payload).toMatchObject({
      repo: 'Octo-Org/Website',
      number: 40,
      title: 'Too bright',
      author: 'hubot',
    });
    // The owner's access was checked with their own token.
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toMatchObject({ Authorization: 'Bearer ghu_owner' });

    // GitHub redelivers: same id, nothing new.
    await deliver('issues', issueOpened, { deliveryId: 'delivery-1' })
      .expect(202)
      .expect({ queued: 0 });
    expect(await runsOf(workflowId)).toHaveLength(1);
  });

  it('starts nothing for an owner who cannot see the repository', async () => {
    const workflowId = await workflow('issue_opened', {
      repo: 'octo-org/website',
    });
    permissions = undefined;
    await deliver('issues', issueOpened).expect(202).expect({ queued: 0 });
    expect(await runsOf(workflowId)).toHaveLength(0);
  });

  it('starts a secret scanning Action only for an admin of the repository', async () => {
    const workflowId = await workflow('secret_scanning_alert', {
      repo: 'octo-org/website',
    });
    const alert = {
      action: 'created',
      repository,
      alert: { number: 2, secret_type: 'github_personal_access_token' },
    };
    await deliver('secret_scanning_alert', alert)
      .expect(202)
      .expect({ queued: 0 });

    permissions = { pull: true, push: true, admin: true };
    await t.reset();
    const adminWorkflow = await workflow('secret_scanning_alert', {
      repo: 'octo-org/website',
    });
    await deliver('secret_scanning_alert', alert)
      .expect(202)
      .expect({ queued: 1 });
    expect(await runsOf(adminWorkflow)).toHaveLength(1);
    expect(workflowId).not.toBe(adminWorkflow);
  });

  it('refuses a delivery that is not signed with the secret, before reading it', async () => {
    const workflowId = await workflow('issue_opened', {
      repo: 'octo-org/website',
    });
    for (const signature of [
      sign(JSON.stringify(issueOpened), 'not-the-secret'),
      'sha256=',
      'garbage',
    ]) {
      const response = await deliver('issues', issueOpened, {
        signature,
      }).expect(401);
      expect(response.body).toMatchObject({ code: 'invalid_signature' });
    }
    await request(t.app.getHttpServer())
      .post(PATH)
      .set('X-GitHub-Event', 'issues')
      .send(issueOpened)
      .expect(401);
    expect(await runsOf(workflowId)).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 404 for a service that sends no webhooks, and 400 for a body that is not JSON', async () => {
    await request(t.app.getHttpServer())
      .post('/api/v1/webhooks/discord')
      .send({})
      .expect(404);
    const response = await deliver('issues', 'action=opened').expect(400);
    expect(response.body).toMatchObject({ code: 'bad_request' });
  });

  it('takes a push larger than the JSON limit of the other routes', async () => {
    const workflowId = await workflow('push', {
      repo: 'octo-org/website',
      branch: 'main',
    });
    const commits = Array.from({ length: 400 }, (_, i) => ({
      id: `${i}`,
      message: 'x'.repeat(500),
    }));
    const push = {
      ref: 'refs/heads/main',
      before: 'a',
      after: 'b',
      repository,
      sender: { login: 'octocat' },
      commits,
      head_commit: {
        id: 'b',
        message: 'Last',
        url: 'u',
        author: { name: 'M' },
      },
    };
    expect(JSON.stringify(push).length).toBeGreaterThan(150_000);

    await deliver('push', push).expect(202).expect({ queued: 1 });
    const [run] = await runsOf(workflowId);
    expect(run.trigger_payload).toMatchObject({
      branch: 'main',
      commitCount: 400,
      headCommitMessage: 'Last',
    });
  });

  it('answers a ping, sent when the webhook is set up, with nothing to do', async () => {
    await deliver('ping', { zen: 'Keep it logically awesome.', hook_id: 1 })
      .expect(202)
      .expect({ queued: 0 });
  });
});
