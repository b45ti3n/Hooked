import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';

export const connections = pgTable(
  'connections',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    serviceId: text('service_id').notNull(),
    accountLabel: text('account_label'),
    accessTokenEnc: text('access_token_enc').notNull(),
    refreshTokenEnc: text('refresh_token_enc'),
    keyId: text('key_id').notNull(),
    accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** The latest consent: set again each time the user connects the service. */
    connectedAt: timestamp('connected_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      'connections_status_check',
      sql`${t.status} IN ('active', 'needs_reauth', 'revoked')`,
    ),
    unique('connections_user_service_key').on(t.userId, t.serviceId),
    index('connections_key_idx').on(t.keyId),
  ],
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    serviceId: text('service_id').notNull(),
    connectionId: uuid('connection_id').references(() => connections.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [unique('subscriptions_user_service_key').on(t.userId, t.serviceId)],
);

export const oauthFlows = pgTable(
  'oauth_flows',
  {
    stateHash: text('state_hash').primaryKey(),
    purpose: text('purpose').notNull(),
    provider: text('provider').notNull(),
    /** The service a `connect` flow connects; null for a sign-in. Its callback must match. */
    serviceId: text('service_id'),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    client: text('client').notNull(),
    nonce: text('nonce'),
    codeVerifierEnc: text('code_verifier_enc'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    check(
      'oauth_flows_purpose_check',
      sql`${t.purpose} IN ('login', 'connect')`,
    ),
    check('oauth_flows_client_check', sql`${t.client} IN ('web', 'mobile')`),
    check(
      'oauth_flows_service_check',
      sql`(${t.purpose} = 'connect') = (${t.serviceId} IS NOT NULL)`,
    ),
    index('oauth_flows_expires_idx').on(t.expiresAt),
  ],
);

/**
 * A subscription Hooked holds at a service so that it pushes the events of a connection's
 * account (a Microsoft Graph subscription on an Outlook Inbox, later a Google Calendar
 * channel, a Gmail watch…). Each service's worker code creates, renews and ends its own rows,
 * keeping them only while the owner has an enabled workflow that needs them. Deleting the
 * connection deletes them: the service's late notifications then find no row, and are
 * ignored until it ends the subscription.
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    serviceId: text('service_id').notNull(),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** What is watched, in the service's terms (`me/mailFolders('inbox')/messages`). */
    resource: text('resource').notNull(),
    /** The service's id of the subscription, which its notifications name. */
    externalId: text('external_id').notNull(),
    /**
     * SHA-256 (hex) of the secret the service sends back with each notification (Graph's
     * `clientState`): a notification without it isn't the service's. Null when the service
     * authenticates its notifications another way.
     */
    secretHash: text('secret_hash'),
    /**
     * Where reading the account's changes resumes, for services whose notifications only say
     * "something changed" (a Gmail history id, a Calendar sync token). Null for Outlook.
     */
    cursor: jsonb('cursor'),
    /** When the service ends it; set to now to have the worker renew it at once. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique('push_subscriptions_external_key').on(t.serviceId, t.externalId),
    unique('push_subscriptions_resource_key').on(t.connectionId, t.resource),
    index('push_subscriptions_service_expires_idx').on(
      t.serviceId,
      t.expiresAt,
    ),
  ],
);
