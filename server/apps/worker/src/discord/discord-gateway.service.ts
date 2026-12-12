import {
  answerInteraction,
  DISCORD_EVENTS,
  DISCORD_INTENTS,
  type InteractionAnswer,
  type PushEvent,
  toPushEvents,
  VoiceStates,
} from '@app/connectors';
import { type DispatchMatch, EventDispatcher } from '@app/events';
import { REST } from '@discordjs/rest';
import { WebSocketManager, WebSocketShardEvents } from '@discordjs/ws';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { GatewayDispatchPayload } from 'discord-api-types/v10';
import pg from 'pg';
import type { WorkerEnv } from '../config/env.js';
import { DiscordCommandSync } from './discord-commands.sync.js';

/** Held by the worker connected to the Gateway: one connection for all the workers. */
export const GATEWAY_LOCK_KEY = 7_462_181_903;
/** How often a worker without the Gateway tries to take it, or to connect again. */
export const LEADER_RETRY_MS = 30_000;
/** Discord wants an interaction answered within 3 seconds. */
const INTERACTION_TIMEOUT_MS = 2_500;

const NO_WORKFLOW = 'No workflow handles this command here.';
const STARTED = 'Workflow started.';

/**
 * The Discord Gateway connection: Discord pushes every event of the servers the bot is in,
 * as it happens. Each dispatch becomes `PushEvent`s for the `EventDispatcher`, which starts
 * the runs. Nothing is polled.
 *
 * Only one worker holds the connection, the one holding a PostgreSQL advisory lock: with
 * two, every event would arrive twice (`hook_events` would drop the copies, but each
 * interaction would be answered twice). The lock is held by a connection of its own, so
 * it is released when the worker dies.
 */
