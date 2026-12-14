import type { PushEvent } from '@app/connectors';
import { PermissionFlagsBits } from 'discord-api-types/v10';
import {
  createTestWorker,
  type TestWorker,
  type WorkflowFixture,
} from './test-worker.js';

const API = 'https://discord.com/api/v10';
const GUILD = '1180000000000000000';
const OTHER_GUILD = '1190000000000000000';
const CHANNEL = '1180000000000000001';

function discordWorkflow(
  action: string,
  params: Record<string, unknown>,
): WorkflowFixture {
  return {
    nodes: [
      {
        id: 'trigger',
        type: 'trigger',
        service: 'discord',
        action,
        params: { guildId: GUILD, ...params },
      },
      {
        id: 'react',
        type: 'reaction',
        service: 'discord',
        reaction: 'add_reaction',
        params: {
          guildId: GUILD,
          channelId: '{{ trigger.channelId }}',
          messageId: '{{ trigger.messageId }}',
          emoji: '👀',
        },
      },
    ],
    edges: [{ from: 'trigger', to: 'react' }],
  };
}

const newMessage = (
  content: string,
  overrides: Partial<PushEvent> = {},
): PushEvent => ({
  type: 'message_create',
  key: 'message:500',
  scope: GUILD,
  data: {
    messageId: '500',
    channelId: CHANNEL,
    guildId: GUILD,
    authorId: '300',
    authorIsBot: false,
    content,
  },
  ...overrides,
});

