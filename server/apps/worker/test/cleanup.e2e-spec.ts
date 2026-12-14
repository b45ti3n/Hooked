import { randomUUID } from 'node:crypto';
import { createTestWorker, type TestWorker } from './test-worker.js';

describe('Expired rows (e2e)', () => {
  let w: TestWorker;
  let userId: string;
  let workflowId: string;

  beforeAll(async () => {
    w = await createTestWorker();
  });
  beforeEach(async () => {
    await w.reset();
    workflowId = await w.workflow({
      nodes: [
        {
          id: 'trigger',
          type: 'trigger',
          service: 'timer',
          action: 'interval',
          params: { minutes: 5 },
        },
      ],
      edges: [],
    });
    const { rows } = await w.db.query<{ user_id: string }>(
      'SELECT user_id FROM workflows WHERE id = $1',
      [workflowId],
    );
    userId = rows[0].user_id;
  });
  afterAll(async () => {
    await w.close();
  });

  /** The values of `column` left in `table`, sorted. */
  async function left(table: string, column: string) {
    const { rows } = await w.db.query<Record<string, string>>(
      `SELECT ${column} AS value FROM ${table} ORDER BY 1`,
    );
    return rows.map((row) => row.value);
  }

  it('deletes the event keys older than 7 days', async () => {
    await w.db.query(
      `INSERT INTO hook_events (workflow_id, event_key, created_at) VALUES
         ($1, 'old', now() - interval '7 days 1 minute'),
         ($1, 'recent', now() - interval '6 days')`,
      [workflowId],
    );

    expect((await w.expiredRows.delete()).hookEvents).toBe(1);
    expect(await left('hook_events', 'event_key')).toEqual(['recent']);
  });

  it('deletes the expired OAuth flows', async () => {
    await w.db.query(
      `INSERT INTO oauth_flows (state_hash, purpose, provider, client, expires_at) VALUES
         ('expired', 'login', 'google', 'web', now() - interval '1 second'),
         ('pending', 'login', 'google', 'web', now() + interval '5 minutes')`,
    );

    expect((await w.expiredRows.delete()).oauthFlows).toBe(1);
    expect(await left('oauth_flows', 'state_hash')).toEqual(['pending']);
  });

  it('deletes the expired sign-in codes', async () => {
    await w.db.query(
      `INSERT INTO login_codes (code_hash, user_id, client, expires_at) VALUES
         ('expired', $1, 'web', now() - interval '1 second'),
         ('pending', $1, 'web', now() + interval '30 seconds')`,
      [userId],
    );

    expect((await w.expiredRows.delete()).loginCodes).toBe(1);
    expect(await left('login_codes', 'code_hash')).toEqual(['pending']);
  });

  it('deletes a refresh token family once its newest token has expired', async () => {
    /** A family of two tokens: `old`, replaced by `new`. */
    async function family(name: string, newExpiresIn: string) {
      const familyId = randomUUID();
      const newId = randomUUID();
      await w.db.query(
        `INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, client, expires_at)
         VALUES ($1, $2, $3, $4, 'web', now() + $5::interval)`,
        [newId, userId, familyId, `${name}-new`, newExpiresIn],
      );
      await w.db.query(
        `INSERT INTO refresh_tokens
           (user_id, family_id, token_hash, client, expires_at, revoked_at, replaced_by)
         VALUES ($1, $2, $3, 'web', now() - interval '1 day', now(), $4)`,
        [userId, familyId, `${name}-old`, newId],
      );
    }
    await family('ended', '-1 second');
    await family('alive', '1 day');

    expect((await w.expiredRows.delete()).refreshTokens).toBe(2);
    // The expired, replaced token stays with its family: presented again, it revokes it.
    expect(await left('refresh_tokens', 'token_hash')).toEqual([
      'alive-new',
      'alive-old',
    ]);
  });

  it('deletes the used and the expired email links', async () => {
    await w.db.query(
      `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, used_at) VALUES
         ($1, 'used', now() + interval '1 day', now()),
         ($1, 'expired', now() - interval '1 second', NULL),
         ($1, 'valid', now() + interval '1 day', NULL)`,
      [userId],
    );

    expect((await w.expiredRows.delete()).emailVerificationTokens).toBe(2);
    expect(await left('email_verification_tokens', 'token_hash')).toEqual([
      'valid',
    ]);
  });

  it('deletes nothing when nothing has expired', async () => {
    expect(await w.expiredRows.delete()).toEqual({
      hookEvents: 0,
      oauthFlows: 0,
      loginCodes: 0,
      refreshTokens: 0,
      emailVerificationTokens: 0,
    });
  });
});