@Injectable()
export class DiscordGateway
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(DiscordGateway.name);
  private readonly enabled: boolean;
  private readonly botToken: string;
  private readonly databaseUrl: string;
  private readonly voice = new VoiceStates();
  /** Per shard, the session whose sequence numbers key the events. */
  private readonly sessions = new Map<number, string>();
  private botUserId = '';
  private lock?: pg.Client;
  private manager?: WebSocketManager;
  private retry?: NodeJS.Timeout;
  private stopping = false;
  private attempt?: Promise<void>;

  constructor(
    private readonly dispatcher: EventDispatcher,
    private readonly commands: DiscordCommandSync,
    config: ConfigService<WorkerEnv, true>,
  ) {
    this.enabled = config.get('DISCORD_GATEWAY_ENABLED', { infer: true });
    this.botToken = config.get('DISCORD_BOT_TOKEN', { infer: true });
    this.databaseUrl = config.get('DATABASE_URL', { infer: true });
  }

  onApplicationBootstrap(): void {
    if (!this.enabled) return;
    void this.tryToLead();
    this.retry = setInterval(() => void this.tryToLead(), LEADER_RETRY_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    clearInterval(this.retry);
    await this.attempt;
    await this.disconnect();
    await this.releaseLock();
  }

  /** Takes the lock if free, then connects if not connected yet. */
  private tryToLead(): Promise<void> {
    this.attempt ??= this.lead().finally(() => {
      this.attempt = undefined;
    });
    return this.attempt;
  }

  private async lead(): Promise<void> {
    if (this.stopping) return;
    try {
      if (!this.lock && !(await this.acquireLock())) return;
      if (!this.manager) await this.connect();
    } catch (error) {
      this.logger.error(
        `Connecting to the Discord Gateway failed: ${String(error)}`,
      );
      await this.disconnect();
    }
  }

  private async acquireLock(): Promise<boolean> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    // Losing the lock's connection loses the lock: another worker may take over.
    client.on('error', (error) => {
      this.logger.warn(`Lost the Discord Gateway lock: ${String(error)}`);
      this.lock = undefined;
      void this.disconnect();
    });
    try {
      await client.connect();
      const { rows } = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [GATEWAY_LOCK_KEY],
      );
      if (rows[0]?.locked) {
        this.lock = client;
        return true;
      }
    } catch (error) {
      this.logger.warn(
        `Could not take the Discord Gateway lock: ${String(error)}`,
      );
    }
    await client.end().catch(() => undefined);
    return false;
  }

  private async releaseLock(): Promise<void> {
    const lock = this.lock;
    this.lock = undefined;
    // Ending the connection releases the advisory lock.
    await lock?.end().catch(() => undefined);
  }

  private async connect(): Promise<void> {
    const rest = new REST({ version: '10' }).setToken(this.botToken);
    const manager = new WebSocketManager({
      token: this.botToken,
      intents: DISCORD_INTENTS,
      rest,
    });
    manager.on(WebSocketShardEvents.Ready, (data, shardId) => {
      this.sessions.set(shardId, data.session_id);
      this.botUserId = data.user.id;
      this.commands.start(
        data.application.id,
        data.guilds.map((guild) => guild.id),
      );
      this.logger.log(
        `Connected to the Discord Gateway as ${data.user.username} (shard ${shardId})`,
      );
      void this.commands.sync();
    });
    manager.on(WebSocketShardEvents.Dispatch, (payload, shardId) => {
      this.onDispatch(payload, shardId);
    });
    manager.on(WebSocketShardEvents.Error, (error, shardId) => {
      this.logger.error(
        `Discord Gateway error on shard ${shardId}: ${error.message}`,
      );
    });
    manager.on(WebSocketShardEvents.Closed, (code, shardId) => {
      // 4004: bad token; 4014: a privileged intent is not enabled in the portal.
      this.logger.warn(`Discord Gateway shard ${shardId} closed with ${code}`);
    });
    this.manager = manager;
    await manager.connect();
  }

  private async disconnect(): Promise<void> {
    const manager = this.manager;
    this.manager = undefined;
    this.commands.stop();
    this.sessions.clear();
    await Promise.resolve(manager?.destroy()).catch(() => undefined);
  }

  private onDispatch(payload: GatewayDispatchPayload, shardId: number): void {
    // The bot joins or leaves a server: its slash commands follow.
    if (payload.t === 'GUILD_CREATE') this.commands.addGuild(payload.d.id);
    if (payload.t === 'GUILD_DELETE' && !payload.d.unavailable) {
      this.commands.removeGuild(payload.d.id);
    }
    void this.handle(
      payload.t,
      payload.d,
      payload.s,
      this.sessions.get(shardId) ?? '',
    ).catch((error: unknown) => {
      this.logger.error(
        `Handling Discord ${payload.t} failed: ${String(error)}`,
      );
    });
  }

  /**
   * Turns one dispatch into runs, and answers an interaction. The events are computed at
   * once, in the order the Gateway sends them: the voice states depend on it.
   */
  handle(
    type: string,
    data: unknown,
    seq: number,
    sessionId: string,
  ): Promise<void> {
    const events = toPushEvents(type, data, {
      sessionId,
      seq,
      botUserId: this.botUserId,
      voice: this.voice,
    });
    return this.dispatchAll(events, data);
  }

  private async dispatchAll(events: PushEvent[], data: unknown): Promise<void> {
    for (const event of events) {
      const matches = await this.dispatcher.dispatch('discord', event);
      const answer = interactionAnswer(event, matches);
      if (answer) {
        const { id, token } = data as { id: string; token: string };
        await answerInteraction(
          id,
          token,
          answer,
          AbortSignal.timeout(INTERACTION_TIMEOUT_MS),
        );
      }
    }
  }
}

/**
 * What to answer to an interaction, or nothing. A slash command gets the `replyText` of
 * the first workflow it started; a button, a silent acknowledgement. An interaction
 * delivered again (every match already seen) was already answered.
 */
export function interactionAnswer(
  event: PushEvent,
  matches: DispatchMatch[],
): InteractionAnswer | undefined {
  if (
    event.type !== DISCORD_EVENTS.slashCommand &&
    event.type !== DISCORD_EVENTS.buttonClick
  ) {
    return undefined;
  }
  if (matches.length > 0 && matches.every((match) => !match.queued)) {
    return undefined;
  }
  if (event.type === DISCORD_EVENTS.buttonClick) return { kind: 'acknowledge' };
  const started = matches.find((match) => match.queued);
  if (!started) return { kind: 'ephemeral', content: NO_WORKFLOW };
  const replyText = started.params.replyText;
  return {
    kind: 'ephemeral',
    content:
      typeof replyText === 'string' && replyText.trim() !== ''
        ? replyText
        : STARTED,
  };
}
