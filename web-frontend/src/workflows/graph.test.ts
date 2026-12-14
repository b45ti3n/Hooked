import { describe, expect, it } from 'vitest';
import { testCatalog } from '../test/fakeServicesApi';
import { testWorkflow } from '../test/fakeWorkflowsApi';
import {
  bridgeEdges,
  canConnect,
  createNode,
  emptyDefinition,
  makeEdge,
  matchesQuery,
  moveEarlier,
  nextReactionId,
  nodeChoices,
  referencesFor,
  toDefinition,
  toFlow,
  validateDefinition,
  withNodeIds,
  type FlowNode,
} from './graph';
import type { WorkflowDefinition, WorkflowNode } from './types';

const reaction = (
  id: string,
  params: Record<string, unknown> = {},
): WorkflowNode => ({
  id,
  type: 'reaction',
  service: 'gmail',
  reaction: 'send_email',
  params: { to: 'a@b.c', subject: 's', body: 'b', ...params },
});
const condition: WorkflowNode = {
  id: 'condition',
  type: 'condition',
  left: '{{ trigger.subject }}',
  operator: 'contains',
  right: 'urgent',
};
const trigger = testWorkflow.definition.nodes[0]!;

/** trigger → node_1 → condition, then → node_2, else → node_3. */
const branched: WorkflowDefinition = {
  nodes: [
    trigger,
    reaction('node_1'),
    condition,
    reaction('node_2'),
    reaction('node_3'),
  ],
  edges: [
    { from: 'trigger', to: 'node_1' },
    { from: 'node_1', to: 'condition' },
    { from: 'condition', to: 'node_2', branch: 'then' },
    { from: 'condition', to: 'node_3', branch: 'else' },
  ],
};

describe('toFlow / toDefinition', () => {
  it('round-trips a definition, keeping branches and positions', () => {
    const { nodes, edges } = toFlow(testWorkflow.definition);
    expect(toDefinition(nodes, edges)).toEqual(testWorkflow.definition);
  });

  it('lays out nodes saved without a position, else branch one row down', () => {
    const { nodes } = toFlow(branched);
    const at = (id: string) => nodes.find((n) => n.id === id)!.position;
    expect(at('node_1').x).toBeGreaterThan(at('trigger').x);
    expect(at('node_2').y).toBe(at('trigger').y);
    expect(at('node_3').y).toBeGreaterThan(at('node_2').y);
    expect(toDefinition(nodes, toFlow(branched).edges).edges).toEqual(
      branched.edges,
    );
  });

  it('lets the trigger be deleted, to replace it with another', () => {
    const { nodes } = toFlow(branched);
    expect(nodes.find((n) => n.id === 'trigger')!.deletable).toBeUndefined();
  });
});

describe('nextReactionId', () => {
  it('takes the first free node_<n>', () => {
    expect(
      nextReactionId([{ id: 'trigger' }, { id: 'node_1' }, { id: 'node_3' }]),
    ).toBe('node_2');
  });
});

describe('canConnect', () => {
  const { nodes, edges } = toFlow({
    nodes: [
      trigger,
      reaction('node_1'),
      condition,
      reaction('node_2'),
      reaction('node_3'),
    ],
    edges: [
      { from: 'trigger', to: 'node_1' },
      { from: 'condition', to: 'node_2', branch: 'then' },
    ],
  });

  it('allows a free output into a node without a parent', () => {
    expect(canConnect('node_1', 'condition', null, nodes, edges)).toBe(true);
    expect(canConnect('condition', 'node_3', 'else', nodes, edges)).toBe(true);
  });

  it('refuses edges into the trigger or into a node that has a parent', () => {
    expect(canConnect('node_1', 'trigger', null, nodes, edges)).toBe(false);
    expect(canConnect('node_3', 'node_1', null, nodes, edges)).toBe(false);
  });

  it('refuses a second output out of a reaction, or a used branch', () => {
    expect(canConnect('trigger', 'node_3', null, nodes, edges)).toBe(false);
    expect(canConnect('condition', 'node_3', 'then', nodes, edges)).toBe(false);
  });

  it('refuses cycles and self edges', () => {
    expect(canConnect('node_2', 'condition', null, nodes, edges)).toBe(false);
    expect(canConnect('node_3', 'node_3', null, nodes, edges)).toBe(false);
  });
});

