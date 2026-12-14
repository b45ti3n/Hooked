import { MAX_BAN_DELETE_HOURS, MAX_TIMEOUT_MINUTES } from '@app/connectors';
import { DISCORD_ICON } from '../catalog.icons.js';
import type {
  ActionDefinition,
  ReactionDefinition,
  ServiceDefinition,
} from '../catalog.types.js';

/**
 * Discord, through the Hooked bot (`libs/connectors/src/discord`). Ids are plain strings,
 * without a pattern, so a template (`{{ trigger.channelId }}`) fits; the connector refuses
 * any value that isn't a Discord id. The trigger params are never templated: those have
 * patterns.
 */

const SNOWFLAKE = '^[0-9]{1,20}$';

const guild = {
  type: 'string',
  title: 'Server',
  'x-options': 'guilds',
};
const channel = (title: string) => ({
  type: 'string',
  title,
  'x-options': 'channels',
  'x-options-params': ['guildId'],
});
const voiceChannel = (title: string) => ({
  type: 'string',
  title,
  'x-options': 'voice_channels',
  'x-options-params': ['guildId'],
});
/** A filter of a trigger: an id, or empty for any. */
const idFilter = (title: string, base: object = { type: 'string' }) => ({
  ...base,
  title,
  description: 'Leave empty for any',
  pattern: `^$|${SNOWFLAKE}`,
});
const triggerGuild = { ...guild, pattern: SNOWFLAKE };

const out = (type: string, description: string, format?: string) => ({
  type,
  description,
  ...(format ? { format } : {}),
});

const messageOutputs = {
  messageId: out('string', 'Id of the message'),
  channelId: out('string', 'Id of its channel'),
  guildId: out('string', 'Id of the server'),
  authorId: out('string', 'Id of its author'),
  authorName: out('string', 'Display name of its author'),
  authorIsBot: out('boolean', 'Whether a bot or a webhook wrote it'),
  content: out('string', 'Its text'),
  createdAt: out('string', 'When it was sent', 'date-time'),
  messageUrl: out('string', 'Link to the message in Discord', 'uri'),
};
const messageExample = {
  messageId: '1316412345678901234',
  channelId: '1180000000000000001',
  guildId: '1180000000000000000',
  authorId: '290000000000000000',
  authorName: 'Ada',
  authorIsBot: false,
  content: 'Deploy is done',
  createdAt: '2026-12-07T08:00:00.000Z',
  messageUrl:
    'https://discord.com/channels/1180000000000000000/1180000000000000001/1316412345678901234',
};
const messageFilters = {
  guildId: triggerGuild,
  channelId: idFilter('Channel', channel('Channel')),
  keyword: {
    type: 'string',
    title: 'Contains',
    description: 'Only messages containing this text, case ignored',
  },
  authorId: idFilter('Author id'),
  ignoreBots: {
    type: 'boolean',
    title: 'Ignore bots',
    description: 'Leave out messages of bots and webhooks',
    default: true,
  },
};

const reactionFilters = {
  guildId: triggerGuild,
  channelId: idFilter('Channel', channel('Channel')),
  emoji: {
    type: 'string',
    title: 'Emoji',
    description: 'A Unicode emoji, or a custom one as name:id. Empty for any',
  },
};
const reactionOutputs = {
  messageId: out('string', 'Id of the message'),
  channelId: out('string', 'Id of its channel'),
  guildId: out('string', 'Id of the server'),
  userId: out('string', 'Id of the member who reacted'),
  emoji: out('string', 'The emoji: itself, or name:id for a custom one'),
};
const reactionExample = {
  messageId: '1316412345678901234',
  channelId: '1180000000000000001',
  guildId: '1180000000000000000',
  userId: '290000000000000000',
  emoji: '👍',
};

