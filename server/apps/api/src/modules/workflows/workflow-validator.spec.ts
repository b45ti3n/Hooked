import { CATALOG } from '../catalog/catalog.data.js';
import type { Catalog, ServiceIcon } from '../catalog/catalog.types.js';
import { createDefinitionValidator, MAX_NODES } from './workflow-validator.js';

/** The validator never reads a service's icon. */
const icon: ServiceIcon = { svg: '', color: '#000000' };

/** The catalogue of the example in docs/api.md, section 8. */
const catalog: Catalog = {
  version: 'test',
  services: [
    {
      id: 'gmail',
      name: 'Gmail',
      description: '',
      icon,
      auth: { type: 'oauth2', provider: 'google' },
      actions: [
        {
          id: 'new_email',
          name: '',
          description: '',
          detection: 'polling',
          params: {
            type: 'object',
            properties: {
              from: { type: 'string', format: 'email' },
              subjectContains: { type: 'string' },
            },
            required: [],
          },
          outputs: { subject: {}, from: {}, body: {}, receivedAt: {} },
        },
      ],
      reactions: [
        {
          id: 'send_email',
          name: '',
          description: '',
          params: {
            type: 'object',
            properties: {
              to: { type: 'string', format: 'email' },
              subject: { type: 'string' },
              body: { type: 'string', 'x-multiline': true },
            },
            required: ['to', 'subject', 'body'],
          },
          outputs: { messageId: {} },
        },
      ],
    },
    {
      id: 'drive',
      name: 'Drive',
      description: '',
      icon,
      auth: { type: 'oauth2', provider: 'google' },
      actions: [],
      reactions: [
        {
          id: 'save_text_file',
          name: '',
          description: '',
          params: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              content: { type: 'string' },
            },
            required: ['name', 'content'],
          },
          outputs: { fileUrl: {}, fileName: {} },
        },
      ],
    },
    {
      id: 'discord',
      name: 'Discord',
      description: '',
      icon,
      auth: { type: 'oauth2', provider: 'discord' },
      actions: [],
      reactions: [
        {
          id: 'send_message',
          name: '',
          description: '',
          params: {
            type: 'object',
            properties: {
              channel: { type: 'string' },
              content: { type: 'string' },
            },
            required: ['channel', 'content'],
          },
          outputs: {},
        },
      ],
    },
  ],
  conditionOperators: CATALOG.conditionOperators,
};

const validate = createDefinitionValidator(catalog);

type Node = Record<string, unknown> & { id: string };
type Edge = { from: string; to: string; branch?: string };

const trigger = (params: object = { from: 'boss@example.com' }): Node => ({
  id: 'trigger',
  type: 'trigger',
  service: 'gmail',
  action: 'new_email',
  params,
  ui: { x: 0, y: 0 },
});
const saveFile = (id = 'node_1', params?: object): Node => ({
  id,
  type: 'reaction',
  service: 'drive',
  reaction: 'save_text_file',
  params: params ?? {
    name: '{{ trigger.subject }}.txt',
    content: '{{ trigger.body }}',
  },
});
const sendEmail = (id: string, params?: object): Node => ({
  id,
  type: 'reaction',
  service: 'gmail',
  reaction: 'send_email',
  params: params ?? { to: 'me@example.com', subject: 'Saved', body: 'Done' },
});
const condition = (id = 'cond', fields: object = {}): Node => ({
  id,
  type: 'condition',
  left: '{{ trigger.subject }}',
  operator: 'contains',
  right: 'urgent',
  ...fields,
});

/** The example of docs/api.md, section 8. */
const example = (): { nodes: Node[]; edges: Edge[] } => ({
  nodes: [
    trigger(),
    saveFile(),
    condition(),
    {
      id: 'node_2',
      type: 'reaction',
      service: 'discord',
      reaction: 'send_message',
      params: {
        channel: '1181',
        content: 'Urgent mail saved: {{ node_1.fileUrl }}',
      },
    },
    sendEmail('node_3', {
      to: 'me@example.com',
      subject: 'Saved: {{ trigger.subject }}',
      body: '{{ node_1.fileUrl }}',
    }),
  ],
  edges: [
    { from: 'trigger', to: 'node_1' },
    { from: 'node_1', to: 'cond' },
    { from: 'cond', to: 'node_2', branch: 'then' },
    { from: 'cond', to: 'node_3', branch: 'else' },
  ],
});