describe('referencesFor', () => {
  it('offers the outputs of the nodes before, trigger first', () => {
    const { nodes, edges } = toFlow(branched);
    expect(
      referencesFor('node_3', nodes, edges, testCatalog).map((r) => r.template),
    ).toEqual([
      '{{ trigger.subject }}',
      '{{ trigger.from }}',
      '{{ node_1.messageId }}',
      '{{ condition.result }}',
    ]);
    expect(referencesFor('trigger', nodes, edges, testCatalog)).toEqual([]);
  });
});

describe('validateDefinition', () => {
  it('accepts a complete workflow', () => {
    expect(validateDefinition(branched, testCatalog)).toEqual([]);
  });

  it('asks for a trigger and a reaction on a new workflow', () => {
    expect(
      validateDefinition(emptyDefinition(), testCatalog).map((i) => i.code),
    ).toEqual(['trigger_count', 'no_reaction']);
  });

  it('only asks for the trigger when there is none, not to link every node', () => {
    const definition: WorkflowDefinition = {
      nodes: [reaction('node_1')],
      edges: [],
    };
    expect(
      validateDefinition(definition, testCatalog).map((i) => i.code),
    ).toEqual(['trigger_count']);
  });

  it('points at missing params, unlinked nodes and bad references', () => {
    const definition: WorkflowDefinition = {
      nodes: [
        trigger,
        reaction('node_1', {
          to: '',
          body: '{{ node_2.messageId }}',
          subject: '{{ trigger.nope }}',
        }),
        reaction('node_2'),
      ],
      edges: [{ from: 'trigger', to: 'node_1' }],
    };
    expect(validateDefinition(definition, testCatalog)).toEqual([
      { code: 'required', nodeId: 'node_1', path: '/nodes/1/params/to' },
      expect.objectContaining({
        code: 'unknown_reference',
        path: '/nodes/1/params/subject',
      }),
      expect.objectContaining({
        code: 'reference_not_upstream',
        path: '/nodes/1/params/body',
      }),
      { code: 'unreachable_node', nodeId: 'node_2', path: '/nodes/2' },
    ]);
  });

  it('needs a branch out of a condition, and the right operand of a binary test', () => {
    const definition: WorkflowDefinition = {
      nodes: [trigger, reaction('node_1'), { ...condition, right: '' }],
      edges: [
        { from: 'trigger', to: 'node_1' },
        { from: 'node_1', to: 'condition' },
      ],
    };
    expect(
      validateDefinition(definition, testCatalog).map((i) => i.code),
    ).toEqual(['missing_operand', 'condition_branches']);
  });
});

describe('withNodeIds', () => {
  it('finds the node of a server issue from its path', () => {
    expect(
      withNodeIds(
        [{ code: 'invalid_params', path: '/nodes/3/params/content' }],
        branched,
      ),
    ).toEqual([
      {
        code: 'invalid_params',
        path: '/nodes/3/params/content',
        nodeId: 'node_2',
      },
    ]);
  });
});

describe('bridgeEdges', () => {
  it('links the nodes around a deleted reaction', () => {
    const { nodes, edges } = toFlow(branched);
    const node1 = nodes.find((n) => n.id === 'node_1')!;
    const deleted = edges.filter(
      (e) => e.source === 'node_1' || e.target === 'node_1',
    );
    expect(bridgeEdges([node1], deleted)).toEqual([
      makeEdge('trigger', 'condition'),
    ]);
  });

  it('keeps the branch when the deleted reaction hung from a condition', () => {
    const def: WorkflowDefinition = {
      nodes: [...branched.nodes, reaction('node_4')],
      edges: [...branched.edges, { from: 'node_3', to: 'node_4' }],
    };
    const { nodes, edges } = toFlow(def);
    const deleted = edges.filter(
      (e) => e.source === 'node_3' || e.target === 'node_3',
    );
    expect(
      bridgeEdges([nodes.find((n) => n.id === 'node_3')!], deleted),
    ).toEqual([makeEdge('condition', 'node_4', 'else')]);
  });
});