const memberOutputs = (at: string) => ({
  guildId: out('string', 'Id of the server'),
  userId: out('string', 'Id of the member'),
  username: out('string', 'Display name of the member'),
  isBot: out('boolean', 'Whether the member is a bot'),
  at: out('string', at, 'date-time'),
});
const memberExample = {
  guildId: '1180000000000000000',
  userId: '290000000000000000',
  username: 'Ada',
  isBot: false,
  at: '2026-12-07T08:00:00.000Z',
};

const voiceOutputs = (what: string) => ({
  guildId: out('string', 'Id of the server'),
  userId: out('string', 'Id of the member'),
  username: out('string', 'Display name of the member'),
  channelId: out('string', `Id of the voice channel ${what}`),
});
const voiceExample = {
  guildId: '1180000000000000000',
  userId: '290000000000000000',
  username: 'Ada',
  channelId: '1180000000000000002',
};

const interactionOutputs = {
  interactionId: out('string', 'Id of the interaction'),
  guildId: out('string', 'Id of the server'),
  channelId: out('string', 'Id of the channel it was used in'),
  userId: out('string', 'Id of the member who used it'),
  username: out('string', 'Display name of the member'),
};

const actions: ActionDefinition[] = [
  {
    id: 'new_message',
    name: 'New message',
    description:
      'Starts when a message is posted in the server, optionally in one channel, by one author or containing a text.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: messageFilters,
      required: ['guildId'],
    },
    outputs: messageOutputs,
    example: messageExample,
  },
  {
    id: 'message_edited',
    name: 'Message edited',
    description: 'Starts when a message of the server is edited.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: messageFilters,
      required: ['guildId'],
    },
    outputs: {
      ...messageOutputs,
      content: out('string', 'Its new text'),
      editedAt: out('string', 'When it was edited', 'date-time'),
    },
    example: { ...messageExample, editedAt: '2026-12-07T08:05:00.000Z' },
  },
  {
    id: 'message_deleted',
    name: 'Message deleted',
    description:
      'Starts when a message of the server is deleted. Its text is gone by then.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: {
        guildId: triggerGuild,
        channelId: idFilter('Channel', channel('Channel')),
      },
      required: ['guildId'],
    },
    outputs: {
      messageId: out('string', 'Id of the deleted message'),
      channelId: out('string', 'Id of its channel'),
      guildId: out('string', 'Id of the server'),
    },
    example: {
      messageId: '1316412345678901234',
      channelId: '1180000000000000001',
      guildId: '1180000000000000000',
    },
  },
  {
    id: 'reaction_added',
    name: 'Reaction added',
    description: 'Starts when a member reacts to a message with an emoji.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: reactionFilters,
      required: ['guildId'],
    },
    outputs: reactionOutputs,
    example: reactionExample,
  },
  {
    id: 'reaction_removed',
    name: 'Reaction removed',
    description: 'Starts when a member takes back a reaction to a message.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: reactionFilters,
      required: ['guildId'],
    },
    outputs: reactionOutputs,
    example: reactionExample,
  },
  {
    id: 'member_joined',
    name: 'Member joined',
    description: 'Starts when someone joins the server.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: { guildId: triggerGuild },
      required: ['guildId'],
    },
    outputs: memberOutputs('When they joined'),
    example: memberExample,
  },
  {
    id: 'member_left',
    name: 'Member left',
    description:
      'Starts when someone leaves the server, or is kicked or banned from it.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: { guildId: triggerGuild },
      required: ['guildId'],
    },
    outputs: memberOutputs('When they left'),
    example: memberExample,
  },
  {
    id: 'slash_command',
    name: 'Slash command used',
    description:
      'Adds a slash command to the server, and starts when a member uses it. The member sees the reply text, only them.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: {
        guildId: triggerGuild,
        command: {
          type: 'string',
          title: 'Command',
          description:
            'Its name, without the slash: lower case letters, digits, - and _',
          pattern: '^[-_a-z0-9]{1,32}$',
        },
        description: {
          type: 'string',
          title: 'Description',
          description: 'Shown in Discord next to the command',
          maxLength: 100,
        },
        replyText: {
          type: 'string',
          title: 'Reply',
          description: 'What the member sees once the workflow started',
          maxLength: 2000,
        },
      },
      required: ['guildId', 'command'],
    },
    outputs: {
      ...interactionOutputs,
      command: out('string', 'Name of the command'),
      text: out(
        'string',
        'What the member typed in the text option, if anything',
      ),
    },
    example: {
      interactionId: '1316412345678901235',
      guildId: '1180000000000000000',
      channelId: '1180000000000000001',
      userId: '290000000000000000',
      username: 'Ada',
      command: 'deploy',
      text: 'production',
    },
  },
  {
    id: 'button_clicked',
    name: 'Button clicked',
    description:
      'Starts when a member clicks a button the bot posted with Send a message, by its button id.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: {
        guildId: triggerGuild,
        buttonId: {
          type: 'string',
          title: 'Button id',
          minLength: 1,
          maxLength: 100,
        },
      },
      required: ['guildId', 'buttonId'],
    },
    outputs: {
      ...interactionOutputs,
      messageId: out('string', 'Id of the message holding the button'),
      buttonId: out('string', 'Id of the button'),
    },
    example: {
      interactionId: '1316412345678901235',
      guildId: '1180000000000000000',
      channelId: '1180000000000000001',
      userId: '290000000000000000',
      username: 'Ada',
      messageId: '1316412345678901234',
      buttonId: 'approve',
    },
  },
  {
    id: 'voice_joined',
    name: 'Joined a voice channel',
    description:
      'Starts when a member joins a voice channel of the server, or one channel in particular.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: {
        guildId: triggerGuild,
        voiceChannelId: idFilter(
          'Voice channel',
          voiceChannel('Voice channel'),
        ),
      },
      required: ['guildId'],
    },
    outputs: voiceOutputs('joined'),
    example: voiceExample,
  },
  {
    id: 'voice_left',
    name: 'Left a voice channel',
    description:
      'Starts when a member leaves a voice channel of the server, moving to another one included.',
    detection: 'webhook',
    params: {
      type: 'object',
      properties: {
        guildId: triggerGuild,
        voiceChannelId: idFilter(
          'Voice channel',
          voiceChannel('Voice channel'),
        ),
      },
      required: ['guildId'],
    },
    outputs: voiceOutputs('left'),
    example: voiceExample,
  },
];

