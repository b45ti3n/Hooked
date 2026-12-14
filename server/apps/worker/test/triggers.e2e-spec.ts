import {
  createTestWorker,
  type TestWorker,
  type WorkflowFixture,
} from './test-worker.js';

const reaction = {
  id: 'sent',
  type: 'reaction',
  service: 'discord',
  reaction: 'send_message',
  params: {
    guildId: '1180000000000000000',
    channelId: '1180000000000000001',
    content: 'Hi',
  },
};

function withTrigger(
  action: string,
  params: Record<string, unknown>,
): WorkflowFixture {
  return {
    nodes: [
      { id: 'trigger', type: 'trigger', service: 'timer', action, params },
      reaction,
    ],
    edges: [{ from: 'trigger', to: 'sent' }],
  };
}

const every5Minutes = withTrigger('every_n_minutes', { minutes: 5 });
const T0 = new Date('2026-12-07T08:00:00Z');
const plus = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

describe('Trigger polling (e2e)', () => {
  let w: TestWorker;

  beforeAll(async () => {
    w = await createTestWorker();
  });
  beforeEach(async () => {
    await w.reset();
  });
  afterAll(async () => {
    await w.close();
  });

  async function runsOf(workflowId: string) {
    const { rows } = await w.db.query(
      `SELECT status, trigger_payload FROM runs WHERE workflow_id = $1 ORDER BY queued_at`,
      [workflowId],
    );
    return rows;
  }

  async function cursorOf(workflowId: string) {
    const { rows } = await w.db.query(
      'SELECT cursor, last_polled_at FROM hook_state WHERE workflow_id = $1',
      [workflowId],
    );
    return rows[0];
  }

  it('queues one pending run each time the timer is due', async () => {
    const id = await w.workflow(every5Minutes);

    expect(await w.poller.pollAll(T0)).toBe(0);
    expect(await cursorOf(id)).toMatchObject({
      cursor: { lastFiredAt: T0.toISOString() },
      last_polled_at: expect.any(Date),
    });

    expect(await w.poller.pollAll(plus(4))).toBe(0);
    expect(await w.poller.pollAll(plus(5))).toBe(1);
    expect(await w.poller.pollAll(plus(5))).toBe(0);
    expect(await w.poller.pollAll(plus(10))).toBe(1);

    expect(await runsOf(id)).toEqual([
      {
        status: 'pending',
        trigger_payload: { firedAt: plus(5).toISOString() },
      },
      {
        status: 'pending',
        trigger_payload: { firedAt: plus(10).toISOString() },
      },
    ]);
  });

  it('picks up where it left off after a restart', async () => {
    const id = await w.workflow(every5Minutes);
    await w.poller.pollAll(T0);
    expect(await w.poller.pollAll(plus(5))).toBe(1);

    await w.module.close();
    const restarted = await createTestWorker();
    try {
      expect(await restarted.poller.pollAll(plus(7))).toBe(0);
      expect(await restarted.poller.pollAll(plus(10))).toBe(1);
      expect(await cursorOf(id)).toMatchObject({
        cursor: { lastFiredAt: plus(10).toISOString() },
      });
      expect(await runsOf(id)).toHaveLength(2);
    } finally {
      await restarted.close();
      await w.db.end();
      w = await createTestWorker();
    }
  });

  it('never queues the same event twice, even with an old cursor', async () => {
    const id = await w.workflow(every5Minutes);
    await w.poller.pollAll(T0);
    await w.poller.pollAll(plus(5));

    await w.db.query(
      `UPDATE hook_state SET cursor = $2 WHERE workflow_id = $1`,
      [id, JSON.stringify({ lastFiredAt: T0.toISOString() })],
    );
    expect(await w.poller.pollAll(plus(5))).toBe(0);
    expect(await runsOf(id)).toHaveLength(1);
  });

  it('queues a run for a schedule once its time comes', async () => {
    const id = await w.workflow(
      withTrigger('schedule', {
        days: ['monday'],
        time: '09:00',
        timezone: 'Europe/Paris',
      }),
    );
    await w.poller.pollAll(new Date('2026-12-07T07:59:55Z'));
    expect(await w.poller.pollAll(new Date('2026-12-07T08:00:05Z'))).toBe(1);

    expect(await runsOf(id)).toEqual([
      {
        status: 'pending',
        trigger_payload: {
          firedAt: '2026-12-07T08:00:00.000Z',
          date: '2026-12-07',
          time: '09:00',
          weekday: 'monday',
        },
      },
    ]);
  });

  it('leaves disabled workflows alone', async () => {
    const id = await w.workflow(every5Minutes, { enabled: false });
    await w.poller.pollAll(T0);
    await w.poller.pollAll(plus(60));
    expect(await cursorOf(id)).toBeUndefined();
    expect(await runsOf(id)).toEqual([]);
  });

  it('skips a workflow another worker is polling', async () => {
    const id = await w.workflow(every5Minutes);
    await w.poller.pollAll(T0);

    const other = await w.db.connect();
    try {
      await other.query('BEGIN');
      await other.query(
        'SELECT 1 FROM hook_state WHERE workflow_id = $1 FOR UPDATE',
        [id],
      );
      expect(await w.poller.pollAll(plus(5))).toBe(0);
      await other.query('ROLLBACK');
    } finally {
      other.release();
    }
    expect(await w.poller.pollAll(plus(5))).toBe(1);
  });

  it('keeps polling the other workflows when one poller fails', async () => {
    const broken = await w.workflow(
      withTrigger('every_n_minutes', { minutes: 1 }),
    );
    const fine = await w.workflow(every5Minutes);
    await w.poller.pollAll(T0);

    expect(await w.poller.pollAll(plus(5))).toBe(1);
    expect(await runsOf(fine)).toHaveLength(1);
    expect(await cursorOf(broken)).toBeUndefined();
  });

  it('ignores a workflow whose trigger is not polled', async () => {
    const id = await w.workflow(withTrigger('unknown_action', {}));
    expect(await w.poller.pollAll(T0)).toBe(0);
    expect(await cursorOf(id)).toBeUndefined();
  });
});
