import type { PushEvent } from '../connector.types.js';
import type { VoiceStates } from './voice-states.js';

/**
 * Turns the Gateway's dispatches into flat `PushEvent`s, scoped by server. Each event's
 * `data` holds the outputs of the Actions that listen to it.
 *
 * Keys come from Discord ids where they exist, so the same occurrence always has the same
 * key. Reactions, departures and voice moves have no id: their key is the session and
 * sequence number of the dispatch, which a resumed session replays unchanged. Either way,
 * `hook_events` drops a dispatch received twice.
 */

/** What the Gateway connection knows besides the dispatch. */
export interface GatewayContext {
  sessionId: string;
  /** Sequence number of the dispatch in the session. */
  seq: number;
  /** The Hooked bot's own user: its messages and reactions start nothing, so no loops. */
  botUserId: string;
  voice: VoiceStates;
}

/** The types of `PushEvent` Discord produces, which the listeners subscribe to. */
export const DISCORD_EVENTS = {
  messageCreate: 'message_create',
  messageUpdate: 'message_update',
  messageDelete: 'message_delete',
  reactionAdd: 'reaction_add',
  reactionRemove: 'reaction_remove',
  memberAdd: 'member_add',
  memberRemove: 'member_remove',
  slashCommand: 'slash_command',
  buttonClick: 'button_click',
  voiceJoin: 'voice_join',
  voiceLeave: 'voice_leave',
} as const;

interface User {
  id: string;
  username: string;
  global_name?: string | null;
  bot?: boolean;
}

interface Message {
  id: string;
  channel_id: string;
  guild_id?: string;
  author?: User;
  content?: string;
  timestamp?: string;
  edited_timestamp?: string | null;
  webhook_id?: string;
}

interface Emoji {
  id: string | null;
  name: string | null;
}

/** How Discord shows a user: their display name, else their username. */
function nameOf(user: User | undefined): string {
  return user?.global_name ?? user?.username ?? '';
}

/** A custom emoji as `name:id`, a Unicode one as itself: as `add_reaction` takes it. */
export function emojiOf(emoji: Emoji): string {
  return emoji.id ? `${emoji.name ?? ''}:${emoji.id}` : (emoji.name ?? '');
}

function messageData(message: Message, guildId: string) {
  return {
    messageId: message.id,
    channelId: message.channel_id,
    guildId,
    authorId: message.author?.id ?? '',
    authorName: nameOf(message.author),
    authorIsBot:
      message.author?.bot === true || message.webhook_id !== undefined,
    content: message.content ?? '',
    createdAt: message.timestamp ?? '',
    messageUrl: `https://discord.com/channels/${guildId}/${message.channel_id}/${message.id}`,
  };
}

/**
 * The events of one dispatch: none for a dispatch no Action listens to, or outside a
 * server, two for a member moving between voice channels.
 */