/** A chain: each node follows the one before it. */
const chain = (...nodes: Node[]): { nodes: Node[]; edges: Edge[] } => ({
  nodes,
  edges: nodes.slice(1).map((node, i) => ({ from: nodes[i].id, to: node.id })),
});

function errorsOf(definition: unknown) {
  const result = validate(definition);
  if (result.valid) throw new Error('Expected the definition to be invalid');
  return result.errors;
}

describe('createDefinitionValidator', () => {
  describe('valid definitions', () => {
    it('accepts the example of the API documentation as it is', () => {
      expect(validate(example())).toEqual({
        valid: true,
        definition: example(),
      });
    });

    it('accepts a condition with a single branch and a one-operand operator', () => {
      const definition = chain(
        trigger(),
        condition('cond', { operator: 'is_not_empty', right: undefined }),
        saveFile(),
      );
      definition.edges[1].branch = 'else';
      expect(validate(definition).valid).toBe(true);
    });

    it('defaults missing params to an empty object', () => {
      const { params: _, ...withoutParams } = trigger();
      const result = validate(chain(withoutParams as Node, saveFile()));
      expect(result.valid && result.definition.nodes[0]).toMatchObject({
        params: {},
      });
    });

    it('accepts a template where the schema expects a formatted string', () => {
      const definition = chain(
        trigger(),
        sendEmail('node_1', {
          to: '{{ trigger.from }}',
          subject: 'Re',
          body: 'Ok',
        }),
      );
      expect(validate(definition).valid).toBe(true);
    });

    it(`accepts ${MAX_NODES} nodes`, () => {
      const nodes = [trigger()];
      for (let i = 1; i < MAX_NODES; i++) nodes.push(sendEmail(`node_${i}`));
      expect(validate(chain(...nodes)).valid).toBe(true);
    });
  });

  describe('shape', () => {
    it('reports missing lists', () => {
      expect(errorsOf({})).toEqual([
        { path: '/nodes', code: 'required' },
        { path: '/edges', code: 'required' },
      ]);
    });

    it('says which node types exist', () => {
      expect(
        errorsOf({ nodes: [{ id: 'x', type: 'loop' }], edges: [] }),
      ).toEqual([
        {
          path: '/nodes/0/type',
          nodeId: 'x',
          code: 'invalid_value',
          params: { allowed: ['trigger', 'reaction', 'condition'] },
        },
      ]);
    });

    it('reports missing fields, wrong types and unknown fields, with the node id', () => {
      const { service: _, ...noService } = saveFile();
      const definition = {
        nodes: [
          { ...trigger(), action: 3 },
          noService,
          { ...condition(), extra: 1 },
        ],
        edges: [{ from: 'trigger', to: 'node_1', branch: 'maybe' }],
      };
      expect(errorsOf(definition)).toEqual([
        { path: '/nodes/0/action', nodeId: 'trigger', code: 'invalid_type' },
        { path: '/nodes/1/service', nodeId: 'node_1', code: 'required' },
        { path: '/nodes/2/extra', nodeId: 'cond', code: 'unknown_field' },
        {
          path: '/edges/0/branch',
          code: 'invalid_value',
          params: { allowed: ['then', 'else'] },
        },
      ]);
    });

    it('keeps the canvas position as it is', () => {
      const definition = chain(
        { ...trigger(), ui: { x: 1, y: 2, zoom: [1] } },
        saveFile(),
      );
      const result = validate(definition);
      expect(result.valid && result.definition.nodes[0].ui).toEqual({
        x: 1,
        y: 2,
        zoom: [1],
      });
    });
  });

  describe('rules', () => {
    it('1: node ids are unique and well formed', () => {
      const definition = chain(
        trigger(),
        saveFile('Node-1'),
        sendEmail('node_2'),
      );
      definition.nodes.push(sendEmail('node_2'));
      definition.edges.push({ from: 'Node-1', to: 'node_2' });
      expect(errorsOf(definition)).toEqual(
        expect.arrayContaining([
          {
            path: '/nodes/1/id',
            nodeId: 'Node-1',
            code: 'invalid_node_id',
            params: { pattern: '^[a-z][a-z0-9_]{0,31}$' },
          },
          { path: '/nodes/3/id', nodeId: 'node_2', code: 'duplicate_node_id' },
        ]),
      );
    });

    it('2: exactly one trigger', () => {
      expect(errorsOf(chain(saveFile()))).toContainEqual({
        path: '/nodes',
        code: 'trigger_count',
        params: { count: 0 },
      });
      const twoTriggers = chain(trigger(), saveFile());
      twoTriggers.nodes.push({ ...trigger(), id: 'other' });
      expect(errorsOf(twoTriggers)).toContainEqual({
        path: '/nodes',
        code: 'trigger_count',
        params: { count: 2 },
      });
    });

    it('2: the trigger has id "trigger" and no edge into it', () => {
      expect(
        errorsOf(chain({ ...trigger(), id: 'start' }, saveFile())),
      ).toEqual([
        {
          path: '/nodes/0/id',
          nodeId: 'start',
          code: 'invalid_node_id',
          params: { expected: 'trigger' },
        },
      ]);
      const loop = chain(trigger(), saveFile());
      loop.edges.push({ from: 'node_1', to: 'trigger' });
      expect(errorsOf(loop)).toContainEqual({
        path: '/edges/1/to',
        code: 'edge_into_trigger',
      });
    });

    it('3: at least one reaction', () => {
      const definition = chain(trigger(), condition());
      definition.edges[0] = { from: 'trigger', to: 'cond' };
      expect(errorsOf(definition)).toContainEqual({
        path: '/nodes',
        code: 'no_reaction',
      });
    });

    it('4: edges join existing, distinct nodes', () => {
      const definition = chain(trigger(), saveFile());
      definition.edges.push(
        { from: 'node_1', to: 'ghost' },
        { from: 'node_1', to: 'node_1' },
      );
      expect(errorsOf(definition)).toEqual([
        {
          path: '/edges/1/to',
          code: 'unknown_node',
          params: { nodeId: 'ghost' },
        },
        { path: '/edges/2', code: 'self_edge' },
      ]);
    });

    it('5: branches never merge', () => {
      const definition = chain(trigger(), condition(), saveFile());
      definition.nodes.push(sendEmail('node_2'));
      definition.edges = [
        { from: 'trigger', to: 'cond' },
        { from: 'cond', to: 'node_1', branch: 'then' },
        { from: 'cond', to: 'node_2', branch: 'else' },
        { from: 'node_2', to: 'node_1' },
      ];
      expect(errorsOf(definition)).toEqual([
        {
          path: '/nodes/2',
          nodeId: 'node_1',
          code: 'multiple_parents',
          params: { count: 2 },
        },
      ]);
    });

    it('6: triggers and reactions have one child, without branch', () => {
      const definition = chain(trigger(), saveFile(), sendEmail('node_2'));
      definition.nodes.push(sendEmail('node_3'));
      definition.edges.push({ from: 'node_1', to: 'node_3', branch: 'then' });
      expect(errorsOf(definition)).toEqual([
        {
          path: '/nodes/1',
          nodeId: 'node_1',
          code: 'multiple_children',
          params: { count: 2 },
        },
        { path: '/edges/2/branch', code: 'unexpected_branch' },
      ]);
    });

    it('7: at most one condition', () => {
      const definition = chain(
        trigger(),
        condition('c1'),
        condition('c2'),
        saveFile(),
      );
      definition.edges[1].branch = 'then';
      definition.edges[2].branch = 'then';
      expect(errorsOf(definition)).toEqual([
        {
          path: '/nodes',
          code: 'condition_count',
          params: { max: 1, count: 2 },
        },
      ]);
    });

    it.each<[string, Edge[]]>([
      ['no branch', []],
      ['an edge without branch', [{ from: 'cond', to: 'node_1' }]],
      [
        'twice the same branch',
        [
          { from: 'cond', to: 'node_1', branch: 'then' },
          { from: 'cond', to: 'node_2', branch: 'then' },
        ],
      ],
    ])(
      '8: a condition has one or two distinct branches (%s)',
      (_, branches) => {
        const definition = {
          nodes: [trigger(), condition(), saveFile(), sendEmail('node_2')],
          edges: [{ from: 'trigger', to: 'cond' }, ...branches],
        };
        expect(errorsOf(definition)).toContainEqual(
          expect.objectContaining({
            path: '/nodes/1',
            code: 'condition_branches',
          }),
        );
      },
    );

    it('9: every node is reachable from the trigger, which rules out cycles', () => {
      const definition = chain(trigger(), saveFile());
      definition.nodes.push(sendEmail('node_2'), sendEmail('node_3'));
      definition.edges.push(
        { from: 'node_2', to: 'node_3' },
        { from: 'node_3', to: 'node_2' },
      );
      expect(errorsOf(definition)).toEqual([
        { path: '/nodes/2', nodeId: 'node_2', code: 'unreachable_node' },
        { path: '/nodes/3', nodeId: 'node_3', code: 'unreachable_node' },
      ]);
    });

    it('10: services, actions and reactions exist in the catalogue', () => {
      const definition = chain(
        { ...trigger(), action: 'send_email' },
        { ...saveFile(), service: 'dropbox' },
        { ...sendEmail('node_2'), reaction: 'new_email' },
      );
      expect(errorsOf(definition)).toEqual([
        {
          path: '/nodes/0/action',
          nodeId: 'trigger',
          code: 'unknown_action',
          params: { service: 'gmail', action: 'send_email' },
        },
        {
          path: '/nodes/1/service',
          nodeId: 'node_1',
          code: 'unknown_service',
          params: { service: 'dropbox' },
        },
        {
          path: '/nodes/2/reaction',
          nodeId: 'node_2',
          code: 'unknown_reaction',
          params: { service: 'gmail', reaction: 'new_email' },
        },
      ]);
    });

    it('11: params match the JSON Schema of the catalogue', () => {
      const definition = chain(
        trigger({ from: 'not an email' }),
        sendEmail('node_1', { to: 'me@example.com', subject: 42 }),
      );
      expect(errorsOf(definition)).toEqual([
        expect.objectContaining({
          path: '/nodes/0/params/from',
          nodeId: 'trigger',
          code: 'invalid_params',
          params: expect.objectContaining({
            keyword: 'format',
            format: 'email',
          }),
        }),
        expect.objectContaining({
          path: '/nodes/1/params/body',
          code: 'invalid_params',
          params: expect.objectContaining({
            keyword: 'required',
            missingProperty: 'body',
          }),
        }),
        expect.objectContaining({
          path: '/nodes/1/params/subject',
          code: 'invalid_params',
          params: expect.objectContaining({ keyword: 'type', type: 'string' }),
        }),
      ]);
    });

    it('12: the operator exists and has its operands', () => {
      const unknown = example();
      unknown.nodes[2] = condition('cond', { operator: 'matches' });
      expect(errorsOf(unknown)).toEqual([
        {
          path: '/nodes/2/operator',
          nodeId: 'cond',
          code: 'unknown_operator',
          params: { operator: 'matches' },
        },
      ]);
      const missing = example();
      missing.nodes[2] = condition('cond', { right: undefined });
      expect(errorsOf(missing)).toEqual([
        {
          path: '/nodes/2/right',
          nodeId: 'cond',
          code: 'missing_operand',
          params: { operator: 'contains' },
        },
      ]);
    });

    it('13: a reference points to an output of a node upstream', () => {
      const definition = example();
      definition.nodes[3].params = {
        channel: '1',
        content: '{{ node_1.fileId }}',
      };
      definition.nodes[4].params = {
        to: 'me@example.com',
        subject: '{{ node_2.messageId }}',
        body: '{{ nobody.x }} {{ cond.result }}',
      };
      expect(errorsOf(definition)).toEqual([
        {
          path: '/nodes/3/params/content',
          nodeId: 'node_2',
          code: 'unknown_reference',
          params: {
            reference: 'node_1.fileId',
            available: ['fileUrl', 'fileName'],
          },
        },
        {
          path: '/nodes/4/params/subject',
          nodeId: 'node_3',
          code: 'reference_not_upstream',
          params: { reference: 'node_2.messageId' },
        },
        {
          path: '/nodes/4/params/body',
          nodeId: 'node_3',
          code: 'unknown_reference',
          params: { reference: 'nobody.x' },
        },
      ]);
    });

    it('13: a node cannot reference itself, and conditions are checked too', () => {
      const definition = example();
      definition.nodes[1].params = {
        name: 'a',
        content: '{{ node_1.fileUrl }}',
      };
      definition.nodes[2] = condition('cond', {
        left: '{{ node_3.messageId }}',
      });
      expect(errorsOf(definition).map((e) => [e.path, e.code])).toEqual([
        ['/nodes/1/params/content', 'reference_not_upstream'],
        ['/nodes/2/left', 'reference_not_upstream'],
      ]);
    });

    it('templates only hold a node id and a key path', () => {
      const definition = chain(
        trigger(),
        saveFile('node_1', {
          name: '{{ trigger.subject | upper }}',
          content: '{{ trigger.body }} {{ unclosed',
        }),
      );
      expect(errorsOf(definition)).toEqual([
        {
          path: '/nodes/1/params/name',
          nodeId: 'node_1',
          code: 'invalid_template',
          params: { template: '{{ trigger.subject | upper }}' },
        },
        {
          path: '/nodes/1/params/content',
          nodeId: 'node_1',
          code: 'invalid_template',
          params: { template: '{{ trigger.body }} {{ unclosed' },
        },
      ]);
    });

    it('14: at most 50 nodes', () => {
      const nodes = [trigger()];
      for (let i = 1; i <= MAX_NODES; i++) nodes.push(sendEmail(`node_${i}`));
      expect(errorsOf(chain(...nodes))).toEqual([
        { path: '/nodes', code: 'too_many_nodes', params: { max: MAX_NODES } },
      ]);
    });
  });

  describe('cascades', () => {
    it('does not follow references through a broken graph', () => {
      const definition = example();
      definition.edges[0] = { from: 'trigger', to: 'ghost' };
      expect(errorsOf(definition).map((e) => [e.code, e.nodeId])).toEqual([
        ['unknown_node', undefined],
        ['unreachable_node', 'node_1'],
        ['unreachable_node', 'cond'],
        ['unreachable_node', 'node_2'],
        ['unreachable_node', 'node_3'],
      ]);
    });

    it('does not report every node unreachable when there is no trigger', () => {
      const definition = chain(saveFile(), sendEmail('node_2'));
      expect(errorsOf(definition).map((e) => e.code)).toEqual([
        'trigger_count',
      ]);
    });
  });

  it('compiles the real catalogue', () => {
    const real = createDefinitionValidator(CATALOG);
    const result = real(
      chain(
        {
          id: 'trigger',
          type: 'trigger',
          service: 'timer',
          action: 'every_n_minutes',
          params: { minutes: 5 },
        },
        {
          id: 'node_1',
          type: 'reaction',
          service: 'discord',
          reaction: 'send_message',
          params: {
            guildId: '1180000000000000000',
            channelId: '1180000000000000001',
            content: 'Fired at {{ trigger.firedAt }}',
          },
        },
      ),
    );
    expect(result.valid).toBe(true);
  });
});