describe('moveEarlier', () => {
  const chain: WorkflowDefinition = {
    nodes: [
      trigger,
      reaction('node_1'),
      reaction('node_2'),
      reaction('node_3'),
    ],
    edges: [
      { from: 'trigger', to: 'node_1' },
      { from: 'node_1', to: 'node_2' },
      { from: 'node_2', to: 'node_3' },
    ],
  };
  /** Node ids along the chain, from the trigger. */
  const order = (edges: ReturnType<typeof toFlow>['edges']) => {
    const ids = ['trigger'];
    for (;;) {
      const next = edges.find((e) => e.source === ids.at(-1))?.target;
      if (!next) return ids;
      ids.push(next);
    }
  };

  it('swaps a reaction with the one before it', () => {
    const { nodes, edges } = toFlow(chain);
    const moved = moveEarlier('node_2', nodes, edges)!;
    expect(order(moved.edges)).toEqual([
      'trigger',
      'node_2',
      'node_1',
      'node_3',
    ]);
    const at = (list: FlowNode[], id: string) =>
      list.find((n) => n.id === id)!.position;
    expect(at(moved.nodes, 'node_2')).toEqual(at(nodes, 'node_1'));
  });

  it("can't move a reaction before the trigger", () => {
    const { nodes, edges } = toFlow(chain);
    expect(moveEarlier('node_1', nodes, edges)).toBeNull();
  });
});

describe('nodeChoices', () => {
  const allowAll = { trigger: true, condition: true };

  it('lists every trigger, then every reaction, then the condition', () => {
    expect(
      nodeChoices(testCatalog, allowAll, 'Condition', 'A test').map(
        (e) => e.key,
      ),
    ).toEqual([
      'trigger:gmail:new_email',
      'trigger:timer:every_day',
      'reaction:gmail:send_email',
      'condition',
    ]);
  });

  it('leaves out what the workflow can no longer take', () => {
    expect(
      nodeChoices(
        testCatalog,
        { trigger: false, condition: false },
        'Condition',
        'A test',
      ).map((e) => e.key),
    ).toEqual(['reaction:gmail:send_email']);
  });
});

describe('matchesQuery', () => {
  it('keeps every node of a service from its name, in any case', () => {
    expect(matchesQuery('Discord Send a message Reaction', 'discord')).toBe(
      true,
    );
    expect(matchesQuery('Gmail Send an email Reaction', 'discord')).toBe(false);
  });

  it('needs every word, in any order, and ignores accents', () => {
    expect(matchesQuery('Discord Send a message', 'message discord')).toBe(
      true,
    );
    expect(matchesQuery('Discord Send a message', 'discord email')).toBe(false);
    expect(matchesQuery('Déclencheur Gmail', 'declencheur')).toBe(true);
    expect(matchesQuery('Anything', '  ')).toBe(true);
  });
});

describe('createNode', () => {
  it('gives the trigger its fixed id, and a reaction the first free one', () => {
    const nodes = [{ id: 'trigger' }, { id: 'node_1' }];
    expect(
      createNode(
        { kind: 'trigger', service: 'gmail', action: 'new_email' },
        [],
        'contains',
      ),
    ).toEqual({
      id: 'trigger',
      type: 'trigger',
      service: 'gmail',
      action: 'new_email',
      params: {},
    });
    expect(
      createNode(
        { kind: 'reaction', service: 'gmail', reaction: 'send_email' },
        nodes,
        'contains',
      ),
    ).toMatchObject({ id: 'node_2', reaction: 'send_email' });
    expect(createNode({ kind: 'condition' }, nodes, 'contains')).toEqual({
      id: 'condition',
      type: 'condition',
      left: '',
      operator: 'contains',
      right: '',
    });
  });
});
