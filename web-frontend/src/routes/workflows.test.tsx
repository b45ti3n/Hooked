import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearOptionsCache } from '../components/workflows/useParamOptions';
import {
  ServicesError,
  type Catalog,
  type ServiceDefinition,
  type ServicesApi,
} from '../services';
import { testCatalog, testIcon } from '../test/fakeServicesApi';
import { renderApp } from '../test/renderApp';
import { testSummary, testWorkflow } from '../test/fakeWorkflowsApi';
import { WorkflowsError, type WorkflowsApi } from '../workflows';

const inspector = () =>
  screen.getByRole('complementary', { name: 'Node settings' });

const picker = () => screen.getByRole('dialog', { name: 'Add a node' });
/** The names of what the open picker lists: categories, services or nodes. */
const pickerOptions = () =>
  within(picker())
    .queryAllByRole('option')
    .flatMap(
      (option) => option.querySelector('[slot="label"]')?.textContent ?? [],
    );

/** Opens the node picker from the toolbar, searches `query`, and adds `option`. */
async function addNode(option: string, query = option) {
  await userEvent.click(
    await screen.findByRole('button', { name: 'Add a node' }),
  );
  await screen.findByRole('dialog', { name: 'Add a node' });
  await userEvent.type(
    within(picker()).getByRole('searchbox', { name: 'Search nodes' }),
    query,
  );
  await userEvent.click(within(picker()).getByRole('option', { name: option }));
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Add a node' }),
    ).not.toBeInTheDocument(),
  );
}

describe('workflows list', () => {
  it('shows each workflow as a tile that opens the builder', async () => {
    const { router } = renderApp('/workflows', {
      loggedIn: true,
      workflows: {
        list: vi.fn<WorkflowsApi['list']>(async () => [testSummary]),
      },
    });

    const tile = await screen.findByRole('article', { name: 'Mail digest' });
    expect(tile).toHaveTextContent('Gmail · New email');
    expect(tile).toHaveTextContent('Never run');
    await userEvent.click(
      within(tile).getByRole('link', { name: 'Mail digest' }),
    );

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/workflows/wf-1'),
    );
    expect(
      await screen.findByRole('textbox', { name: 'Workflow name' }),
    ).toHaveValue('Mail digest');
  });

  it('offers to create a workflow when there is none', async () => {
    renderApp('/workflows', { loggedIn: true });
    expect(
      await screen.findByText("You don't have any workflows yet."),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /New workflow/ })).toHaveAttribute(
      'href',
      '/workflows/new',
    );
  });

  it('enables a workflow, and says which services to connect when it cannot', async () => {
    const { workflows } = renderApp('/workflows', {
      loggedIn: true,
      workflows: {
        list: vi.fn<WorkflowsApi['list']>(async () => [testSummary]),
        setEnabled: vi.fn<WorkflowsApi['setEnabled']>(async () => {
          throw new WorkflowsError('connection_required', {
            services: ['gmail'],
          });
        }),
      },
    });

    const toggle = await screen.findByRole('switch', {
      name: 'Run Mail digest',
    });
    await userEvent.click(toggle);

    expect(workflows.setEnabled).toHaveBeenCalledWith('wf-1', true);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Connect Gmail first to enable this workflow.',
    );
    expect(toggle).not.toBeChecked();
  });
});

