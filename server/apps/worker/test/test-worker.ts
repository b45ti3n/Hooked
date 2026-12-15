import { randomUUID } from 'node:crypto';
import { ConnectorsModule } from '@app/connectors';
import { DatabaseModule } from '@app/database';
import { EventDispatcher, EventsModule } from '@app/events';
import { encrypt, OAuthModule, TOKEN_KEY_ID } from '@app/oauth';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import pg from 'pg';
import { ExpiredRows } from '../src/cleanup/expired-rows.js';
import { validateEnv } from '../src/config/env.js';
import { DiscordCommandSync } from '../src/discord/discord-commands.sync.js';
import { DiscordGateway } from '../src/discord/discord-gateway.service.js';
import { OutlookNotifications } from '../src/outlook/outlook-notifications.js';
import { OutlookSubscriptions } from '../src/outlook/outlook-subscriptions.js';
import { PushNotificationQueue } from '../src/push/push-notification-queue.js';
import { RUN_EXECUTOR_OPTIONS, RunExecutor } from '../src/runs/run-executor.js';
import { RunQueue } from '../src/runs/run-queue.js';
import { TriggerPoller } from '../src/triggers/trigger-poller.js';

export interface TestWorker {
  module: TestingModule;
  queue: RunQueue;
  executor: RunExecutor;
  poller: TriggerPoller;
  dispatcher: EventDispatcher;
  commandSync: DiscordCommandSync;
  /** Never connected in tests (`DISCORD_GATEWAY_ENABLED=false`): call `handle` instead. */
  gateway: DiscordGateway;
  expiredRows: ExpiredRows;
  outlookNotifications: OutlookNotifications;
  outlookSubscriptions: OutlookSubscriptions;
  /** Direct access to the test database. */
  db: pg.Pool;
  /** Empties the database. */
  reset(): Promise<void>;
  close(): Promise<void>;
  /** A user and an enabled workflow with its trigger, stored directly. */
  workflow(
    definition: WorkflowFixture,
    options?: { enabled?: boolean },
  ): Promise<string>;
  /**
   * Connects the owner of `workflowId` to the service, with an access token valid for an
   * hour, stored encrypted as the API does.
   */
  connect(
    workflowId: string,
    serviceId: string,
    accessToken: string,
    options?: { status?: 'active' | 'needs_reauth' },
  ): Promise<void>;
  /** A pending run of `workflowId`. */
  pendingRun(
    workflowId: string,
    payload?: Record<string, unknown>,
  ): Promise<string>;
}

export type WorkflowFixture = {
  nodes: ({ id: string; type: string } & Record<string, unknown>)[];
  edges: { from: string; to: string; branch?: string }[];
};

/**
 * The worker's services on the test database, without the scheduler: tests call each
 * round themselves. Connectors are the real ones; tests replace `fetch`.
 */
export async function createTestWorker(
  options: { concurrency?: number; nodeTimeoutMs?: number } = {},
): Promise<TestWorker> {
  const url = process.env.DATABASE_URL!;
  const module = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        validate: validateEnv,
      }),
      DatabaseModule.forRoot({ url }),
      ConnectorsModule,
      OAuthModule,
      EventsModule,
    ],
    providers: [
      RunQueue,
      RunExecutor,
      TriggerPoller,
      DiscordCommandSync,
      DiscordGateway,
      ExpiredRows,
      OutlookNotifications,
      OutlookSubscriptions,
      PushNotificationQueue,
      {
        provide: RUN_EXECUTOR_OPTIONS,
        useValue: { ...options, concurrency: options.concurrency ?? 4 },
      },
    ],
  }).compile();
  module.useLogger(['error']);
  await module.init();

  const db = new pg.Pool({ connectionString: url });
  let users = 0;

  return {
    module,
    queue: module.get(RunQueue),
    executor: module.get(RunExecutor),
    poller: module.get(TriggerPoller),
    dispatcher: module.get(EventDispatcher),
    commandSync: module.get(DiscordCommandSync),
    gateway: module.get(DiscordGateway),
    expiredRows: module.get(ExpiredRows),
    outlookNotifications: module.get(OutlookNotifications),
    outlookSubscriptions: module.get(OutlookSubscriptions),
    db,
    async reset() {
      await db.query('TRUNCATE users CASCADE');
    },
    async close() {
      await module.close();
      await db.end();
    },
    async workflow(definition, { enabled = true } = {}) {
      const { rows: user } = await db.query<{ id: string }>(
        'INSERT INTO users (email) VALUES ($1) RETURNING id',
        [`user${++users}@example.com`],
      );
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO workflows (user_id, name, enabled, definition)
         VALUES ($1, 'Test', $2, $3) RETURNING id`,
        [user[0].id, enabled, JSON.stringify(definition)],
      );
      const trigger = definition.nodes.find((node) => node.type === 'trigger')!;
      await db.query(
        `INSERT INTO workflow_triggers (workflow_id, service_id, action_id, params)
         VALUES ($1, $2, $3, $4)`,
        [
          rows[0].id,
          trigger.service,
          trigger.action,
          JSON.stringify(trigger.params ?? {}),
        ],
      );
      return rows[0].id;
    },
    async connect(
      workflowId,
      serviceId,
      accessToken,
      { status = 'active' } = {},
    ) {
      const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY!, 'base64');
      await db.query(
        `INSERT INTO connections
           (id, user_id, service_id, account_label, access_token_enc, key_id,
            access_expires_at, status)
         SELECT $1, user_id, $2, 'me@example.com', $3, $4, now() + interval '1 hour', $5
         FROM workflows WHERE id = $6`,
        [
          randomUUID(),
          serviceId,
          encrypt(accessToken, key),
          TOKEN_KEY_ID,
          status,
          workflowId,
        ],
      );
    },
    async pendingRun(workflowId, payload = {}) {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO runs (workflow_id, trigger_payload) VALUES ($1, $2) RETURNING id`,
        [workflowId, JSON.stringify(payload)],
      );
      return rows[0].id;
    },
  };
}
