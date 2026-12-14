import { ConnectorRegistry } from '@app/connectors';
import {
  ConnectionRequiredError,
  ConnectionsRepository,
  ConnectionTokens,
  decrypt,
  encrypt,
  TOKEN_KEY_ID,
} from '@app/oauth';
import { RunExecutor } from '../src/runs/run-executor.js';
import { STALE_RUN_MESSAGE } from '../src/runs/run-queue.js';
import {
  createTestWorker,
  type TestWorker,
  type WorkflowFixture,
} from './test-worker.js';

const DISCORD_API = 'https://discord.com/api/v10';
const GUILD = '1180000000000000000';
const CHANNEL = '1180000000000000001';
const IN_CHANNEL = { guildId: GUILD, channelId: CHANNEL };

/**
 * Discord as the bot and the owner see it: the owner owns the server, the channel is in
 * it, and every message gets the id 555.
 */
async function discordApi(input: string | URL): Promise<Response> {
  const url = input.toString();
  if (url === `${DISCORD_API}/users/@me/guilds`) {
    return Response.json([
      { id: GUILD, name: 'Team', owner: true, permissions: '0' },
    ]);
  }
  if (url === `${DISCORD_API}/channels/${CHANNEL}`) {
    return Response.json({ id: CHANNEL, guild_id: GUILD });
  }
  return Response.json({ id: '555' });
}

/** The requests that post or edit a message, without the permission checks. */
function messageCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return (fetchMock.mock.calls as [string, RequestInit][])
    .filter(([url]) => url.includes('/messages'))
    .map(([url, init]) => [init.method, url]);
}

/** Every Monday: send a message, then, on Fridays, edit it. */
const definition: WorkflowFixture = {
  nodes: [
    {
      id: 'trigger',
      type: 'trigger',
      service: 'timer',
      action: 'schedule',
      params: {
        days: ['monday', 'friday'],
        time: '08:00',
        timezone: 'Europe/Paris',
      },
    },
    {
      id: 'sent',
      type: 'reaction',
      service: 'discord',
      reaction: 'send_message',
      params: { ...IN_CHANNEL, content: 'Hello {{ trigger.weekday }}' },
    },
    {
      id: 'cond',
      type: 'condition',
      left: '{{ trigger.weekday }}',
      operator: 'equals',
      right: 'friday',
    },
    {
      id: 'edited',
      type: 'reaction',
      service: 'discord',
      reaction: 'edit_message',
      params: {
        ...IN_CHANNEL,
        messageId: '{{ sent.messageId }}',
        content: 'Weekend!',
      },
    },
    {
      id: 'other',
      type: 'reaction',
      service: 'discord',
      reaction: 'send_message',
      params: { ...IN_CHANNEL, content: 'Not Friday' },
    },
  ],
  edges: [
    { from: 'trigger', to: 'sent' },
    { from: 'sent', to: 'cond' },
    { from: 'cond', to: 'edited', branch: 'then' },
    { from: 'cond', to: 'other', branch: 'else' },
  ],
};

const FRIDAY = {
  firedAt: '2026-12-11T07:00:00.000Z',
  date: '2026-12-11',
  time: '08:00',
  weekday: 'friday',
};