describe('Discord events (e2e)', () => {
  let w: TestWorker;
  const fetchMock = vi.fn();
  /** The access tokens of owners who manage GUILD. */
  let managers: Set<string>;

  beforeAll(async () => {
    w = await createTestWorker();
  });
  beforeEach(async () => {
    await w.reset();
    managers = new Set(['manager-token']);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string> | undefined)
        ?.Authorization;
      if (url === `${API}/users/@me/guilds`) {
        const token = auth?.replace('Bearer ', '') ?? '';
        const permissions = managers.has(token)
          ? PermissionFlagsBits.ManageGuild
          : 0n;
        return Response.json([
          {
            id: GUILD,
            name: 'Team',
            owner: false,
            permissions: `${permissions}`,
          },
        ]);
      }
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await w.close();
  });

  async function workflow(
    action: string,
    params: Record<string, unknown> = {},
    { token = 'manager-token', enabled = true } = {},
  ): Promise<string> {
    const id = await w.workflow(discordWorkflow(action, params), { enabled });
    if (token) await w.connect(id, 'discord', token);
    return id;
  }

  async function runsOf(workflowId: string) {
    const { rows } = await w.db.query<{ trigger_payload: unknown }>(
      `SELECT trigger_payload FROM runs WHERE workflow_id = $1 ORDER BY queued_at`,
      [workflowId],
    );
    return rows.map((row) => row.trigger_payload);
  }

  const guildChecks = () =>
    fetchMock.mock.calls.filter(([url]) => url === `${API}/users/@me/guilds`);

  it('queues one run per matching workflow, with the event as the trigger', async () => {
    const deploy = await workflow('new_message', { keyword: 'deploy' });
    const any = await workflow('new_message');
    const rollback = await workflow('new_message', { keyword: 'rollback' });
    const event = newMessage('Deploy is done');

    const matches = await w.dispatcher.dispatch('discord', event);

    expect(matches).toHaveLength(2);
    expect(matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ workflowId: deploy, queued: true }),
        expect.objectContaining({ workflowId: any, queued: true }),
      ]),
    );
    expect(await runsOf(deploy)).toEqual([event.data]);
    expect(await runsOf(any)).toHaveLength(1);
    expect(await runsOf(rollback)).toEqual([]);
  });

  it('starts nothing twice for an event delivered again', async () => {
    const id = await workflow('new_message');
    await w.dispatcher.dispatch('discord', newMessage('Hi'));
    const again = await w.dispatcher.dispatch('discord', newMessage('Hi'));

    expect(again).toEqual([
      expect.objectContaining({ workflowId: id, queued: false }),
    ]);
    expect(await runsOf(id)).toHaveLength(1);
  });

  it('routes an event only to the workflows of its server, and of its type', async () => {
    const id = await workflow('new_message');
    const deleted = await workflow('message_deleted');

    await w.dispatcher.dispatch(
      'discord',
      newMessage('Hi', { scope: OTHER_GUILD }),
    );
    expect(await runsOf(id)).toEqual([]);

    await w.dispatcher.dispatch('discord', newMessage('Hi'));
    expect(await runsOf(id)).toHaveLength(1);
    expect(await runsOf(deleted)).toEqual([]);
  });

  it('starts nothing for a disabled workflow', async () => {
    const id = await workflow('new_message', {}, { enabled: false });
    await w.dispatcher.dispatch('discord', newMessage('Hi'));
    expect(await runsOf(id)).toEqual([]);
  });

  it("starts nothing for an owner who doesn't manage the server, or isn't connected", async () => {
    const member = await workflow('new_message', {}, { token: 'member-token' });
    const disconnected = await workflow('new_message', {}, { token: '' });

    await w.dispatcher.dispatch('discord', newMessage('Hi'));

    expect(await runsOf(member)).toEqual([]);
    expect(await runsOf(disconnected)).toEqual([]);
  });

  it('asks Discord about an owner and a server once, then remembers it', async () => {
    await workflow('new_message');
    await w.dispatcher.dispatch('discord', newMessage('a', { key: 'k1' }));
    await w.dispatcher.dispatch('discord', newMessage('b', { key: 'k2' }));
    expect(guildChecks()).toHaveLength(1);
  });

  describe('through the Gateway', () => {
    const interactionCalls = () =>
      (fetchMock.mock.calls as [string, RequestInit][]).filter(([url]) =>
        url.startsWith(`${API}/interactions/`),
      );

    it('answers a slash command with the reply of the workflow it started', async () => {
      const id = await workflow('slash_command', {
        command: 'deploy',
        replyText: 'On it!',
      });

      await w.gateway.handle(
        'INTERACTION_CREATE',
        {
          id: '900',
          type: 2,
          token: 'interaction-token',
          guild_id: GUILD,
          channel_id: CHANNEL,
          member: { user: { id: '300', username: 'ada' } },
          data: { name: 'deploy', options: [{ name: 'text', value: 'prod' }] },
        },
        1,
        'session',
      );

      expect(await runsOf(id)).toEqual([
        expect.objectContaining({
          command: 'deploy',
          text: 'prod',
          userId: '300',
        }),
      ]);
      const [[url, init]] = interactionCalls();
      expect(url).toBe(`${API}/interactions/900/interaction-token/callback`);
      expect(JSON.parse(init.body as string)).toEqual({
        type: 4,
        data: { content: 'On it!', flags: 64 },
      });
    });

    it('tells the member when no workflow handles the command', async () => {
      await w.gateway.handle(
        'INTERACTION_CREATE',
        {
          id: '901',
          type: 2,
          token: 't',
          guild_id: GUILD,
          member: { user: { id: '300', username: 'ada' } },
          data: { name: 'unknown' },
        },
        2,
        'session',
      );
      const [[, init]] = interactionCalls();
      expect(JSON.parse(init.body as string).data.content).toBe(
        'No workflow handles this command here.',
      );
    });

    it('acknowledges a button silently, and runs its workflow', async () => {
      const id = await workflow('button_clicked', { buttonId: 'approve' });
      await w.gateway.handle(
        'INTERACTION_CREATE',
        {
          id: '902',
          type: 3,
          token: 't',
          guild_id: GUILD,
          channel_id: CHANNEL,
          member: { user: { id: '300', username: 'ada' } },
          message: { id: '500' },
          data: { custom_id: 'approve', component_type: 2 },
        },
        3,
        'session',
      );
      expect(await runsOf(id)).toHaveLength(1);
      const [[, init]] = interactionCalls();
      expect(JSON.parse(init.body as string)).toEqual({ type: 6 });
    });
  });

  describe('slash commands', () => {
    const commandCalls = () =>
      (fetchMock.mock.calls as [string, RequestInit][]).filter(([url]) =>
        url.includes('/commands'),
      );

    afterEach(() => {
      w.commandSync.stop();
    });

    it('declares the commands of the enabled workflows, and again only when they change', async () => {
      const id = await workflow('slash_command', {
        command: 'deploy',
        description: 'Deploys the app',
      });
      await workflow(
        'slash_command',
        { command: 'spy' },
        { token: 'member-token' },
      );
      w.commandSync.start('app-1', [GUILD]);

      await w.commandSync.sync();
      const [[url, init]] = commandCalls();
      expect([init.method, url]).toEqual([
        'PUT',
        `${API}/applications/app-1/guilds/${GUILD}/commands`,
      ]);
      expect(JSON.parse(init.body as string)).toEqual([
        expect.objectContaining({
          name: 'deploy',
          description: 'Deploys the app',
        }),
      ]);

      await w.commandSync.sync();
      expect(commandCalls()).toHaveLength(1);

      await w.db.query('UPDATE workflows SET enabled = false WHERE id = $1', [
        id,
      ]);
      await w.commandSync.sync();
      expect(commandCalls()).toHaveLength(2);
      expect(JSON.parse(commandCalls()[1][1].body as string)).toEqual([]);
    });

    it('declares nothing while the Gateway is not connected', async () => {
      await workflow('slash_command', { command: 'deploy' });
      await w.commandSync.sync();
      expect(commandCalls()).toEqual([]);
    });
  });
});
