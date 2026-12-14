import type { PushEvent } from '../connector.types.js';
import { discordListeners } from './discord.actions.js';

const GUILD = '100';

const messageEvent = (data: Record<string, unknown> = {}): PushEvent => ({
  type: 'message_create',
  key: 'message:500',
  scope: GUILD,
  data: {
    messageId: '500',
    channelId: '200',
    guildId: GUILD,
    authorId: '300',
    authorIsBot: false,
    content: 'The DEPLOY is done',
    ...data,
  },
});

describe('Discord listeners', () => {
  const newMessage = discordListeners.new_message;

  it('starts with the event key and its data as the trigger payload', () => {
    const event = messageEvent();
    expect(newMessage.match({ guildId: GUILD }, event)).toEqual({
      key: 'message:500',
      payload: event.data,
    });
  });

  it("never matches another server's event", () => {
    expect(newMessage.match({ guildId: '999' }, messageEvent())).toBeNull();
  });

  it('filters messages by channel, author and keyword, case ignored', () => {
    const match = (params: Record<string, unknown>) =>
      newMessage.match({ guildId: GUILD, ...params }, messageEvent()) !== null;

    expect(
      match({ channelId: '200', authorId: '300', keyword: 'deploy' }),
    ).toBe(true);
    expect(match({ channelId: '201' })).toBe(false);
    expect(match({ authorId: '301' })).toBe(false);
    expect(match({ keyword: 'rollback' })).toBe(false);
    expect(match({ channelId: '', authorId: ' ', keyword: '' })).toBe(true);
  });

  it('leaves out bots unless asked not to', () => {
    const fromBot = messageEvent({ authorIsBot: true });
    expect(newMessage.match({ guildId: GUILD }, fromBot)).toBeNull();
    expect(
      newMessage.match({ guildId: GUILD, ignoreBots: false }, fromBot),
    ).not.toBeNull();
  });

  it('filters reactions by emoji, written either way', () => {
    const event: PushEvent = {
      type: 'reaction_add',
      key: 'k',
      scope: GUILD,
      data: { channelId: '200', emoji: 'party:42' },
    };
    const added = discordListeners.reaction_added;
    expect(
      added.match({ guildId: GUILD, emoji: '<:party:42>' }, event),
    ).not.toBeNull();
    expect(
      added.match({ guildId: GUILD, emoji: 'party:42' }, event),
    ).not.toBeNull();
    expect(added.match({ guildId: GUILD, emoji: '👍' }, event)).toBeNull();
    expect(added.match({ guildId: GUILD, emoji: 'a/b' }, event)).toBeNull();
  });

  it('matches a slash command and a button by name', () => {
    const command: PushEvent = {
      type: 'slash_command',
      key: 'k',
      scope: GUILD,
      data: { command: 'deploy' },
    };
    const slash = discordListeners.slash_command;
    expect(
      slash.match({ guildId: GUILD, command: 'Deploy' }, command),
    ).not.toBeNull();
    expect(
      slash.match({ guildId: GUILD, command: 'rollback' }, command),
    ).toBeNull();

    const click: PushEvent = {
      type: 'button_click',
      key: 'k',
      scope: GUILD,
      data: { buttonId: 'approve' },
    };
    const button = discordListeners.button_clicked;
    expect(
      button.match({ guildId: GUILD, buttonId: 'approve' }, click),
    ).not.toBeNull();
    expect(
      button.match({ guildId: GUILD, buttonId: 'deny' }, click),
    ).toBeNull();
  });

  it('filters voice events by channel', () => {
    const joined: PushEvent = {
      type: 'voice_join',
      key: 'k',
      scope: GUILD,
      data: { channelId: 'A' },
    };
    const voice = discordListeners.voice_joined;
    expect(voice.match({ guildId: GUILD }, joined)).not.toBeNull();
    expect(
      voice.match({ guildId: GUILD, voiceChannelId: 'A' }, joined),
    ).not.toBeNull();
    expect(
      voice.match({ guildId: GUILD, voiceChannelId: 'B' }, joined),
    ).toBeNull();
  });

  it('subscribes each Action to the events it needs', () => {
    expect(
      Object.fromEntries(
        Object.entries(discordListeners).map(([id, l]) => [id, l.events]),
      ),
    ).toEqual({
      new_message: ['message_create'],
      message_edited: ['message_update'],
      message_deleted: ['message_delete'],
      reaction_added: ['reaction_add'],
      reaction_removed: ['reaction_remove'],
      member_joined: ['member_add'],
      member_left: ['member_remove'],
      slash_command: ['slash_command'],
      button_clicked: ['button_click'],
      voice_joined: ['voice_join'],
      voice_left: ['voice_leave'],
    });
  });
});