export function toPushEvents(
  type: string,
  raw: unknown,
  context: GatewayContext,
): PushEvent[] {
  const gatewayKey = `gw:${context.sessionId}:${context.seq}`;
  switch (type) {
    case 'MESSAGE_CREATE':
    case 'MESSAGE_UPDATE': {
      const message = raw as Message;
      if (!message.guild_id || !message.author) return [];
      if (message.author.id === context.botUserId) return [];
      const data = messageData(message, message.guild_id);
      if (type === 'MESSAGE_CREATE') {
        return [
          {
            type: DISCORD_EVENTS.messageCreate,
            key: `message:${message.id}`,
            scope: message.guild_id,
            data,
          },
        ];
      }
      // Discord also sends an update when a link preview is added: not an edit.
      if (!message.edited_timestamp) return [];
      return [
        {
          type: DISCORD_EVENTS.messageUpdate,
          key: `edit:${message.id}:${message.edited_timestamp}`,
          scope: message.guild_id,
          data: { ...data, editedAt: message.edited_timestamp },
        },
      ];
    }

    case 'MESSAGE_DELETE': {
      const deleted = raw as {
        id: string;
        channel_id: string;
        guild_id?: string;
      };
      if (!deleted.guild_id) return [];
      return [
        {
          type: DISCORD_EVENTS.messageDelete,
          key: `delete:${deleted.id}`,
          scope: deleted.guild_id,
          data: {
            messageId: deleted.id,
            channelId: deleted.channel_id,
            guildId: deleted.guild_id,
          },
        },
      ];
    }

    case 'MESSAGE_REACTION_ADD':
    case 'MESSAGE_REACTION_REMOVE': {
      const reaction = raw as {
        user_id: string;
        channel_id: string;
        message_id: string;
        guild_id?: string;
        emoji: Emoji;
      };
      if (!reaction.guild_id || reaction.user_id === context.botUserId)
        return [];
      return [
        {
          type:
            type === 'MESSAGE_REACTION_ADD'
              ? DISCORD_EVENTS.reactionAdd
              : DISCORD_EVENTS.reactionRemove,
          key: gatewayKey,
          scope: reaction.guild_id,
          data: {
            messageId: reaction.message_id,
            channelId: reaction.channel_id,
            guildId: reaction.guild_id,
            userId: reaction.user_id,
            emoji: emojiOf(reaction.emoji),
          },
        },
      ];
    }

    case 'GUILD_MEMBER_ADD':
    case 'GUILD_MEMBER_REMOVE': {
      const member = raw as {
        guild_id: string;
        user: User;
        joined_at?: string;
      };
      if (member.user.id === context.botUserId) return [];
      const added = type === 'GUILD_MEMBER_ADD';
      return [
        {
          type: added ? DISCORD_EVENTS.memberAdd : DISCORD_EVENTS.memberRemove,
          key: added
            ? `join:${member.user.id}:${member.joined_at ?? context.seq}`
            : gatewayKey,
          scope: member.guild_id,
          data: {
            guildId: member.guild_id,
            userId: member.user.id,
            username: nameOf(member.user),
            isBot: member.user.bot === true,
            at: (added && member.joined_at) || new Date().toISOString(),
          },
        },
      ];
    }

    case 'INTERACTION_CREATE':
      return interactionEvents(raw);

    case 'VOICE_STATE_UPDATE': {
      const state = raw as {
        guild_id?: string;
        channel_id: string | null;
        user_id: string;
        member?: { user?: User };
      };
      if (!state.guild_id) return [];
      const previous = context.voice.move(
        state.guild_id,
        state.user_id,
        state.channel_id,
      );
      // Muting, deafening, streaming: same channel, nothing to start.
      if (previous === state.channel_id) return [];
      if (state.user_id === context.botUserId) return [];
      const base = {
        guildId: state.guild_id,
        userId: state.user_id,
        username: nameOf(state.member?.user),
      };
      const events: PushEvent[] = [];
      if (previous) {
        events.push({
          type: DISCORD_EVENTS.voiceLeave,
          key: `${gatewayKey}:left`,
          scope: state.guild_id,
          data: { ...base, channelId: previous },
        });
      }
      if (state.channel_id) {
        events.push({
          type: DISCORD_EVENTS.voiceJoin,
          key: `${gatewayKey}:joined`,
          scope: state.guild_id,
          data: { ...base, channelId: state.channel_id },
        });
      }
      return events;
    }

    case 'GUILD_CREATE': {
      const guild = raw as {
        id: string;
        voice_states?: { user_id: string; channel_id: string | null }[];
      };
      context.voice.seed(guild.id, guild.voice_states ?? []);
      return [];
    }

    case 'GUILD_DELETE':
      context.voice.forget((raw as { id: string }).id);
      return [];

    default:
      return [];
  }
}

/** A slash command (2) or a button (3, component type 2) used in a server. */
function interactionEvents(raw: unknown): PushEvent[] {
  const interaction = raw as {
    id: string;
    type: number;
    guild_id?: string;
    channel_id?: string;
    member?: { user?: User };
    data?: {
      name?: string;
      custom_id?: string;
      component_type?: number;
      options?: { name: string; value?: unknown }[];
    };
    message?: { id: string };
  };
  if (!interaction.guild_id) return [];
  const user = interaction.member?.user;
  const base = {
    interactionId: interaction.id,
    guildId: interaction.guild_id,
    channelId: interaction.channel_id ?? '',
    userId: user?.id ?? '',
    username: nameOf(user),
  };
  if (interaction.type === 2 && interaction.data?.name) {
    const text = interaction.data.options?.find(
      (o) => o.name === 'text',
    )?.value;
    return [
      {
        type: DISCORD_EVENTS.slashCommand,
        key: `interaction:${interaction.id}`,
        scope: interaction.guild_id,
        data: {
          ...base,
          command: interaction.data.name,
          text: typeof text === 'string' ? text : '',
        },
      },
    ];
  }
  if (
    interaction.type === 3 &&
    interaction.data?.component_type === 2 &&
    interaction.data.custom_id
  ) {
    return [
      {
        type: DISCORD_EVENTS.buttonClick,
        key: `interaction:${interaction.id}`,
        scope: interaction.guild_id,
        data: {
          ...base,
          messageId: interaction.message?.id ?? '',
          buttonId: interaction.data.custom_id,
        },
      },
    ];
  }
  return [];
}