describe('workflow builder', () => {
  it('shows the saved nodes and the settings of the one selected', async () => {
    renderApp('/workflows/wf-1', { loggedIn: true });

    const canvas = await screen.findByLabelText('Workflow canvas');
    expect(canvas).toHaveTextContent('New email');
    expect(canvas).toHaveTextContent('Send an email');
    expect(inspector()).toHaveTextContent(
      'Select a node on the canvas to set it up.',
    );
  });

  it("draws each node with its service's logo from the catalogue", async () => {
    renderApp('/workflows/wf-1', { loggedIn: true });

    const canvas = await screen.findByLabelText('Workflow canvas');
    await within(canvas).findAllByText('Gmail');
    const logo = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(testIcon('#f472b6').svg)}`;
    const images = [...canvas.querySelectorAll('img')];
    expect(images.map((img) => img.getAttribute('src'))).toEqual([logo, logo]);
  });

  it('refuses to save an incomplete workflow and says what is missing', async () => {
    const { workflows } = renderApp('/workflows/new', { loggedIn: true });

    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));

    expect(workflows.create).not.toHaveBeenCalled();
    expect(within(inspector()).getAllByRole('alert')[0]).toHaveTextContent(
      'Fix 3 problems before saving.',
    );
    expect(inspector()).toHaveTextContent('Add at least one reaction.');
    expect(inspector()).toHaveTextContent(
      'Add a trigger to start the workflow.',
    );
  });

  it('builds a trigger and a reaction with a mapped value, then saves', async () => {
    const { workflows, router } = renderApp('/workflows/new', {
      loggedIn: true,
    });

    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Workflow name' }),
      'Mail me',
    );
    await addNode('New email', 'gmail');
    expect(inspector()).toHaveTextContent('New email');
    expect(inspector()).toHaveTextContent('Gmail · Trigger');
    await addNode('Send an email');

    expect(inspector()).toHaveTextContent('Referenced as node_1');
    expect(
      within(inspector()).queryByRole('button', { name: /Service/ }),
    ).not.toBeInTheDocument();
    await userEvent.type(
      within(inspector()).getByRole('textbox', { name: 'To' }),
      'me@x.io',
    );
    await userEvent.type(
      within(inspector()).getByRole('textbox', { name: 'Body' }),
      'Hi',
    );
    await userEvent.click(
      within(inspector()).getByRole('button', {
        name: 'Insert a value into Subject',
      }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: /trigger\.subject/ }),
    );
    expect(
      within(inspector()).getByRole('textbox', { name: 'Subject' }),
    ).toHaveValue('{{ trigger.subject }}');

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(workflows.create).toHaveBeenCalled());
    const [name, definition] = workflows.create.mock.calls[0]!;
    expect(name).toBe('Mail me');
    expect(definition.edges).toEqual([{ from: 'trigger', to: 'node_1' }]);
    expect(definition.nodes[1]).toMatchObject({
      id: 'node_1',
      type: 'reaction',
      service: 'gmail',
      reaction: 'send_email',
      params: { to: 'me@x.io', subject: '{{ trigger.subject }}', body: 'Hi' },
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/workflows/wf-new'),
    );
  });

  it('opens on the categories and the services, and searches every node', async () => {
    renderApp('/workflows/new', { loggedIn: true });

    await userEvent.click(
      await screen.findByRole('button', { name: 'Add a node' }),
    );
    await screen.findByRole('dialog', { name: 'Add a node' });
    expect(pickerOptions()).toEqual([
      'Triggers',
      'Reactions',
      'Logic',
      'Gmail',
      'Timer',
    ]);
    expect(picker()).toHaveTextContent('1 trigger · 1 reaction');

    const search = within(picker()).getByRole('searchbox', {
      name: 'Search nodes',
    });
    await userEvent.type(search, 'GMAIL');
    expect(pickerOptions()).toEqual(['New email', 'Send an email']);

    await userEvent.clear(search);
    await userEvent.type(search, 'nothing like it');
    expect(pickerOptions()).toEqual([]);
    expect(picker()).toHaveTextContent('No node matches this search.');

    await userEvent.keyboard('{Escape}');
    expect(search).toHaveValue('');
    expect(pickerOptions()).toHaveLength(5);
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Add a node' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('keeps the keys typed in the picker away from the canvas', async () => {
    renderApp('/workflows/wf-1', { loggedIn: true });

    await userEvent.click(
      await screen.findByRole('button', { name: 'Add a node' }),
    );
    await screen.findByRole('dialog', { name: 'Add a node' });
    const search = within(picker()).getByRole('searchbox', {
      name: 'Search nodes',
    });
    await userEvent.type(search, 'gmail{Backspace}{Backspace}');
    expect(search).toHaveValue('gma');

    // The list replays the field's keys on its items. React Flow would take
    // that Backspace for "delete the selected node" and cancel it, unless the
    // picker carries its `nokey` class. jsdom doesn't reproduce the clash.
    expect(picker().closest('.nokey')).not.toBeNull();
    expect(
      screen
        .getByLabelText('Workflow canvas')
        .querySelectorAll('.react-flow__node'),
    ).toHaveLength(2);
  });

  it('lists the nodes of a category or a service, and goes back', async () => {
    renderApp('/workflows/new', { loggedIn: true });

    await userEvent.click(
      await screen.findByRole('button', { name: 'Add a node' }),
    );
    await screen.findByRole('dialog', { name: 'Add a node' });
    const search = within(picker()).getByRole('searchbox', {
      name: 'Search nodes',
    });

    await userEvent.click(
      within(picker()).getByRole('option', { name: 'Gmail' }),
    );
    expect(pickerOptions()).toEqual(['New email', 'Send an email']);
    expect(search).toHaveAttribute('placeholder', 'Search in Gmail');
    await userEvent.type(search, 'send');
    expect(pickerOptions()).toEqual(['Send an email']);
    await userEvent.clear(search);
    await userEvent.keyboard('{Backspace}');
    expect(pickerOptions()).toHaveLength(5);

    await userEvent.click(
      within(picker()).getByRole('option', { name: 'Triggers' }),
    );
    expect(pickerOptions()).toEqual(['New email', 'Every day']);
    await userEvent.click(
      within(picker()).getByRole('button', { name: 'Back to the categories' }),
    );
    expect(pickerOptions()).toHaveLength(5);

    await userEvent.click(
      within(picker()).getByRole('option', { name: 'Timer' }),
    );
    await userEvent.click(
      within(picker()).getByRole('option', { name: 'Every day' }),
    );
    expect(inspector()).toHaveTextContent('Timer · Trigger');
  });

  it('adds a node where the canvas is right-clicked, never a second trigger', async () => {
    renderApp('/workflows/wf-1', { loggedIn: true });

    const canvas = await screen.findByLabelText('Workflow canvas');
    fireEvent.contextMenu(canvas.querySelector('.react-flow__pane')!, {
      clientX: 200,
      clientY: 120,
    });
    await screen.findByRole('dialog', { name: 'Add a node' });
    expect(pickerOptions()).toEqual(['Reactions', 'Logic', 'Gmail']);

    await userEvent.click(
      within(picker()).getByRole('option', { name: 'Logic' }),
    );
    expect(pickerOptions()).toEqual(['Condition']);
    await userEvent.click(
      within(picker()).getByRole('option', { name: 'Condition' }),
    );
    expect(inspector()).toHaveTextContent('Referenced as condition');
    expect(
      within(inspector()).getByRole('button', { name: /Test/ }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add a node' }));
    await screen.findByRole('dialog', { name: 'Add a node' });
    expect(pickerOptions()).toEqual(['Reactions', 'Gmail']);
  });

  it('hangs the node picked from the "+" of a node after it', async () => {
    const { workflows } = renderApp('/workflows/wf-1', { loggedIn: true });

    // jsdom never measures nodes, so React Flow keeps them hidden and their
    // buttons have no accessible name there: find this one by its title.
    await userEvent.click(
      await screen.findByTitle('Add a node after Send an email'),
    );
    await screen.findByRole('dialog', { name: 'Add a node' });
    expect(pickerOptions()).toEqual(['Reactions', 'Logic', 'Gmail']);
    await userEvent.click(
      within(picker()).getByRole('option', { name: 'Reactions' }),
    );
    await userEvent.click(
      within(picker()).getByRole('option', { name: 'Send an email' }),
    );

    expect(inspector()).toHaveTextContent('Referenced as node_2');
    for (const [field, value] of [
      ['To', 'me@x.io'],
      ['Subject', 'Again'],
      ['Body', 'Hi'],
    ] as const) {
      await userEvent.type(
        within(inspector()).getByRole('textbox', { name: field }),
        value,
      );
    }
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(workflows.replace).toHaveBeenCalled());
    const [, { definition }] = workflows.replace.mock.calls[0]!;
    expect(definition.edges).toContainEqual({ from: 'node_1', to: 'node_2' });
  });

  it('starts a new workflow on an empty canvas', async () => {
    renderApp('/workflows/new', { loggedIn: true });

    const canvas = await screen.findByLabelText('Workflow canvas');
    expect(canvas.querySelectorAll('.react-flow__node')).toHaveLength(0);
    expect(
      screen.getByText(
        'Start with a trigger: press Add node, or right-click the canvas.',
      ),
    ).toBeInTheDocument();
  });

  it("shows the server's validation errors on the node's fields", async () => {
    const { workflows } = renderApp('/workflows/wf-1', {
      loggedIn: true,
      workflows: {
        replace: vi.fn<WorkflowsApi['replace']>(async () => {
          throw new WorkflowsError('workflow_invalid', {
            issues: [{ code: 'invalid_params', path: '/nodes/1/params/to' }],
          });
        }),
      },
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(workflows.replace).toHaveBeenCalledWith('wf-1', {
        name: 'Mail digest',
        version: 2,
        definition: testWorkflow.definition,
      }),
    );
    expect(
      await within(inspector()).findByText(
        "The server found problems. They're shown on the nodes.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('1 problem')).toBeInTheDocument();
  });

  it('tells the user when someone else saved in the meantime', async () => {
    renderApp('/workflows/wf-1', {
      loggedIn: true,
      workflows: {
        replace: vi.fn<WorkflowsApi['replace']>(async () => {
          throw new WorkflowsError('version_conflict');
        }),
      },
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));

    expect(await within(inspector()).findByRole('alert')).toHaveTextContent(
      'Someone saved this workflow in the meantime.',
    );
    expect(
      within(inspector()).getByRole('button', {
        name: 'Load the latest version',
      }),
    ).toBeInTheDocument();
  });

  it('deletes the workflow after confirming', async () => {
    const { workflows, router } = renderApp('/workflows/wf-1', {
      loggedIn: true,
    });

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete Mail digest?',
    });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete workflow' }),
    );

    expect(workflows.remove).toHaveBeenCalledWith('wf-1');
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/workflows'),
    );
  });

  it('says so when the workflow does not exist', async () => {
    renderApp('/workflows/gone', {
      loggedIn: true,
      workflows: {
        get: vi.fn<WorkflowsApi['get']>(async () => {
          throw new WorkflowsError('not_found');
        }),
      },
    });

    expect(
      await screen.findByText("This workflow doesn't exist anymore."),
    ).toBeInTheDocument();
  });
});

/** A service whose params take choices from the user's account. */
const chat: ServiceDefinition = {
  id: 'chat',
  name: 'Chat',
  description: 'A chat service.',
  icon: testIcon('#34d399'),
  auth: { type: 'oauth2', provider: 'chat' },
  actions: [
    {
      id: 'new_message',
      name: 'New message',
      description: 'A message arrives.',
      detection: 'webhook',
      params: {
        type: 'object',
        properties: {
          guildId: { type: 'string', title: 'Server', 'x-options': 'guilds' },
          channelId: {
            type: 'string',
            title: 'Channel',
            'x-options': 'channels',
            'x-options-params': ['guildId'],
          },
        },
        required: ['guildId'],
      },
      outputs: { channelId: { type: 'string', description: 'Its channel' } },
    },
  ],
  reactions: [
    {
      id: 'post',
      name: 'Post',
      description: 'Posts a message.',
      params: {
        type: 'object',
        properties: {
          guildId: { type: 'string', title: 'Server', 'x-options': 'guilds' },
          channelId: {
            type: 'string',
            title: 'Channel',
            'x-options': 'channels',
            'x-options-params': ['guildId'],
          },
        },
        required: ['guildId', 'channelId'],
      },
      outputs: {},
    },
  ],
};
const chatCatalog: Catalog = {
  ...testCatalog,
  services: [...testCatalog.services, chat],
};

/** Choices per options id; channels depend on the server. */
const chatOptions = vi.fn<ServicesApi['options']>(
  async (_serviceId, optionsId, query) => {
    if (optionsId === 'guilds') {
      return [
        { value: '111', label: 'My server' },
        { value: '333', label: 'Other server' },
      ];
    }
    return query.guildId === '111'
      ? [{ value: '222', label: '#general' }]
      : [{ value: '444', label: '#random' }];
  },
);

/** Opens the choices of the field labelled `label` and picks `option`. */
async function pick(label: string, option: string) {
  await userEvent.click(
    within(inspector()).getByRole('button', {
      name: new RegExp(`^Show the choices for ${label}`),
    }),
  );
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

const field = (label: string) =>
  within(inspector()).getByRole('combobox', { name: label });

describe('choices from the account', () => {
  beforeEach(() => {
    clearOptionsCache();
    chatOptions.mockClear();
  });

  it('lists the choices the server gives, and the ones that depend on another param', async () => {
    const { workflows } = renderApp('/workflows/new', {
      loggedIn: true,
      services: {
        catalog: vi.fn<ServicesApi['catalog']>(async () => chatCatalog),
        options: chatOptions,
      },
    });

    await addNode('New message');
    expect(inspector()).toHaveTextContent(
      'Choose Server first to see the choices.',
    );

    await pick('Server', 'My server');
    expect(field('Server')).toHaveValue('My server');
    expect(chatOptions).toHaveBeenCalledWith('chat', 'guilds', {});

    await pick('Channel', '#general');
    expect(field('Channel')).toHaveValue('#general');
    expect(chatOptions).toHaveBeenCalledWith('chat', 'channels', {
      guildId: '111',
    });

    await pick('Server', 'Other server');
    expect(field('Channel')).toHaveValue('');
    await pick('Channel', '#random');

    const canvas = screen.getByLabelText('Workflow canvas');
    expect(within(canvas).getByText('Other server')).toBeInTheDocument();
    expect(within(canvas).getByText('#random')).toBeInTheDocument();
    expect(within(canvas).queryByText('444')).not.toBeInTheDocument();

    await addNode('Post', 'chat');
    await pick('Server', 'My server');
    await userEvent.click(
      within(inspector()).getByRole('button', {
        name: 'Insert a value into Channel',
      }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: /trigger\.channelId/ }),
    );
    expect(field('Channel')).toHaveValue('{{ trigger.channelId }}');

    await userEvent.type(
      screen.getByRole('textbox', { name: 'Workflow name' }),
      'Echo',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(workflows.create).toHaveBeenCalled());
    const [, definition] = workflows.create.mock.calls[0]!;
    expect(definition.nodes[0]).toMatchObject({
      params: { guildId: '333', channelId: '444' },
    });
    expect(definition.nodes[1]).toMatchObject({
      params: { guildId: '111', channelId: '{{ trigger.channelId }}' },
    });
  });

  it('asks the server once for the choices that several nodes show', async () => {
    const node = {
      service: 'chat',
      params: { guildId: '111', channelId: '222' },
    };
    renderApp('/workflows/wf-1', {
      loggedIn: true,
      services: {
        catalog: vi.fn<ServicesApi['catalog']>(async () => chatCatalog),
        options: chatOptions,
      },
      workflows: {
        get: vi.fn<WorkflowsApi['get']>(async () => ({
          ...testWorkflow,
          definition: {
            nodes: [
              {
                id: 'trigger',
                type: 'trigger',
                action: 'new_message',
                ...node,
                ui: { x: 0, y: 0 },
              },
              {
                id: 'node_1',
                type: 'reaction',
                reaction: 'post',
                ...node,
                ui: { x: 240, y: 0 },
              },
              {
                id: 'node_2',
                type: 'reaction',
                reaction: 'post',
                ...node,
                ui: { x: 480, y: 0 },
              },
            ],
            edges: [
              { from: 'trigger', to: 'node_1' },
              { from: 'node_1', to: 'node_2' },
            ],
          },
        })),
      },
    });

    const canvas = await screen.findByLabelText('Workflow canvas');
    await waitFor(() =>
      expect(within(canvas).getAllByText('#general')).toHaveLength(3),
    );
    expect(within(canvas).getAllByText('My server')).toHaveLength(3);
    expect(chatOptions.mock.calls).toEqual([
      ['chat', 'guilds', {}],
      ['chat', 'channels', { guildId: '111' }],
    ]);
  });

  it('asks to connect the service, and still takes a typed value', async () => {
    const options = vi.fn<ServicesApi['options']>(async () => {
      throw new ServicesError('connection_required');
    });
    const { workflows } = renderApp('/workflows/new', {
      loggedIn: true,
      services: {
        catalog: vi.fn<ServicesApi['catalog']>(async () => chatCatalog),
        options,
      },
    });

    await addNode('New message');

    expect(
      await within(inspector()).findByRole('link', {
        name: 'Connect Chat to choose from a list.',
      }),
    ).toHaveAttribute('href', '/services');
    await userEvent.type(field('Server'), '111');
    expect(field('Server')).toHaveValue('111');

    await addNode('Send an email');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(inspector()).toHaveTextContent('This field is required.'),
    );
    expect(workflows.create).not.toHaveBeenCalled();
  });

  it('offers to try again when the choices could not be loaded', async () => {
    const options = vi
      .fn<ServicesApi['options']>()
      .mockRejectedValueOnce(new ServicesError('provider_error'))
      .mockResolvedValue([{ value: '111', label: 'My server' }]);
    renderApp('/workflows/new', {
      loggedIn: true,
      services: {
        catalog: vi.fn<ServicesApi['catalog']>(async () => chatCatalog),
        options,
      },
    });

    await addNode('New message');
    await within(inspector()).findByText(/Couldn't load the choices/);
    await userEvent.click(
      within(inspector()).getByRole('button', { name: 'Try again' }),
    );

    await pick('Server', 'My server');
    expect(field('Server')).toHaveValue('My server');
    const serverCalls = options.mock.calls.filter(([, id]) => id === 'guilds');
    expect(serverCalls).toHaveLength(2);
  });
});
