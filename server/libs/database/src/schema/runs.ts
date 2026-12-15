import { sql } from 'drizzle-orm';
import {
  bigserial,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { connections } from './connections.js';
import { workflows } from './workflows.js';

export const hookState = pgTable('hook_state', {
  workflowId: uuid('workflow_id')
    .primaryKey()
    .references(() => workflows.id, { onDelete: 'cascade' }),
  cursor: jsonb('cursor'),
  lastPolledAt: timestamp('last_polled_at', { withTimezone: true }),
});

export const hookEvents = pgTable(
  'hook_events',
  {
    workflowId: uuid('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    eventKey: text('event_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workflowId, t.eventKey] }),
    index('hook_events_created_idx').on(t.createdAt),
  ],
);

export const runs = pgTable(
  'runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workflowId: uuid('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    triggerPayload: jsonb('trigger_payload').notNull(),
    errorNodeId: text('error_node_id'),
    errorMessage: text('error_message'),
    queuedAt: timestamp('queued_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'runs_status_check',
      sql`${t.status} IN ('pending', 'running', 'succeeded', 'failed')`,
    ),
    index('runs_history_idx').on(t.workflowId, t.queuedAt.desc()),
  ],
);

export const nodeRuns = pgTable(
  'node_runs',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    nodeId: text('node_id').notNull(),
    seq: integer('seq').notNull(),
    nodeType: text('node_type').notNull(),
    status: text('status').notNull(),
    input: jsonb('input'),
    output: jsonb('output'),
    error: text('error'),
    /** Null for a skipped node, which never started. */
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.nodeId] }),
    check(
      'node_runs_status_check',
      sql`${t.status} IN ('succeeded', 'failed', 'skipped')`,
    ),
  ],
);

/**
 * Notifications a service pushed to the API that the worker hasn't handled yet: some
 * services want an answer within seconds (Microsoft Graph: 3), while handling one takes a
 * call to the service with the owner's token (reading the email it names). The API only
 * checks and stores them; the worker takes them by service (`PushNotificationQueue`), handles
 * them and deletes the rows. A queue, like `runs`. `payload` is the service's: what the
 * worker needs to handle it (Outlook: `changeType`, `messageId`).
 */
export const pushNotifications = pgTable(
  'push_notifications',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    serviceId: text('service_id').notNull(),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    payload: jsonb('payload').notNull(),
    /** Failed tries so far: the worker gives up after a few. */
    attempts: integer('attempts').notNull().default(0),
    /** Not handled before this time: later after each failure. */
    notBefore: timestamp('not_before', { withTimezone: true })
      .notNull()
      .defaultNow(),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('push_notifications_service_idx').on(t.serviceId, t.notBefore)],
);
