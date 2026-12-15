import { PermissionFlagsBits } from 'discord-api-types/v10';
import {
  type ReactionContext,
  PermissionDeniedError,
} from '../connector.types.js';
import { createDiscordConnector } from './discord.connector.js';

const API = 'https://discord.com/api/v10';
const GUILD = '1180000000000000000';
const CHANNEL = '1180000000000000001';
const OTHER_GUILD = '1190000000000000000';
const USER = '290000000000000000';

const context: ReactionContext = {
  accessToken: async () => 'owner-token',
  signal: new AbortController().signal,
};
const reactions = createDiscordConnector({ botToken: 'bot-token' }).reactions;
const run = (id: string, params: Record<string, unknown>) =>
  reactions[id](params, context);

type Call = [string, RequestInit];

describe('Discord reactions', () => {
  const fetchMock = vi.fn();
  /** The owner's permissions in GUILD, as `GET /users/@me/guilds` gives them. */
  let ownerPermissions: bigint;

  beforeEach(() => {
    ownerPermissions = PermissionFlagsBits.ManageGuild;
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url === `${API}/users/@me/guilds`) {
        return Response.json([
          {
            id: GUILD,
            name: 'Team',
            owner: false,
            permissions: ownerPermissions.toString(),
          },
        ]);
      }
      if (url === `${API}/channels/${CHANNEL}`) {
        return Response.json({ id: CHANNEL, guild_id: GUILD });
      }
      if (url === `${API}/users/@me/channels`) {
        return Response.json({ id: 'dm-channel' });
      }
      if (init.method === 'DELETE' || init.method === 'PUT') {
        return new Response(null, { status: 204 });
      }
      return Response.json({ id: '999' });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const calls = () => fetchMock.mock.calls as Call[];
  /** The calls that act, after the permission and channel checks. */
  const actions = () =>
    calls().filter(
      ([url, init]) =>
        init.method !== undefined &&
        init.method !== 'GET' &&
        url !== `${API}/users/@me/channels`,
    );
  const bodyOf = (call: Call) => JSON.parse(call[1].body as string);

  describe('send_message', () => {
    const inChannel = { guildId: GUILD, channelId: CHANNEL };

    it('posts as the bot, after checking the owner manages the server and the channel is in it', async () => {
      const outputs = await run('send_message', {
        ...inChannel,
        content: 'Deploy done',
      });

      expect(outputs).toEqual({ messageId: '999', channelId: CHANNEL });
      expect(calls().map(([url, init]) => [init.method, url])).toEqual([
        ['GET', `${API}/users/@me/guilds`],
        ['GET', `${API}/channels/${CHANNEL}`],
        ['POST', `${API}/channels/${CHANNEL}/messages`],
      ]);
      expect(calls()[0][1].headers).toMatchObject({
        Authorization: 'Bearer owner-token',
      });
      const [, post] = calls()[2];
      expect(post.headers).toMatchObject({ Authorization: 'Bot bot-token' });
      expect(post.signal).toBe(context.signal);
      expect(bodyOf(calls()[2])).toEqual({
        content: 'Deploy done',
        allowed_mentions: { parse: ['users', 'roles'], replied_user: true },
      });
    });

    it('never lets templated text ping @everyone', async () => {
      await run('send_message', { ...inChannel, content: '@everyone hi' });
      expect(bodyOf(actions()[0]).allowed_mentions.parse).not.toContain(
        'everyone',
      );
    });

    it('sends an embed, a reply and a button', async () => {
      await run('send_message', {
        ...inChannel,
        embedTitle: 'Release',
        embedDescription: 'v2 is out',
        embedColor: '#5865F2',
        embedUrl: 'https://example.com/v2',
        replyToMessageId: '1316412345678901234',
        buttonLabel: 'Approve',
        buttonId: 'approve',
      });

      const body = bodyOf(actions()[0]);
      expect(body.content).toBeUndefined();
      expect(body.embeds).toEqual([
        {
          title: 'Release',
          description: 'v2 is out',
          url: 'https://example.com/v2',
          color: 0x5865f2,
        },
      ]);
      expect(body.message_reference).toEqual({
        message_id: '1316412345678901234',
        fail_if_not_exists: false,
      });
      expect(body.components).toEqual([
        {
          type: 1,
          components: [
            { type: 2, style: 1, label: 'Approve', custom_id: 'approve' },
          ],
        },
      ]);
    });

    it('refuses wrong params before calling Discord', async () => {
      const refused: [Record<string, unknown>, string][] = [
        [{ ...inChannel }, 'A message needs content, or an embed'],
        [{ ...inChannel, content: '' }, 'A message needs content'],
        [
          { guildId: GUILD, channelId: '../x', content: 'a' },
          'channelId must be a Discord id',
        ],
        [
          { guildId: 12, channelId: CHANNEL, content: 'a' },
          'guildId must be a Discord id',
        ],
        [
          { ...inChannel, content: 'a', buttonLabel: 'Go' },
          'buttonLabel and buttonId go together',
        ],
        [
          { ...inChannel, content: 'a', embedTitle: 't', embedColor: 'blue' },
          'embedColor must be a color',
        ],
        [
          { ...inChannel, embedTitle: 't', embedUrl: 'javascript:alert(1)' },
          'embedUrl must be an http or https URL',
        ],
        [
          { ...inChannel, content: 'x'.repeat(2001) },
          'content must be at most 2000 characters',
        ],
        [
          { ...inChannel, content: 'a', replyToMessageId: 'abc' },
          'replyToMessageId must be a Discord id',
        ],
      ];
      for (const [params, message] of refused) {
        await expect(run('send_message', params)).rejects.toThrow(message);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refuses a server the owner does not manage, without posting', async () => {
      ownerPermissions = PermissionFlagsBits.SendMessages;
      await expect(
        run('send_message', { ...inChannel, content: 'Hi' }),
      ).rejects.toBeInstanceOf(PermissionDeniedError);
      expect(actions()).toEqual([]);
    });

    it("refuses a channel of another server, so the bot can't be sent elsewhere", async () => {
      await expect(
        run('send_message', {
          guildId: OTHER_GUILD,
          channelId: CHANNEL,
          content: 'Hi',
        }),
      ).rejects.toThrow('You must have the Manage Server permission');

      ownerPermissions = PermissionFlagsBits.Administrator;
      fetchMock.mockImplementationOnce(async () =>
        Response.json([
          { id: OTHER_GUILD, name: 'Mine', owner: true, permissions: '0' },
        ]),
      );
      await expect(
        run('send_message', {
          guildId: OTHER_GUILD,
          channelId: CHANNEL,
          content: 'Hi',
        }),
      ).rejects.toThrow(
        `The channel ${CHANNEL} is not in the Discord server ${OTHER_GUILD}`,
      );
      expect(actions()).toEqual([]);
    });

    it("gives Discord's reason when it refuses", async () => {
      fetchMock.mockImplementation(async () =>
        Response.json(
          { message: 'Missing Permissions', code: 50013 },
          { status: 403 },
        ),
      );
      await expect(
        run('send_message', { ...inChannel, content: 'Hi' }),
      ).rejects.toThrow('Discord answered 403: Missing Permissions');
    });

    it('fails clearly when the app has no bot token', async () => {
      const noBot = createDiscordConnector({}).reactions;
      await expect(
        noBot.send_message({ ...inChannel, content: 'Hi' }, context),
      ).rejects.toThrow('The Discord bot is not configured');
    });
  });

  describe('send_dm', () => {
    it('opens a DM channel with a member of the server and posts to it', async () => {
      const outputs = await run('send_dm', {
        guildId: GUILD,
        userId: USER,
        content: 'Welcome!',
      });

      expect(outputs).toEqual({ messageId: '999', channelId: 'dm-channel' });
      expect(calls().map(([url, init]) => [init.method, url])).toEqual([
        ['GET', `${API}/users/@me/guilds`],
        ['GET', `${API}/guilds/${GUILD}/members/${USER}`],
        ['POST', `${API}/users/@me/channels`],
        ['POST', `${API}/channels/dm-channel/messages`],
      ]);
      expect(bodyOf(calls()[2])).toEqual({ recipient_id: USER });
    });

    it('refuses a user who is not a member of the server', async () => {
      fetchMock.mockImplementation(async (url: string) =>
        url === `${API}/users/@me/guilds`
          ? Response.json([{ id: GUILD, name: 'T', owner: true }])
          : Response.json({ message: 'Unknown Member' }, { status: 404 }),
      );
      await expect(
        run('send_dm', { guildId: GUILD, userId: USER, content: 'Hi' }),
      ).rejects.toThrow(
        `The user ${USER} is not a member of the Discord server ${GUILD}`,
      );
    });
  });

  describe('on a message', () => {
    const onMessage = {
      guildId: GUILD,
      channelId: CHANNEL,
      messageId: '1316412345678901234',
    };
    const path = `${API}/channels/${CHANNEL}/messages/1316412345678901234`;

    it('edits it', async () => {
      await expect(
        run('edit_message', { ...onMessage, content: 'Edited' }),
      ).resolves.toEqual({ messageId: '999' });
      expect(actions().map(([url, init]) => [init.method, url])).toEqual([
        ['PATCH', path],
      ]);
      expect(bodyOf(actions()[0]).content).toBe('Edited');
    });

    it('deletes it, with the reason in the audit log', async () => {
      await expect(
        run('delete_message', { ...onMessage, reason: 'Spam à gogo' }),
      ).resolves.toEqual({ messageId: onMessage.messageId });
      const [[url, init]] = actions();
      expect([init.method, url]).toEqual(['DELETE', path]);
      expect(init.headers).toMatchObject({
        'X-Audit-Log-Reason': encodeURIComponent('Spam à gogo'),
      });
    });

    it('pins it', async () => {
      await run('pin_message', onMessage);
      const [[url, init]] = actions();
      expect([init.method, url]).toEqual([
        'PUT',
        `${API}/channels/${CHANNEL}/messages/pins/1316412345678901234`,
      ]);
    });

    it('reacts with a Unicode or a custom emoji', async () => {
      await run('add_reaction', { ...onMessage, emoji: '👍' });
      await run('add_reaction', { ...onMessage, emoji: '<:party:123456>' });
      await run('add_reaction', { ...onMessage, emoji: 'party:123456' });
      expect(actions().map(([url]) => url)).toEqual([
        `${path}/reactions/${encodeURIComponent('👍')}/@me`,
        `${path}/reactions/${encodeURIComponent('party:123456')}/@me`,
        `${path}/reactions/${encodeURIComponent('party:123456')}/@me`,
      ]);
    });

    it('refuses an emoji that could change the path', async () => {
      for (const emoji of ['../../guilds', 'a/b', '']) {
        await expect(
          run('add_reaction', { ...onMessage, emoji }),
        ).rejects.toThrow(/emoji must be/);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('moderation', () => {
    const member = { guildId: GUILD, userId: USER };

    it('kicks only with Kick Members, with the reason in the audit log', async () => {
      await expect(run('kick_member', member)).rejects.toThrow(
        'You must have the Manage Server and Kick Members permissions',
      );
      expect(actions()).toEqual([]);

      ownerPermissions |= PermissionFlagsBits.KickMembers;
      await expect(
        run('kick_member', { ...member, reason: 'Rule 3' }),
      ).resolves.toEqual({ userId: USER });
      const [[url, init]] = actions();
      expect([init.method, url]).toEqual([
        'DELETE',
        `${API}/guilds/${GUILD}/members/${USER}`,
      ]);
      expect(init.headers).toMatchObject({ 'X-Audit-Log-Reason': 'Rule%203' });
    });

    it('bans, deleting the messages of the last hours', async () => {
      ownerPermissions |= PermissionFlagsBits.BanMembers;
      await run('ban_member', { ...member, deleteMessageHours: 24 });
      const [[url, init]] = actions();
      expect([init.method, url]).toEqual([
        'PUT',
        `${API}/guilds/${GUILD}/bans/${USER}`,
      ]);
      expect(bodyOf(actions()[0])).toEqual({ delete_message_seconds: 86_400 });
    });

    it('times out for the given minutes', async () => {
      ownerPermissions = PermissionFlagsBits.Administrator;
      const before = Date.now();
      const outputs = await run('timeout_member', { ...member, minutes: '10' });
      const until = new Date(outputs.until as string).getTime();
      expect(until).toBeGreaterThanOrEqual(before + 10 * 60_000);
      expect(until).toBeLessThan(before + 11 * 60_000);
      const [[url, init]] = actions();
      expect([init.method, url]).toEqual([
        'PATCH',
        `${API}/guilds/${GUILD}/members/${USER}`,
      ]);
      expect(bodyOf(actions()[0])).toEqual({
        communication_disabled_until: outputs.until,
      });
    });

    it('refuses a reason on two lines, and a timeout longer than 28 days', async () => {
      ownerPermissions = PermissionFlagsBits.Administrator;
      await expect(
        run('kick_member', { ...member, reason: 'a\r\nX-Other: b' }),
      ).rejects.toThrow('reason must be a single line');
      await expect(
        run('timeout_member', { ...member, minutes: 28 * 24 * 60 + 1 }),
      ).rejects.toThrow('minutes must be an integer from 1 to 40320');
      await expect(
        run('ban_member', { ...member, deleteMessageHours: 169 }),
      ).rejects.toThrow('deleteMessageHours must be an integer from 0 to 168');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
