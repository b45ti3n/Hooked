/** What a reaction gets besides its params. */
export interface ReactionContext {
  /**
   * A working access token of the workflow owner's connection to the service. Only
   * connectors with `auth` call it. Throws when the service is not connected.
   */
  accessToken(): Promise<string>;
  /**
   * Aborted when the node times out. Pass it to every request (`fetch(url, { signal })`):
   * a request still waiting is cancelled, so the reaction doesn't act in the service after
   * its node failed.
   */
  signal: AbortSignal;
}

export type ReactionHandler = (
  params: Record<string, unknown>,
  context: ReactionContext,
) => Promise<Record<string, unknown>>;

/** One occurrence of an Action: `key` identifies it, so it never starts a run twice. */
export interface TriggerEvent {
  key: string;
  payload: Record<string, unknown>;
}

/**
 * Detects an Action by polling. Gets the trigger's `params` and the `cursor` it returned
 * last time (`null` on the first poll after the trigger was enabled or changed), and
 * returns the new events with the cursor to keep.
 */
export type ActionPoller = (
  params: Record<string, unknown>,
  cursor: unknown,
  now: Date,
) => Promise<{ events: TriggerEvent[]; cursor: unknown }>;

/**
 * An event the service pushed (a Discord Gateway dispatch, a GitHub webhook, an Outlook
 * change notification…), turned into a flat shape by its connector. `scope` routes it (see
 * `PushSource`): for a `param` source it only reaches the workflows whose trigger has
 * `params[scopeParam]` equal to it, case ignored (a Discord server id, a GitHub repository),
 * and the connector gives it in lower case; for an `owner` source it is the id of the
 * Hooked user whose account the event comes from, set by whoever read the event.
 */
export interface PushEvent {
  /** What happened, such as `message_create`. Listeners subscribe to types. */
  type: string;
  /** Unique for this occurrence, stable when the service delivers it again. */
  key: string;
  scope: string;
  data: Record<string, unknown>;
}

/**
 * Detects an Action from pushed events, with no polling. Gets the trigger's `params` and
 * an event of one of its `events` types; returns the trigger event, or `null` when the
 * event doesn't match the trigger's filters.
 */
export interface ActionListener {
  events: readonly string[];
  /**
   * The access to the scope the owner needs, passed to `PushSource.canWatch`: what it means
   * is the service's (GitHub: `write`, `admin`). Absent for the service's default. Only
   * meaningful for a `param` source: an `owner` source checks nothing.
   */
  access?: string;
  match(params: Record<string, unknown>, event: PushEvent): TriggerEvent | null;
}

/** What a check made with the workflow owner's connection gets. */
export interface OwnerContext {
  /** A working access token of the owner's connection, as for a reaction. */
  accessToken(): Promise<string>;
  signal: AbortSignal;
}

/**
 * How a service's pushed events reach the workflows allowed to see them.
 *
 * - `param`: a shared scope (a Discord server, a GitHub repository), named by a trigger
 *   param. Anyone could name it, so the owner's access is checked with `canWatch`.
 * - `owner`: the owner's own account (an Outlook mailbox). `PushEvent.scope` is the owner's
 *   user id: the event was read with their own token, so there is nothing to name and
 *   nothing to check.
 */
export type PushSource =
  | {
      kind: 'param';
      /** The trigger param compared with `PushEvent.scope`. */
      scopeParam: string;
      /**
       * Whether the owner may watch `scope`, with the `access` an Action needs (its
       * listener's, `undefined` for the default): without it, anyone could read the events of
       * a scope by naming it in a trigger.
       */
      canWatch(
        scope: string,
        context: OwnerContext,
        access?: string,
      ): Promise<boolean>;
    }
  | { kind: 'owner' };

/** One choice for a param that names something in the user's account. */
export interface Option {
  value: string;
  label: string;
}

/**
 * The choices of an `x-options` param, read with the owner's connection. `query` holds
 * the sibling params the catalogue names in `x-options-params` (a server id…).
 */
export type OptionsProvider = (
  query: Record<string, string>,
  context: OwnerContext,
) => Promise<Option[]>;

/** How the user connects a service with OAuth 2.0. */
export interface ConnectorAuth {
  /** Who issues the tokens: an id of `@app/oauth`'s providers. */
  provider: 'google' | 'discord' | 'github' | 'microsoft';
  /**
   * What the Actions and REActions need. The connection is refused without all of them.
   * Empty for a GitHub App, whose permissions are set on the App, not asked for.
   */
  scopes: string[];
}

export type Connector = {
  serviceId: string;
  /** Present when the user must connect the service; absent when it needs no account. */
  auth?: ConnectorAuth;
  /** One poller per polled Action id: `{ schedule: ... }`. */
  actions?: Record<string, ActionPoller>;
  /** One listener per pushed Action id (catalogue `detection: 'webhook'`). */
  listeners?: Record<string, ActionListener>;
  /** Present exactly when `listeners` is. */
  push?: PushSource;
  /** One provider per `x-options` id of the catalogue: `{ channels: ... }`. */
  options?: Record<string, OptionsProvider>;
  reactions: Record<string, ReactionHandler>;
};

/** Secrets of the Hooked app itself (not of a user), read from the environment. */
export interface ConnectorSecrets {
  /** Token of the Hooked Discord bot. Without it, Discord nodes fail. */
  discordBotToken?: string;
}

/** An options provider got a query it can't use (a missing or malformed server id…). */
export class OptionsQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OptionsQueryError';
  }
}

/** The workflow owner lacks a permission the service requires (Manage Server…). */
export class PermissionDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionDeniedError';
  }
}