const embedParams = {
  embedTitle: { type: 'string', title: 'Embed title', maxLength: 256 },
  embedDescription: {
    type: 'string',
    title: 'Embed text',
    'x-multiline': true,
  },
  embedColor: {
    type: 'string',
    title: 'Embed color',
    description: 'Such as #5865F2',
  },
  embedUrl: {
    type: 'string',
    title: 'Embed link',
    description: 'Opened by a click on the title',
    format: 'uri',
  },
};
const messageText = {
  type: 'string',
  title: 'Message',
  description: '@everyone and @here are never pinged',
  'x-multiline': true,
};
const inChannel = {
  guildId: guild,
  channelId: channel('Channel'),
};
const onMessage = {
  ...inChannel,
  messageId: { type: 'string', title: 'Message id' },
};
const reason = {
  type: 'string',
  title: 'Reason',
  description: 'Shown in the audit log of the server',
};
const memberTarget = {
  guildId: guild,
  userId: { type: 'string', title: 'Member id' },
};
const messageIdOutput = { messageId: out('string', 'Id of the message') };
const userIdOutput = { userId: out('string', 'Id of the member') };

const reactions: ReactionDefinition[] = [
  {
    id: 'send_message',
    name: 'Send a message',
    description:
      'Posts a message, an embed or both to a channel, optionally as a reply, optionally with a button.',
    params: {
      type: 'object',
      properties: {
        ...inChannel,
        content: messageText,
        ...embedParams,
        replyToMessageId: {
          type: 'string',
          title: 'Reply to message id',
          description: 'Leave empty to post a plain message',
        },
        buttonLabel: { type: 'string', title: 'Button label', maxLength: 80 },
        buttonId: {
          type: 'string',
          title: 'Button id',
          description: 'What the Button clicked trigger watches',
          maxLength: 100,
        },
      },
      required: ['guildId', 'channelId'],
    },
    outputs: {
      ...messageIdOutput,
      channelId: out('string', 'Id of the channel'),
    },
  },
  {
    id: 'send_dm',
    name: 'Send a direct message',
    description:
      'Sends a private message to a member of the server, from the bot.',
    params: {
      type: 'object',
      properties: {
        ...memberTarget,
        content: messageText,
        ...embedParams,
      },
      required: ['guildId', 'userId'],
    },
    outputs: {
      ...messageIdOutput,
      channelId: out('string', 'Id of the private channel'),
    },
  },
  {
    id: 'edit_message',
    name: 'Edit a message',
    description: 'Replaces the text of a message the bot sent.',
    params: {
      type: 'object',
      properties: { ...onMessage, content: messageText },
      required: ['guildId', 'channelId', 'messageId', 'content'],
    },
    outputs: messageIdOutput,
  },
  {
    id: 'delete_message',
    name: 'Delete a message',
    description: 'Deletes a message of the channel.',
    params: {
      type: 'object',
      properties: { ...onMessage, reason },
      required: ['guildId', 'channelId', 'messageId'],
    },
    outputs: messageIdOutput,
  },
  {
    id: 'pin_message',
    name: 'Pin a message',
    description: 'Pins a message to its channel.',
    params: {
      type: 'object',
      properties: { ...onMessage, reason },
      required: ['guildId', 'channelId', 'messageId'],
    },
    outputs: messageIdOutput,
  },
  {
    id: 'add_reaction',
    name: 'Add a reaction',
    description: 'Reacts to a message with an emoji, as the bot.',
    params: {
      type: 'object',
      properties: {
        ...onMessage,
        emoji: {
          type: 'string',
          title: 'Emoji',
          description: 'A Unicode emoji, or a custom one as name:id',
        },
      },
      required: ['guildId', 'channelId', 'messageId', 'emoji'],
    },
    outputs: messageIdOutput,
  },
  {
    id: 'kick_member',
    name: 'Kick a member',
    description:
      'Removes a member from the server; they can join again. You need the Kick Members permission.',
    params: {
      type: 'object',
      properties: { ...memberTarget, reason },
      required: ['guildId', 'userId'],
    },
    outputs: userIdOutput,
  },
  {
    id: 'ban_member',
    name: 'Ban a member',
    description:
      'Bans a member from the server, optionally deleting their recent messages. You need the Ban Members permission.',
    params: {
      type: 'object',
      properties: {
        ...memberTarget,
        reason,
        deleteMessageHours: {
          type: 'integer',
          title: 'Delete their messages of the last hours',
          minimum: 0,
          maximum: MAX_BAN_DELETE_HOURS,
          default: 0,
        },
      },
      required: ['guildId', 'userId'],
    },
    outputs: userIdOutput,
  },
  {
    id: 'timeout_member',
    name: 'Time out a member',
    description:
      'Stops a member from talking and reacting for a while. You need the Timeout Members permission.',
    params: {
      type: 'object',
      properties: {
        ...memberTarget,
        minutes: {
          type: 'integer',
          title: 'Minutes',
          minimum: 1,
          maximum: MAX_TIMEOUT_MINUTES,
        },
        reason,
      },
      required: ['guildId', 'userId', 'minutes'],
    },
    outputs: {
      ...userIdOutput,
      until: out('string', 'When the timeout ends', 'date-time'),
    },
  },
];

export const DISCORD_SERVICE: ServiceDefinition = {
  id: 'discord',
  name: 'Discord',
  description:
    'Watches and acts in your Discord servers through the Hooked bot, added to a server when you connect.',
  icon: DISCORD_ICON,
  auth: { type: 'oauth2', provider: 'discord' },
  actions,
  reactions,
};
