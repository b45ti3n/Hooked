import { ChannelType, PermissionFlagsBits } from 'discord-api-types/v10';
import {
  type Option,
  type OptionsProvider,
  OptionsQueryError,
  type OwnerContext,
} from '../connector.types.js';
import { botAuth, discordFetch } from './discord.api.js';
import { assertOwnerCan, can, ownerGuilds } from './discord.permissions.js';

/** Channels a message can be posted to. */
const TEXT_CHANNELS: number[] = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
];
const VOICE_CHANNELS: number[] = [
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
];

/** Every server the bot is in, 200 at a time. */
async function botGuildIds(
  bot: { bot: string },
  signal: AbortSignal,
): Promise<Set<string>> {
  const ids = new Set<string>();
  let after = '0';
  for (;;) {
    const page = await discordFetch<{ id: string }[]>(
      `/users/@me/guilds?limit=200&after=${after}`,
      bot,
      { signal },
    );
    for (const guild of page) ids.add(guild.id);
    if (page.length < 200) return ids;
    after = page[page.length - 1].id;
  }
}

function guildIdOf(query: Record<string, string>): string {
  const guildId = query.guildId;
  if (typeof guildId !== 'string' || !/^\d{1,20}$/.test(guildId)) {
    throw new OptionsQueryError('guildId must be a Discord server id');
  }
  return guildId;
}

/** The channels of the server whose type is one of `types`, in their order in Discord. */
function channelsOf(
  botToken: string | undefined,
  types: number[],
  prefix: string,
): OptionsProvider {
  return async (query, context) => {
    const guildId = guildIdOf(query);
    const bot = botAuth(botToken);
    await assertOwnerCan(context, guildId);
    const channels = await discordFetch<
      { id: string; name: string; type: number; position?: number }[]
    >(`/guilds/${guildId}/channels`, bot, { signal: context.signal });
    return channels
      .filter((channel) => types.includes(channel.type))
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((channel) => ({
        value: channel.id,
        label: `${prefix}${channel.name}`,
      }));
  };
}

/** The choices of the `x-options` params of the Discord Actions and REActions. */
export function discordOptions(
  botToken: string | undefined,
): Record<string, OptionsProvider> {
  return {
    /** Servers the owner manages and the bot is in: where a workflow can act. */
    guilds: async (_query, context: OwnerContext): Promise<Option[]> => {
      const bot = botAuth(botToken);
      const owner = await ownerGuilds(context);
      const withBot = await botGuildIds(bot, context.signal);
      return [...owner.values()]
        .filter(
          (guild) =>
            withBot.has(guild.id) &&
            can(guild, PermissionFlagsBits.ManageGuild),
        )
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((guild) => ({ value: guild.id, label: guild.name }));
    },
    channels: channelsOf(botToken, TEXT_CHANNELS, '#'),
    voice_channels: channelsOf(botToken, VOICE_CHANNELS, '🔊 '),
  };
}
