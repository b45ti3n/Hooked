import { PermissionFlagsBits } from 'discord-api-types/v10';
import type { ReactionContext, ReactionHandler } from '../connector.types.js';
import {
  botAuth,
  DiscordApiError,
  discordFetch,
  optionalReason,
  optionalSnowflake,
  optionalText,
  requiredText,
  toInteger,
  toSnowflake,
} from './discord.api.js';
import { assertOwnerCan } from './discord.permissions.js';

/** The longest timeout Discord allows: 28 days. */
export const MAX_TIMEOUT_MINUTES = 28 * 24 * 60;
/** How far back a ban may delete the member's messages: 7 days. */
export const MAX_BAN_DELETE_HOURS = 7 * 24;

/**
 * Templated text must never ping a whole server: `@everyone` and `@here` stay plain text.
 * Users and roles named in the text are pinged.
 */
const ALLOWED_MENTIONS = { parse: ['users', 'roles'], replied_user: true };

type Params = Record<string, unknown>;

/**
 * Checks that the owner manages the server and that the channel is in it, read with the
 * bot; returns the bot auth. A DM channel, or another server's channel, is refused.
 */
async function channelAccess(
  botToken: string | undefined,
  params: Params,
  context: ReactionContext,
): Promise<{ bot: { bot: string }; channelId: string }> {
  const guildId = toSnowflake('guildId', params.guildId);
  const channelId = toSnowflake('channelId', params.channelId);
  const bot = botAuth(botToken);
  await assertOwnerCan(context, guildId);
  const channel = await discordFetch<{ guild_id?: string }>(
    `/channels/${channelId}`,
    bot,
    { signal: context.signal },
  );
  if (channel.guild_id !== guildId) {
    throw new Error(
      `The channel ${channelId} is not in the Discord server ${guildId}`,
    );
  }
  return { bot, channelId };
}

/** `#RRGGBB` as the integer Discord wants. */
function toColor(value: unknown): number | undefined {
  const color = optionalText('embedColor', value, 7);
  if (color === undefined) return undefined;
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
    throw new Error('embedColor must be a color such as #5865F2');
  }
  return Number.parseInt(color.slice(1), 16);
}

function toUrl(name: string, value: unknown): string | undefined {
  const text = optionalText(name, value, 2048);
  if (text === undefined) return undefined;
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) {
    throw new Error(`${name} must be an http or https URL`);
  }
  return text;
}

/**
 * The body of a new message: text, an embed, a button, or several. One of the text or the
 * embed is required.
 */
function messageBody(
  params: Params,
  { reply }: { reply: boolean },
): Record<string, unknown> {
  const content = optionalText('content', params.content, 2000);
  const embed = {
    title: optionalText('embedTitle', params.embedTitle, 256),
    description: optionalText(
      'embedDescription',
      params.embedDescription,
      4096,
    ),
    url: toUrl('embedUrl', params.embedUrl),
    color: toColor(params.embedColor),
  };
  const hasEmbed = embed.title !== undefined || embed.description !== undefined;
  if (content === undefined && !hasEmbed) {
    throw new Error(
      'A message needs content, or an embed title or description',
    );
  }

  const body: Record<string, unknown> = { allowed_mentions: ALLOWED_MENTIONS };
  if (content !== undefined) body.content = content;
  if (hasEmbed) body.embeds = [embed];

  const label = optionalText('buttonLabel', params.buttonLabel, 80);
  const buttonId = optionalText('buttonId', params.buttonId, 100);
  if ((label === undefined) !== (buttonId === undefined)) {
    throw new Error('buttonLabel and buttonId go together');
  }
  if (label !== undefined) {
    // An action row (1) holding one primary (1) button (2).
    body.components = [
      {
        type: 1,
        components: [{ type: 2, style: 1, label, custom_id: buttonId }],
      },
    ];
  }

  if (reply) {
    const replyTo = optionalSnowflake(
      'replyToMessageId',
      params.replyToMessageId,
    );
    if (replyTo !== undefined) {
      body.message_reference = {
        message_id: replyTo,
        // A reply to a deleted message still goes out, as a plain message.
        fail_if_not_exists: false,
      };
    }
  }
  return body;
}

/**
 * An emoji as the reaction path wants it: a Unicode emoji as is, a custom one as
 * `name:id`. `<:name:id>` and `<a:name:id>`, as Discord writes them in messages, work too.
 */
