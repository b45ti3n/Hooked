import { type GatewayContext, toPushEvents } from './discord.events.js';
import { VoiceStates } from './voice-states.js';

const GUILD = '100';
const BOT = '1';

describe('toPushEvents', () => {
  let context: GatewayContext;
  const events = (type: string, data: unknown, seq = 7) =>
    toPushEvents(type, data, { ...context, seq });

  beforeEach(() => {
    context = {
      sessionId: 'session',
      seq: 0,
      botUserId: BOT,
      voice: new VoiceStates(),
    };
  });

  const message = {
    id: '500',
    channel_id: '200',
    guild_id: GUILD,
    author: { id: '300', username: 'ada', global_name: 'Ada' },
    content: 'Deploy done',
    timestamp: '2026-12-07T08:00:00.000Z',
  };

  it('turns a new message into an event keyed by its id, with its outputs', () => {
    expect(events('MESSAGE_CREATE', message)).toEqual([
      {
        type: 'message_create',
        key: 'message:500',
        scope: GUILD,
        data: {
          messageId: '500',
          channelId: '200',
          guildId: GUILD,
          authorId: '300',
          authorName: 'Ada',
          authorIsBot: false,
          content: 'Deploy done',
          createdAt: '2026-12-07T08:00:00.000Z',
          messageUrl: `https://discord.com/channels/${GUILD}/200/500`,
        },
      },
    ]);
  });

  it("ignores the bot's own messages and reactions, so a workflow can't loop", () => {
    const own = {
      ...message,
      author: { id: BOT, username: 'area', bot: true },
    };
    expect(events('MESSAGE_CREATE', own)).toEqual([]);
    expect(
      events('MESSAGE_REACTION_ADD', {
        user_id: BOT,
        channel_id: '200',
        message_id: '500',
        guild_id: GUILD,
        emoji: { id: null, name: '👍' },
      }),
    ).toEqual([]);
  });

  it('marks messages of other bots and of webhooks', () => {
    const [fromWebhook] = events('MESSAGE_CREATE', {
      ...message,
      webhook_id: '9',
    });
    expect(fromWebhook.data.authorIsBot).toBe(true);
  });

  it('ignores direct messages: no server, no workflow', () => {
    expect(
      events('MESSAGE_CREATE', { ...message, guild_id: undefined }),
    ).toEqual([]);
  });

  it('keys an edit by its time, and ignores updates that are not edits', () => {
    const edited = { ...message, edited_timestamp: '2026-12-07T08:05:00.000Z' };
    const [event] = events('MESSAGE_UPDATE', edited);
    expect(event).toMatchObject({
      type: 'message_update',
      key: 'edit:500:2026-12-07T08:05:00.000Z',
      data: { editedAt: '2026-12-07T08:05:00.000Z', content: 'Deploy done' },
    });
    expect(
      events('MESSAGE_UPDATE', { ...message, edited_timestamp: null }),
    ).toEqual([]);
  });

  it('turns a deletion into an event keyed by the message', () => {
    expect(
      events('MESSAGE_DELETE', {
        id: '500',
        channel_id: '200',
        guild_id: GUILD,
      }),
    ).toEqual([
      {
        type: 'message_delete',
        key: 'delete:500',
        scope: GUILD,
        data: { messageId: '500', channelId: '200', guildId: GUILD },
      },
    ]);
  });

  it('keys a reaction by the session and sequence, which a resumed session replays the same', () => {
    const reaction = {
      user_id: '300',
      channel_id: '200',
      message_id: '500',
      guild_id: GUILD,
      emoji: { id: '42', name: 'party' },
    };
    expect(events('MESSAGE_REACTION_ADD', reaction, 12)).toEqual([
      {
        type: 'reaction_add',
        key: 'gw:session:12',
        scope: GUILD,
        data: {
          messageId: '500',
          channelId: '200',
          guildId: GUILD,
          userId: '300',
          emoji: 'party:42',
        },
      },
    ]);
    expect(events('MESSAGE_REACTION_REMOVE', reaction, 13)[0]).toMatchObject({
      type: 'reaction_remove',
      key: 'gw:session:13',
    });
  });

  it('turns members joining and leaving into events', () => {
    const user = { id: '300', username: 'ada' };
    expect(
      events('GUILD_MEMBER_ADD', {
        guild_id: GUILD,
        user,
        joined_at: '2026-12-07T08:00:00.000Z',
      }),
    ).toEqual([
      {
        type: 'member_add',
        key: 'join:300:2026-12-07T08:00:00.000Z',
        scope: GUILD,
        data: {
          guildId: GUILD,
          userId: '300',
          username: 'ada',
          isBot: false,
          at: '2026-12-07T08:00:00.000Z',
        },
      },
    ]);
    expect(
      events('GUILD_MEMBER_REMOVE', { guild_id: GUILD, user })[0],
    ).toMatchObject({
      type: 'member_remove',
      key: 'gw:session:7',
      data: { userId: '300' },
    });
  });

  it('turns a slash command and a button click into events keyed by the interaction', () => {
    const member = { user: { id: '300', username: 'ada' } };
    expect(
      events('INTERACTION_CREATE', {
        id: '900',
        type: 2,
        token: 'secret',
        guild_id: GUILD,
        channel_id: '200',
        member,
        data: { name: 'deploy', options: [{ name: 'text', value: 'prod' }] },
      }),
    ).toEqual([
      {
        type: 'slash_command',
        key: 'interaction:900',
        scope: GUILD,
        data: {
          interactionId: '900',
          guildId: GUILD,
          channelId: '200',
          userId: '300',
          username: 'ada',
          command: 'deploy',
          text: 'prod',
        },
      },
    ]);
    const [click] = events('INTERACTION_CREATE', {
      id: '901',
      type: 3,
      token: 'secret',
      guild_id: GUILD,
      channel_id: '200',
      member,
      message: { id: '500' },
      data: { custom_id: 'approve', component_type: 2 },
    });
    expect(click).toMatchObject({
      type: 'button_click',
      key: 'interaction:901',
      data: { buttonId: 'approve', messageId: '500' },
    });
    expect(JSON.stringify(click)).not.toContain('secret');
  });

  describe('voice', () => {
    const state = (userId: string, channelId: string | null) => ({
      guild_id: GUILD,
      user_id: userId,
      channel_id: channelId,
      member: { user: { id: userId, username: 'ada' } },
    });

    it('tells joining, leaving and moving apart, from the states it was seeded with', () => {
      events('GUILD_CREATE', {
        id: GUILD,
        voice_states: [{ user_id: '300', channel_id: 'A' }],
      });

      expect(events('VOICE_STATE_UPDATE', state('300', 'B'), 20)).toEqual([
        {
          type: 'voice_leave',
          key: 'gw:session:20:left',
          scope: GUILD,
          data: {
            guildId: GUILD,
            userId: '300',
            username: 'ada',
            channelId: 'A',
          },
        },
        {
          type: 'voice_join',
          key: 'gw:session:20:joined',
          scope: GUILD,
          data: {
            guildId: GUILD,
            userId: '300',
            username: 'ada',
            channelId: 'B',
          },
        },
      ]);
      expect(events('VOICE_STATE_UPDATE', state('300', null))).toMatchObject([
        { type: 'voice_leave', data: { channelId: 'B' } },
      ]);
      expect(events('VOICE_STATE_UPDATE', state('301', 'A'))).toMatchObject([
        { type: 'voice_join', data: { channelId: 'A' } },
      ]);
    });

    it('starts nothing when a member only mutes, in the same channel', () => {
      events('VOICE_STATE_UPDATE', state('300', 'A'));
      expect(events('VOICE_STATE_UPDATE', state('300', 'A'))).toEqual([]);
    });
  });

  it('ignores the dispatches no Action listens to', () => {
    expect(events('TYPING_START', { guild_id: GUILD })).toEqual([]);
  });
});
