import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { createTestApp, type TestApp } from './test-app.js';

const definition = {
  nodes: [
    {
      id: 'trigger',
      type: 'trigger',
      service: 'timer',
      action: 'every_n_minutes',
      params: { minutes: 10 },
    },
    {
      id: 'node_1',
      type: 'reaction',
      service: 'discord',
      reaction: 'send_message',
      params: {
        guildId: '1180000000000000000',
        channelId: '1180000000000000001',
        content: 'Hi',
      },
    },
  ],
  edges: [{ from: 'trigger', to: 'node_1' }],
};

const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 7, 8, minute)).toISOString();

describe('Runs (e2e)', () => {
  let t: TestApp;
  const jwt = () => new JwtService({ secret: process.env.JWT_SECRET });
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(async () => {
    await t.reset();
  });
  afterAll(async () => {
    await t.close();
  });

  /** A user stored directly, and a `GET` with their access token. */
  async function signedIn(email: string) {
    const { rows } = await t.db.query<{ id: string }>(
      'INSERT INTO users (email) VALUES ($1) RETURNING id',
      [email],
    );
    const auth = `Bearer ${jwt().sign({ sub: rows[0].id })}`;
    return {
      get: (path: string) => http().get(path).set('Authorization', auth),
      post: (path: string, body: object) =>
        http().post(path).set('Authorization', auth).send(body),
    };
  }
  type User = Awaited<ReturnType<typeof signedIn>>;

  async function workflow(user: User, name: string): Promise<string> {
    const response = await user
      .post('/api/v1/workflows', { name, definition })
      .expect(201);
    return (response.body as { id: string }).id;
  }

  /** A run as the worker writes it, queued at 8:<minute>. */
  async function run(
    workflowId: string,
    minute: number,
    status = 'succeeded',
    error?: { nodeId: string; message: string },
  ): Promise<string> {
    const { rows } = await t.db.query<{ id: string }>(
      `INSERT INTO runs (workflow_id, status, trigger_payload, queued_at, started_at,
                         finished_at, error_node_id, error_message)
       VALUES ($1, $2, $3, $4, $4, $4, $5, $6) RETURNING id`,
      [
        workflowId,
        status,
        JSON.stringify({ firedAt: at(minute) }),
        at(minute),
        error?.nodeId ?? null,
        error?.message ?? null,
      ],
    );
    return rows[0].id;
  }

  describe('GET /runs', () => {
    it("lists the user's runs, newest first, with the workflow name", async () => {
      const ada = await signedIn('ada@example.com');
      const id = await workflow(ada, 'Ping Discord');
      await run(id, 0);
      await run(id, 5, 'failed', {
        nodeId: 'node_1',
        message: 'Discord answered 404',
      });

      const response = await ada.get('/api/v1/runs').expect(200);
      expect(response.body).toEqual({
        items: [
          {
            id: expect.any(String),
            workflowId: id,
            workflowName: 'Ping Discord',
            status: 'failed',
            test: false,
            queuedAt: at(5),
            startedAt: at(5),
            finishedAt: at(5),
            error: { nodeId: 'node_1', message: 'Discord answered 404' },
          },
          expect.objectContaining({
            status: 'succeeded',
            queuedAt: at(0),
            error: null,
          }),
        ],
        nextCursor: null,
      });
    });

    it('filters by workflow and by status', async () => {
      const ada = await signedIn('ada@example.com');
      const first = await workflow(ada, 'First');
      const second = await workflow(ada, 'Second');
      await run(first, 0);
      await run(first, 1, 'failed', { nodeId: 'node_1', message: 'Down' });
      await run(second, 2);

      const byWorkflow = await ada
        .get(`/api/v1/runs?workflowId=${second}`)
        .expect(200);
      expect(
        byWorkflow.body.items.map(
          (item: { workflowId: string }) => item.workflowId,
        ),
      ).toEqual([second]);

      const byStatus = await ada.get('/api/v1/runs?status=failed').expect(200);
      expect(
        byStatus.body.items.map((item: { queuedAt: string }) => item.queuedAt),
      ).toEqual([at(1)]);
    });

    it('pages through the history without skipping or repeating a run', async () => {
      const ada = await signedIn('ada@example.com');
      const id = await workflow(ada, 'Ping Discord');
      for (const minute of [0, 1, 2, 2, 3]) await run(id, minute);

      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const query: string = cursor ? `&cursor=${cursor}` : '';
        const response = await ada
          .get(`/api/v1/runs?limit=2${query}`)
          .expect(200);
        const body = response.body as {
          items: { id: string }[];
          nextCursor: string | null;
        };
        seen.push(...body.items.map((item) => item.id));
        cursor = body.nextCursor;
        pages++;
      } while (cursor);

      expect(pages).toBe(3);
      expect(seen).toHaveLength(5);
      expect(new Set(seen).size).toBe(5);
    });

    it('needs to be signed in', async () => {
      await http().get('/api/v1/runs').expect(401);
    });

    it("never shows another user's runs", async () => {
      const ada = await signedIn('ada@example.com');
      const bob = await signedIn('bob@example.com');
      const id = await workflow(ada, 'Ping Discord');
      await run(id, 0);

      const response = await bob.get('/api/v1/runs').expect(200);
      expect(response.body).toEqual({ items: [], nextCursor: null });
      const filtered = await bob
        .get(`/api/v1/runs?workflowId=${id}`)
        .expect(200);
      expect(filtered.body.items).toEqual([]);
    });

    it.each([
      ['limit=0'],
      ['limit=500'],
      ['status=done'],
      ['workflowId=42'],
      ['cursor=not-a-cursor'],
      ['unknown=1'],
    ])('refuses %s with 422', async (query) => {
      const ada = await signedIn('ada@example.com');
      const response = await ada.get(`/api/v1/runs?${query}`).expect(422);
      expect(response.body.code).toBe('validation_failed');
    });
  });

  describe('GET /runs/{runId}', () => {
    it('returns the run with each node in execution order', async () => {
      const ada = await signedIn('ada@example.com');
      const id = await workflow(ada, 'Ping Discord');
      const runId = await run(id, 0, 'failed', {
        nodeId: 'node_1',
        message: 'Discord answered 404',
      });
      await t.db.query(
        `INSERT INTO node_runs (run_id, node_id, seq, node_type, status, input, output,
                                error, started_at, finished_at) VALUES
           ($1, 'node_1', 1, 'reaction', 'failed', '{"content":"Hi"}', NULL,
            'Discord answered 404', $2, $2),
           ($1, 'trigger', 0, 'trigger', 'succeeded', NULL, '{"firedAt":"x"}', NULL, $2, $2)`,
        [runId, at(0)],
      );

      const response = await ada.get(`/api/v1/runs/${runId}`).expect(200);
      expect(response.body).toMatchObject({
        id: runId,
        workflowId: id,
        status: 'failed',
        triggerPayload: { firedAt: at(0) },
        error: { nodeId: 'node_1', message: 'Discord answered 404' },
        nodes: [
          {
            nodeId: 'trigger',
            type: 'trigger',
            status: 'succeeded',
            output: { firedAt: 'x' },
          },
          {
            nodeId: 'node_1',
            type: 'reaction',
            status: 'failed',
            input: { content: 'Hi' },
            error: 'Discord answered 404',
          },
        ],
      });
      expect(response.body.nodes[0]).not.toHaveProperty('input');
      expect(response.body.nodes[1]).not.toHaveProperty('output');
    });

    it("answers not_found for another user's run and for an unknown id", async () => {
      const ada = await signedIn('ada@example.com');
      const bob = await signedIn('bob@example.com');
      const runId = await run(await workflow(ada, 'Ping Discord'), 0);

      expect(
        (await bob.get(`/api/v1/runs/${runId}`).expect(404)).body.code,
      ).toBe('not_found');
      await ada
        .get('/api/v1/runs/00000000-0000-4000-8000-000000000000')
        .expect(404);
      await ada.get('/api/v1/runs/not-an-id').expect(404);
    });

    it('needs to be signed in', async () => {
      await http()
        .get('/api/v1/runs/00000000-0000-4000-8000-000000000000')
        .expect(401);
    });
  });
});