export function toEmoji(value: unknown): string {
  const emoji = requiredText('emoji', value, 100).trim();
  const custom = /^<?a?:?([\w~]{1,32}):(\d{1,20})>?$/.exec(emoji);
  if (custom) return `${custom[1]}:${custom[2]}`;
  if (/[\s:/?#<>]/.test(emoji) || emoji.length > 32) {
    throw new Error('emoji must be a Unicode emoji or a custom one as name:id');
  }
  return emoji;
}

/** Throws a clear error when the member is not in the server, else lets Discord's through. */
async function assertMember(
  bot: { bot: string },
  guildId: string,
  userId: string,
  signal: AbortSignal,
): Promise<void> {
  try {
    await discordFetch(`/guilds/${guildId}/members/${userId}`, bot, { signal });
  } catch (error) {
    if (error instanceof DiscordApiError && error.status === 404) {
      throw new Error(
        `The user ${userId} is not a member of the Discord server ${guildId}`,
      );
    }
    throw error;
  }
}

/** The REActions, all acting as the Hooked bot, where the workflow owner may. */
export function discordReactions(
  botToken: string | undefined,
): Record<string, ReactionHandler> {
  return {
    /** A message, an embed, or a reply, in a channel. */
    send_message: async (params, context) => {
      const body = messageBody(params, { reply: true });
      const { bot, channelId } = await channelAccess(botToken, params, context);
      const message = await discordFetch<{ id: string }>(
        `/channels/${channelId}/messages`,
        bot,
        { method: 'POST', body, signal: context.signal },
      );
      return { messageId: message.id, channelId };
    },

    /** A direct message to a member of a server the owner manages. */
    send_dm: async (params, context) => {
      const guildId = toSnowflake('guildId', params.guildId);
      const userId = toSnowflake('userId', params.userId);
      const body = messageBody(params, { reply: false });
      const bot = botAuth(botToken);
      await assertOwnerCan(context, guildId);
      await assertMember(bot, guildId, userId, context.signal);
      const channel = await discordFetch<{ id: string }>(
        '/users/@me/channels',
        bot,
        {
          method: 'POST',
          body: { recipient_id: userId },
          signal: context.signal,
        },
      );
      const message = await discordFetch<{ id: string }>(
        `/channels/${channel.id}/messages`,
        bot,
        { method: 'POST', body, signal: context.signal },
      );
      return { messageId: message.id, channelId: channel.id };
    },

    /** Replaces the text of a message the bot sent. */
    edit_message: async (params, context) => {
      const messageId = toSnowflake('messageId', params.messageId);
      const content = requiredText('content', params.content, 2000);
      const { bot, channelId } = await channelAccess(botToken, params, context);
      const message = await discordFetch<{ id: string }>(
        `/channels/${channelId}/messages/${messageId}`,
        bot,
        {
          method: 'PATCH',
          body: { content, allowed_mentions: ALLOWED_MENTIONS },
          signal: context.signal,
        },
      );
      return { messageId: message.id };
    },

    delete_message: async (params, context) => {
      const messageId = toSnowflake('messageId', params.messageId);
      const reason = optionalReason(params.reason);
      const { bot, channelId } = await channelAccess(botToken, params, context);
      await discordFetch(`/channels/${channelId}/messages/${messageId}`, bot, {
        method: 'DELETE',
        reason,
        signal: context.signal,
      });
      return { messageId };
    },

    pin_message: async (params, context) => {
      const messageId = toSnowflake('messageId', params.messageId);
      const reason = optionalReason(params.reason);
      const { bot, channelId } = await channelAccess(botToken, params, context);
      await discordFetch(
        `/channels/${channelId}/messages/pins/${messageId}`,
        bot,
        {
          method: 'PUT',
          reason,
          signal: context.signal,
        },
      );
      return { messageId };
    },

    add_reaction: async (params, context) => {
      const messageId = toSnowflake('messageId', params.messageId);
      const emoji = encodeURIComponent(toEmoji(params.emoji));
      const { bot, channelId } = await channelAccess(botToken, params, context);
      await discordFetch(
        `/channels/${channelId}/messages/${messageId}/reactions/${emoji}/@me`,
        bot,
        { method: 'PUT', signal: context.signal },
      );
      return { messageId };
    },

    kick_member: async (params, context) => {
      const guildId = toSnowflake('guildId', params.guildId);
      const userId = toSnowflake('userId', params.userId);
      const reason = optionalReason(params.reason);
      const bot = botAuth(botToken);
      await assertOwnerCan(context, guildId, PermissionFlagsBits.KickMembers);
      await discordFetch(`/guilds/${guildId}/members/${userId}`, bot, {
        method: 'DELETE',
        reason,
        signal: context.signal,
      });
      return { userId };
    },

    ban_member: async (params, context) => {
      const guildId = toSnowflake('guildId', params.guildId);
      const userId = toSnowflake('userId', params.userId);
      const reason = optionalReason(params.reason);
      const hours =
        params.deleteMessageHours === undefined ||
        params.deleteMessageHours === ''
          ? 0
          : toInteger('deleteMessageHours', params.deleteMessageHours, {
              min: 0,
              max: MAX_BAN_DELETE_HOURS,
            });
      const bot = botAuth(botToken);
      await assertOwnerCan(context, guildId, PermissionFlagsBits.BanMembers);
      await discordFetch(`/guilds/${guildId}/bans/${userId}`, bot, {
        method: 'PUT',
        body: { delete_message_seconds: hours * 3600 },
        reason,
        signal: context.signal,
      });
      return { userId };
    },

    /** Stops the member from talking for `minutes`. */
    timeout_member: async (params, context) => {
      const guildId = toSnowflake('guildId', params.guildId);
      const userId = toSnowflake('userId', params.userId);
      const minutes = toInteger('minutes', params.minutes, {
        min: 1,
        max: MAX_TIMEOUT_MINUTES,
      });
      const reason = optionalReason(params.reason);
      const bot = botAuth(botToken);
      await assertOwnerCan(
        context,
        guildId,
        PermissionFlagsBits.ModerateMembers,
      );
      const until = new Date(Date.now() + minutes * 60_000).toISOString();
      await discordFetch(`/guilds/${guildId}/members/${userId}`, bot, {
        method: 'PATCH',
        body: { communication_disabled_until: until },
        reason,
        signal: context.signal,
      });
      return { userId, until };
    },
  };
}