describe('Runs (e2e)', () => {
  let w: TestWorker;
  const fetchMock = vi.fn();

  beforeAll(async () => {
    w = await createTestWorker({ concurrency: 2 });
  });
  beforeEach(async () => {
    await w.reset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await w.close();
  });

  async function runRow(id: string) {
    const { rows } = await w.db.query(
      `SELECT status, error_node_id, error_message, started_at, finished_at
       FROM runs WHERE id = $1`,
      [id],
    );
    return rows[0];
  }

  async function nodeRows(runId: string) {
    const { rows } = await w.db.query(
      `SELECT node_id, seq, node_type, status, input, output, error, started_at, finished_at
       FROM node_runs WHERE run_id = $1 ORDER BY seq`,
      [runId],
    );
    return rows;
  }

  /** The Discord workflow, its owner connected to Discord. */
  async function discordWorkflow() {
    const workflowId = await w.workflow(definition);
    await w.connect(workflowId, 'discord', 'owner-token');
    return workflowId;
  }

  /** Claims what is pending and waits until it has run. */
  async function work() {
    const claimed = await w.executor.claimAvailable();
    await w.executor.idle();
    return claimed;
  }

  it('runs a pending run through both Discord reactions and records every node', async () => {
    fetchMock.mockImplementation(discordApi);
    const workflowId = await discordWorkflow();
    const runId = await w.pendingRun(workflowId, FRIDAY);

    expect(await work()).toBe(1);

    expect(await runRow(runId)).toMatchObject({
      status: 'succeeded',
      error_node_id: null,
      error_message: null,
      started_at: expect.any(Date),
      finished_at: expect.any(Date),
    });
    const nodes = await nodeRows(runId);
    expect(nodes.map((n) => [n.seq, n.node_id, n.node_type, n.status])).toEqual(
      [
        [0, 'trigger', 'trigger', 'succeeded'],
        [1, 'sent', 'reaction', 'succeeded'],
        [2, 'cond', 'condition', 'succeeded'],
        [3, 'edited', 'reaction', 'succeeded'],
        [4, 'other', 'reaction', 'skipped'],
      ],
    );
    expect(nodes[0].output).toEqual(FRIDAY);
    expect(nodes[1]).toMatchObject({
      input: { ...IN_CHANNEL, content: 'Hello friday' },
      output: { messageId: '555', channelId: CHANNEL },
      started_at: expect.any(Date),
    });
    expect(nodes[2]).toMatchObject({
      input: { left: 'friday', right: 'friday', operator: 'equals' },
      output: { result: true },
    });
    expect(nodes[4]).toMatchObject({
      input: null,
      output: null,
      error: null,
      started_at: null,
      finished_at: null,
    });

    expect(messageCalls(fetchMock)).toEqual([
      ['POST', `${DISCORD_API}/channels/${CHANNEL}/messages`],
      ['PATCH', `${DISCORD_API}/channels/${CHANNEL}/messages/555`],
    ]);
    const ownerCalls = (fetchMock.mock.calls as [string, RequestInit][]).filter(
      ([url]) => url.endsWith('/users/@me/guilds'),
    );
    expect(ownerCalls).toHaveLength(2);
    expect(ownerCalls[0][1].headers).toMatchObject({
      Authorization: 'Bearer owner-token',
    });
  });

  it('takes the else branch when the condition does not hold', async () => {
    fetchMock.mockImplementation(discordApi);
    const runId = await w.pendingRun(await discordWorkflow(), {
      ...FRIDAY,
      weekday: 'monday',
    });
    await work();

    const nodes = await nodeRows(runId);
    expect(nodes.map((n) => [n.node_id, n.status])).toEqual([
      ['trigger', 'succeeded'],
      ['sent', 'succeeded'],
      ['cond', 'succeeded'],
      ['other', 'succeeded'],
      ['edited', 'skipped'],
    ]);
  });

  it('fails the run at the node whose reaction fails, and skips the rest', async () => {
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 403 }),
    );
    const runId = await w.pendingRun(await discordWorkflow(), FRIDAY);
    await work();

    expect(await runRow(runId)).toMatchObject({
      status: 'failed',
      error_node_id: 'sent',
      error_message: 'Discord answered 403',
    });
    const nodes = await nodeRows(runId);
    expect(nodes.map((n) => [n.node_id, n.status, n.error])).toEqual([
      ['trigger', 'succeeded', null],
      ['sent', 'failed', 'Discord answered 403'],
      ['cond', 'skipped', null],
      ['edited', 'skipped', null],
      ['other', 'skipped', null],
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails a node whose template has no value, without calling Discord', async () => {
    const runId = await w.pendingRun(await discordWorkflow(), {});
    await work();

    expect(await runRow(runId)).toMatchObject({
      status: 'failed',
      error_node_id: 'sent',
      error_message: 'Missing value for {{ trigger.weekday }} in content',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails a run whose workflow definition is not valid', async () => {
    const workflowId = await w.workflow(definition);
    await w.db.query(
      `UPDATE workflows SET definition = '{"nodes": 1}' WHERE id = $1`,
      [workflowId],
    );
    const runId = await w.pendingRun(workflowId, FRIDAY);
    await work();

    expect(await runRow(runId)).toMatchObject({
      status: 'failed',
      error_node_id: null,
      error_message: 'The workflow definition is not valid',
    });
    expect(await nodeRows(runId)).toEqual([]);
  });

  it('runs the definition as it is when the run is claimed', async () => {
    fetchMock.mockImplementation(discordApi);
    const workflowId = await discordWorkflow();
    const runId = await w.pendingRun(workflowId, FRIDAY);
    const edited = structuredClone(definition);
    edited.nodes[1].params = { ...IN_CHANNEL, content: 'Edited text' };
    await w.db.query('UPDATE workflows SET definition = $2 WHERE id = $1', [
      workflowId,
      JSON.stringify(edited),
    ]);
    await work();

    expect((await nodeRows(runId))[1].input).toEqual({
      ...IN_CHANNEL,
      content: 'Edited text',
    });
  });

  describe('with a connected service', () => {
    /** Every Monday at 8: email the team. */
    const gmailWorkflow: WorkflowFixture = {
      nodes: [
        definition.nodes[0],
        {
          id: 'mail',
          type: 'reaction',
          service: 'gmail',
          reaction: 'send_email',
          params: {
            to: 'team@example.com',
            subject: 'Report of {{ trigger.date }}',
            body: 'Good morning',
          },
        },
      ],
      edges: [{ from: 'trigger', to: 'mail' }],
    };

    it("sends the email with the access token of the workflow's owner", async () => {
      fetchMock.mockImplementation(async () =>
        Response.json({ id: 'm1', threadId: 't1' }),
      );
      const workflowId = await w.workflow(gmailWorkflow);
      await w.connect(workflowId, 'gmail', 'owner-token');
      const runId = await w.pendingRun(workflowId, FRIDAY);
      await work();

      expect((await runRow(runId)).status).toBe('succeeded');
      expect((await nodeRows(runId))[1]).toMatchObject({
        input: {
          to: 'team@example.com',
          subject: 'Report of 2026-12-11',
          body: 'Good morning',
        },
        output: { messageId: 'm1', threadId: 't1' },
      });
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      );
      expect(init.headers).toMatchObject({
        Authorization: 'Bearer owner-token',
      });
    });

    it('fails the node when the owner has not connected the service', async () => {
      const runId = await w.pendingRun(await w.workflow(gmailWorkflow), FRIDAY);
      await work();

      expect(await runRow(runId)).toMatchObject({
        status: 'failed',
        error_node_id: 'mail',
        error_message:
          'The service gmail is not connected, or needs a new consent',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('fails the node when the connection needs a new consent', async () => {
      const workflowId = await w.workflow(gmailWorkflow);
      await w.connect(workflowId, 'gmail', 'old-token', {
        status: 'needs_reauth',
      });
      const runId = await w.pendingRun(workflowId, FRIDAY);
      await work();

      expect((await runRow(runId)).error_message).toBe(
        'The service gmail is not connected, or needs a new consent',
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('claiming', () => {
    it('never gives the same run to two claims, and takes the oldest first', async () => {
      const workflowId = await w.workflow(definition);
      const ids: string[] = [];
      for (let i = 0; i < 5; i++)
        ids.push(await w.pendingRun(workflowId, { i }));

      const claims = await Promise.all(
        Array.from({ length: 10 }, () => w.queue.claim()),
      );
      const claimed = claims.filter((run) => run !== undefined);
      expect(claimed).toHaveLength(5);
      expect(new Set(claimed.map((run) => run.id)).size).toBe(5);

      const { rows } = await w.db.query(`SELECT DISTINCT status FROM runs`);
      expect(rows).toEqual([{ status: 'running' }]);
      expect(await w.queue.claim()).toBeUndefined();
    });

    it('takes the oldest pending run first', async () => {
      const workflowId = await w.workflow(definition);
      const first = await w.pendingRun(workflowId);
      await w.pendingRun(workflowId);
      expect((await w.queue.claim())?.id).toBe(first);
    });

    it('executes no more runs at once than its concurrency', async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      fetchMock.mockImplementation(async (url: string) => {
        await gate;
        return discordApi(url);
      });
      const workflowId = await discordWorkflow();
      for (let i = 0; i < 3; i++) await w.pendingRun(workflowId, FRIDAY);

      expect(await w.executor.claimAvailable()).toBe(2);
      expect(await w.executor.claimAvailable()).toBe(0);
      release();
      await w.executor.idle();
      expect(await work()).toBe(1);

      const { rows } = await w.db.query(`SELECT DISTINCT status FROM runs`);
      expect(rows).toEqual([{ status: 'succeeded' }]);
    });
  });

  describe('refreshing an access token', () => {
    const key = () => Buffer.from(process.env.TOKEN_ENCRYPTION_KEY!, 'base64');
    const tokens = () => w.module.get(ConnectionTokens);

    /** A Gmail connection whose access token has expired, and its owner. */
    async function expiredConnection(): Promise<string> {
      const workflowId = await w.workflow(definition);
      await w.connect(workflowId, 'gmail', 'old-access');
      await w.db.query(
        `UPDATE connections
         SET access_expires_at = now() - interval '1 minute', refresh_token_enc = $1`,
        [encrypt('old-refresh', key())],
      );
      const { rows } = await w.db.query<{ user_id: string }>(
        'SELECT user_id FROM workflows WHERE id = $1',
        [workflowId],
      );
      return rows[0].user_id;
    }

    /** The user connects again, as the OAuth callback stores it. */
    const reconnect = (userId: string) =>
      w.module.get(ConnectionsRepository).save({
        userId,
        serviceId: 'gmail',
        accountLabel: 'me@example.com',
        accessTokenEnc: encrypt('new-access', key()),
        refreshTokenEnc: encrypt('new-refresh', key()),
        keyId: TOKEN_KEY_ID,
        accessExpiresAt: new Date(Date.now() + 3_600_000),
      });

    /** Google answers `answer` once `release` is called. */
    function holdGoogle(answer: () => Response) {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      fetchMock.mockImplementationOnce(async () => {
        await gate;
        return answer();
      });
      return release;
    }

    async function storedConnection() {
      const { rows } = await w.db.query<{
        status: string;
        access_token_enc: string;
        refresh_token_enc: string;
      }>('SELECT status, access_token_enc, refresh_token_enc FROM connections');
      return {
        status: rows[0].status,
        access: decrypt(rows[0].access_token_enc, key()),
        refresh: decrypt(rows[0].refresh_token_enc, key()),
      };
    }

    const invalidGrant = () =>
      Response.json({ error: 'invalid_grant' }, { status: 400 });
    const refreshed = () =>
      Response.json({ access_token: 'refreshed-access', expires_in: 3600 });

    it('stores the refreshed token', async () => {
      const userId = await expiredConnection();
      fetchMock.mockImplementationOnce(async () => refreshed());

      await expect(tokens().getAccessToken(userId, 'gmail')).resolves.toBe(
        'refreshed-access',
      );
      expect(await storedConnection()).toEqual({
        status: 'active',
        access: 'refreshed-access',
        refresh: 'old-refresh',
      });
    });

    it('marks the connection needs_reauth when Google refuses the refresh token', async () => {
      const userId = await expiredConnection();
      fetchMock.mockImplementationOnce(async () => invalidGrant());

      await expect(
        tokens().getAccessToken(userId, 'gmail'),
      ).rejects.toBeInstanceOf(ConnectionRequiredError);
      expect((await storedConnection()).status).toBe('needs_reauth');
    });

    it('keeps a reconnection made while Google was refusing the old refresh token', async () => {
      const userId = await expiredConnection();
      const release = holdGoogle(invalidGrant);
      const getting = tokens().getAccessToken(userId, 'gmail');
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

      await reconnect(userId);
      release();

      await expect(getting).rejects.toBeInstanceOf(ConnectionRequiredError);
      expect(await storedConnection()).toEqual({
        status: 'active',
        access: 'new-access',
        refresh: 'new-refresh',
      });
      await expect(tokens().getAccessToken(userId, 'gmail')).resolves.toBe(
        'new-access',
      );
    });

    it('keeps the tokens of a reconnection made while the old refresh token was in use', async () => {
      const userId = await expiredConnection();
      const release = holdGoogle(refreshed);
      const getting = tokens().getAccessToken(userId, 'gmail');
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

      await reconnect(userId);
      release();

      await expect(getting).resolves.toBe('refreshed-access');
      expect(await storedConnection()).toEqual({
        status: 'active',
        access: 'new-access',
        refresh: 'new-refresh',
      });
    });
  });

  describe('shutting down', () => {
    /** A fresh executor: once shut down, one never claims again. */
    const newExecutor = () =>
      new RunExecutor(
        w.queue,
        w.module.get(ConnectorRegistry),
        w.module.get(ConnectionTokens),
        { concurrency: 2 },
      );

    /** Discord answers once `release` is called. */
    function holdDiscord() {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      fetchMock.mockImplementation(async (url: string) => {
        await gate;
        return discordApi(url);
      });
      return release;
    }

    it('claims no run once shutdown has begun, and lets the one in progress finish', async () => {
      const release = holdDiscord();
      const executor = newExecutor();
      const workflowId = await discordWorkflow();
      const running = await w.pendingRun(workflowId, FRIDAY);
      expect(await executor.claimAvailable()).toBe(1);

      const shutdown = executor.beforeApplicationShutdown();
      const pending = await w.pendingRun(workflowId, FRIDAY);
      expect(await executor.claimAvailable()).toBe(0);
      release();
      await shutdown;

      expect((await runRow(running)).status).toBe('succeeded');
      expect((await runRow(pending)).status).toBe('pending');
    });

    it('waits for the run of a claim going on when shutdown begins, and claims no other', async () => {
      holdDiscord()();
      const executor = newExecutor();
      const workflowId = await discordWorkflow();
      const first = await w.pendingRun(workflowId, FRIDAY);
      const second = await w.pendingRun(workflowId, FRIDAY);
      let releaseClaim!: () => void;
      const claimGate = new Promise<void>(
        (resolve) => (releaseClaim = resolve),
      );
      const claim = w.queue.claim.bind(w.queue);
      const claimSpy = vi
        .spyOn(w.queue, 'claim')
        .mockImplementationOnce(async () => {
          await claimGate;
          return claim();
        });

      const claiming = executor.claimAvailable();
      const shutdown = executor.beforeApplicationShutdown();
      releaseClaim();
      await shutdown;
      claimSpy.mockRestore();

      expect(await claiming).toBe(1);
      expect((await runRow(first)).status).toBe('succeeded');
      expect((await runRow(second)).status).toBe('pending');
    });
  });

  describe('sweeping', () => {
    it('fails the runs left running for more than 30 minutes, and only those', async () => {
      const workflowId = await w.workflow(definition);
      const stale = await w.pendingRun(workflowId);
      const recent = await w.pendingRun(workflowId);
      const pending = await w.pendingRun(workflowId);
      await w.db.query(
        `UPDATE runs SET status = 'running', started_at = now() - interval '31 minutes' WHERE id = $1`,
        [stale],
      );
      await w.db.query(
        `UPDATE runs SET status = 'running', started_at = now() - interval '5 minutes' WHERE id = $1`,
        [recent],
      );

      expect(await w.queue.sweepStale()).toBe(1);
      expect(await runRow(stale)).toMatchObject({
        status: 'failed',
        error_message: STALE_RUN_MESSAGE,
        finished_at: expect.any(Date),
      });
      expect((await runRow(recent)).status).toBe('running');
      expect((await runRow(pending)).status).toBe('pending');
    });

    it('keeps a swept run failed when its worker finishes it after all', async () => {
      fetchMock.mockImplementation(discordApi);
      const runId = await w.pendingRun(await discordWorkflow(), FRIDAY);
      const run = (await w.queue.claim())!;
      await w.db.query(
        `UPDATE runs SET started_at = now() - interval '31 minutes' WHERE id = $1`,
        [runId],
      );
      await w.queue.sweepStale();

      await w.executor.execute(run);
      expect(await runRow(runId)).toMatchObject({
        status: 'failed',
        error_message: STALE_RUN_MESSAGE,
      });
    });
  });
});
