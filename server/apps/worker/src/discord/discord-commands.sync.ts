import {
  overwriteGuildCommands,
  SLASH_COMMAND_NAME,
  type SlashCommand,
} from '@app/connectors';
import {
  DATABASE,
  type Database,
  workflows,
  workflowTriggers,
} from '@app/database';
import { EventDispatcher } from '@app/events';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { and, eq } from 'drizzle-orm';
import type { WorkerEnv } from '../config/env.js';

export const COMMAND_SYNC_INTERVAL_MS = 60_000;
const DISCORD_TIMEOUT_MS = 10_000;

/**
 * Declares the slash commands of each server the bot is in: the `command` of every
 * enabled `slash_command` workflow of that server, whose owner manages it. Runs when the
 * Gateway is ready, then every minute; it reads the database only, and calls Discord only
 * for a server whose commands changed since they were last declared.
 */
@Injectable()
export class DiscordCommandSync {
  private readonly logger = new Logger(DiscordCommandSync.name);
  private readonly botToken: string;
  /** Set while this worker holds the Gateway connection. */
  private applicationId?: string;
  private readonly guilds = new Set<string>();
  /** What was last declared in each server, to call Discord only on a change. */
  private readonly declared = new Map<string, string>();
  private running?: Promise<void>;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly dispatcher: EventDispatcher,
    config: ConfigService<WorkerEnv, true>,
  ) {
    this.botToken = config.get('DISCORD_BOT_TOKEN', { infer: true });
  }

  /** The Gateway is ready: the bot's application, and the servers it is in. */
  start(applicationId: string, guildIds: Iterable<string>): void {
    this.applicationId = applicationId;
    this.guilds.clear();
    this.declared.clear();
    for (const id of guildIds) this.guilds.add(id);
  }

  stop(): void {
    this.applicationId = undefined;
  }

  addGuild(guildId: string): void {
    this.guilds.add(guildId);
  }

  removeGuild(guildId: string): void {
    this.guilds.delete(guildId);
    this.declared.delete(guildId);
  }

  @Interval(COMMAND_SYNC_INTERVAL_MS)
  onInterval(): Promise<void> {
    return this.sync();
  }

  /** One round. A call made while a round is going on joins it. */
  sync(): Promise<void> {
    this.running ??= this.syncOnce()
      .catch((error: unknown) => {
        this.logger.error(
          `Declaring the slash commands failed: ${String(error)}`,
        );
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async syncOnce(): Promise<void> {
    const applicationId = this.applicationId;
    if (!applicationId) return;

    const wanted = await this.wantedCommands();
    for (const guildId of this.guilds) {
      const commands = [...(wanted.get(guildId)?.values() ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      const fingerprint = JSON.stringify(commands);
      if (this.declared.get(guildId) === fingerprint) continue;
      try {
        await overwriteGuildCommands(
          this.botToken,
          applicationId,
          guildId,
          commands,
          AbortSignal.timeout(DISCORD_TIMEOUT_MS),
        );
        this.declared.set(guildId, fingerprint);
      } catch (error) {
        // Tried again on the next round.
        this.logger.warn(
          `Declaring the slash commands of server ${guildId} failed: ${String(error)}`,
        );
      }
    }
  }

  /** Server id → command name → command. The first workflow to name a command wins. */
  private async wantedCommands(): Promise<
    Map<string, Map<string, SlashCommand>>
  > {
    const rows = await this.db
      .select({ userId: workflows.userId, params: workflowTriggers.params })
      .from(workflowTriggers)
      .innerJoin(workflows, eq(workflows.id, workflowTriggers.workflowId))
      .where(
        and(
          eq(workflows.enabled, true),
          eq(workflowTriggers.serviceId, 'discord'),
          eq(workflowTriggers.actionId, 'slash_command'),
        ),
      )
      .orderBy(workflows.createdAt);

    const wanted = new Map<string, Map<string, SlashCommand>>();
    for (const row of rows) {
      const params = row.params as Record<string, unknown>;
      const { guildId, command, description } = params;
      if (typeof guildId !== 'string' || !this.guilds.has(guildId)) continue;
      if (typeof command !== 'string') continue;
      const name = command.trim().toLowerCase();
      if (!SLASH_COMMAND_NAME.test(name)) continue;
      // Only in a server the owner manages: no adding commands to someone else's.
      if (!(await this.dispatcher.canWatch(row.userId, 'discord', guildId))) {
        continue;
      }
      const commands = wanted.get(guildId) ?? new Map<string, SlashCommand>();
      wanted.set(guildId, commands);
      if (!commands.has(name)) {
        commands.set(name, {
          name,
          description:
            typeof description === 'string' ? description.trim() : '',
        });
      }
    }
    return wanted;
  }
}
