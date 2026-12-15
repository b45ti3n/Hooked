import { PermissionFlagsBits } from 'discord-api-types/v10';
import {
  type OwnerContext,
  OptionsQueryError,
  PermissionDeniedError,
} from '../connector.types.js';
import { createDiscordConnector } from './discord.connector.js';

const API = 'https://discord.com/api/v10';
const MANAGE = PermissionFlagsBits.ManageGuild.toString();

const context: OwnerContext = {
  accessToken: async () => 'owner-token',
  signal: new AbortController().signal,
};
const connector = createDiscordConnector({ botToken: 'bot-token' });
const options = connector.options!;

describe('Discord options', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists the servers the owner manages and the bot is in, by name', async () => {
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      const asBot = (init.headers as Record<string, string>).Authorization;
      if (asBot === 'Bearer owner-token') {
        return Response.json([
          { id: '1', name: 'Zeta', owner: true, permissions: '0' },
          { id: '2', name: 'Alpha', owner: false, permissions: MANAGE },
          { id: '3', name: 'Member only', owner: false, permissions: '0' },
          { id: '4', name: 'Without the bot', owner: true, permissions: '0' },
        ]);
      }
      expect(url).toBe(`${API}/users/@me/guilds?limit=200&after=0`);
      return Response.json([{ id: '1' }, { id: '2' }, { id: '3' }]);
    });

    await expect(options.guilds({}, context)).resolves.toEqual([
      { value: '2', label: 'Alpha' },
      { value: '1', label: 'Zeta' },
    ]);
  });

  it('lists the text or the voice channels of a server the owner manages', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === `${API}/users/@me/guilds`
        ? Response.json([{ id: '1', name: 'T', owner: true }])
        : Response.json([
            { id: '11', name: 'alerts', type: 0, position: 2 },
            { id: '10', name: 'general', type: 0, position: 1 },
            { id: '12', name: 'Lounge', type: 2, position: 0 },
            { id: '13', name: 'Category', type: 4, position: 0 },
          ]),
    );

    await expect(options.channels({ guildId: '1' }, context)).resolves.toEqual([
      { value: '10', label: '#general' },
      { value: '11', label: '#alerts' },
    ]);
    await expect(
      options.voice_channels({ guildId: '1' }, context),
    ).resolves.toEqual([{ value: '12', label: '🔊 Lounge' }]);
  });

  it("shares one read of the owner's servers between choices asked at once", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === `${API}/users/@me/guilds`
        ? Response.json([{ id: '1', name: 'T', owner: true }])
        : Response.json([{ id: '10', name: 'general', type: 0 }]),
    );
    const ownerReads = () =>
      fetchMock.mock.calls.filter(([url]) => url === `${API}/users/@me/guilds`);

    await Promise.all([
      options.channels({ guildId: '1' }, context),
      options.voice_channels({ guildId: '1' }, context),
    ]);
    expect(ownerReads()).toHaveLength(1);

    await options.channels({ guildId: '1' }, context);
    expect(ownerReads()).toHaveLength(2);
  });

  it("refuses a missing server id, and another owner's server", async () => {
    await expect(options.channels({}, context)).rejects.toBeInstanceOf(
      OptionsQueryError,
    );
    fetchMock.mockImplementation(async () => Response.json([]));
    await expect(
      options.channels({ guildId: '1' }, context),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('lets the owner watch only a server they manage', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json([
        { id: '1', name: 'Mine', owner: false, permissions: MANAGE },
        { id: '2', name: 'Theirs', owner: false, permissions: '0' },
      ]),
    );
    const push = connector.push;
    if (push?.kind !== 'param') throw new Error('Discord routes by server');
    await expect(push.canWatch('1', context)).resolves.toBe(true);
    await expect(push.canWatch('2', context)).resolves.toBe(false);
    await expect(push.canWatch('3', context)).resolves.toBe(false);
  });
});
