import type { Connector } from '../connector.types.js';
import { discordListeners } from './discord.actions.js';
import { can, ownerGuilds } from './discord.permissions.js';
import { discordOptions } from './discord.options.js';
import { discordReactions } from './discord.reactions.js';
import { PermissionFlagsBits } from 'discord-api-types/v10';

/**
 * Discord, through the Hooked bot. The user connects Discord with OAuth, which also adds the
 * bot to a server they manage. The Actions are pushed by the Gateway (the worker's
 * `DiscordGateway`), never polled; the REActions call the REST API as the bot.
 *
 * Every Action and REAction is limited to the servers the workflow's owner manages, as
 * their own token says: the bot is shared, so it is in other users' servers too.
 */

/** Read with the owner's token: their servers and their permissions in each. */
export const DISCORD_SCOPES = ['guilds'];

export function createDiscordConnector({
  botToken,
}: {
  botToken?: string;
}): Connector {
  return {
    serviceId: 'discord',
    auth: { provider: 'discord', scopes: DISCORD_SCOPES },
    listeners: discordListeners,
    push: {
      kind: 'param',
      scopeParam: 'guildId',
      canWatch: async (guildId, context) =>
        can(
          (await ownerGuilds(context)).get(guildId),
          PermissionFlagsBits.ManageGuild,
        ),
    },
    options: discordOptions(botToken),
    reactions: discordReactions(botToken),
  };
}
