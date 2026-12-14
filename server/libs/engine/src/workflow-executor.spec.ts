import type { ReactionHandler } from '@app/connectors';
import type { NodeResult } from './run-result.js';
import type {
  WorkflowDefinition,
  WorkflowNode,
} from './workflow-definition.js';
import { executeWorkflow, type ReactionLookup } from './workflow-executor.js';

const NOW = new Date('2026-12-07T08:00:00Z');
const PAYLOAD = { subject: 'urgent: invoice', count: 3 };

const trigger: WorkflowNode = {
  id: 'trigger',
  type: 'trigger',
  service: 'timer',
  action: 'schedule',
  params: {},
};

function reaction(
  id: string,
  params: Record<string, unknown> = {},
  name = 'send',
): WorkflowNode {
  return { id, type: 'reaction', service: 'test', reaction: name, params };
}

function condition(
  left: string | number | boolean,
  operator: string,
  right?: string | number | boolean,
): WorkflowNode {
  return { id: 'cond', type: 'condition', left, operator, right };
}

/** trigger → a → b, in a straight line. */
function chain(...nodes: WorkflowNode[]): WorkflowDefinition {
  const all = [trigger, ...nodes];
  return {
    nodes: all,
    edges: all.slice(1).map((node, i) => ({ from: all[i].id, to: node.id })),
  };
}

/** trigger → cond → then: yes, else: no. */
function branching(cond: WorkflowNode): WorkflowDefinition {
  return {
    nodes: [trigger, cond, reaction('yes'), reaction('no')],
    edges: [
      { from: 'trigger', to: 'cond' },
      { from: 'cond', to: 'yes', branch: 'then' },
      { from: 'cond', to: 'no', branch: 'else' },
    ],
  };
}

function registry(
  handlers: Record<string, ReactionHandler> = {},
): ReactionLookup & { calls: [string, Record<string, unknown>][] } {
  const calls: [string, Record<string, unknown>][] = [];
  return {
    calls,
    getReaction(serviceId, reactionId) {
      if (serviceId !== 'test' || !handlers[reactionId]) {
        throw new Error(
          `The service ${serviceId} has no reaction ${reactionId}`,
        );
      }
      return async (params, context) => {
        calls.push([reactionId, params]);
        return handlers[reactionId](params, context);
      };
    },
  };
}

const echo: ReactionHandler = async (params) => ({
  messageId: `id-${typeof params.content === 'string' ? params.content : ''}`,
});

function run(
  definition: WorkflowDefinition,
  reactions: ReactionLookup,
  extra: {
    accessToken?: (serviceId: string) => Promise<string>;
    timeoutMs?: number;
    onNodeFinished?: (r: NodeResult, seq: number) => Promise<void>;
  } = {},
) {
  return executeWorkflow(definition, PAYLOAD, {
    reactions,
    now: () => NOW,
    ...extra,
  });
}

const statuses = (nodes: NodeResult[]) =>
  nodes.map((node) => [node.nodeId, node.status]);

describe('executeWorkflow', () => {
  it('runs a chain of reactions, feeding each the outputs of the nodes before it', async () => {
    const reactions = registry({ send: echo });
    const result = await run(
      chain(
        reaction('a', {
          content: '{{ trigger.subject }} x{{ trigger.count }}',
        }),
        reaction('b', { content: 'after {{ a.messageId }}', keep: 42 }),
      ),
      reactions,
    );

    expect(result.status).toBe('succeeded');
    expect(result.error).toBeUndefined();
    expect(reactions.calls).toEqual([
      ['send', { content: 'urgent: invoice x3' }],
      ['send', { content: 'after id-urgent: invoice x3', keep: 42 }],
    ]);
    expect(result.nodes).toEqual([
      {
        nodeId: 'trigger',
        type: 'trigger',
        status: 'succeeded',
        output: PAYLOAD,
        startedAt: NOW,
        finishedAt: NOW,
      },
      {
        nodeId: 'a',
        type: 'reaction',
        status: 'succeeded',
        input: { content: 'urgent: invoice x3' },
        output: { messageId: 'id-urgent: invoice x3' },
        startedAt: NOW,
        finishedAt: NOW,
      },
      expect.objectContaining({ nodeId: 'b', status: 'succeeded' }),
    ]);
  });

  it('runs the two reactions of a real Discord-like chain: send then edit', async () => {
    const reactions = registry({
      send: async () => ({ messageId: '111' }),
      edit: async (params) => ({ messageId: params.messageId }),
    });
    const result = await run(
      chain(
        reaction('sent', { content: 'Hi' }, 'send'),
        reaction(
          'edited',
          { messageId: '{{ sent.messageId }}', content: 'Bye' },
          'edit',
        ),
      ),
      reactions,
    );
    expect(result.status).toBe('succeeded');
    expect(reactions.calls[1]).toEqual([
      'edit',
      { messageId: '111', content: 'Bye' },
    ]);
  });

  describe('conditions', () => {
    it('takes the then branch when the condition holds, and skips the else branch', async () => {
      const reactions = registry({ send: echo });
      const result = await run(
        branching(condition('{{ trigger.subject }}', 'contains', 'urgent')),
        reactions,
      );

      expect(result.status).toBe('succeeded');
      expect(statuses(result.nodes)).toEqual([
        ['trigger', 'succeeded'],
        ['cond', 'succeeded'],
        ['yes', 'succeeded'],
        ['no', 'skipped'],
      ]);
      expect(result.nodes[1]).toMatchObject({
        input: {
          left: 'urgent: invoice',
          right: 'urgent',
          operator: 'contains',
        },
        output: { result: true },
      });
    });

    it('takes the else branch when the condition does not hold', async () => {
      const result = await run(
        branching(condition('{{ trigger.count }}', 'greater_than', 10)),
        registry({ send: echo }),
      );
      expect(statuses(result.nodes)).toEqual([
        ['trigger', 'succeeded'],
        ['cond', 'succeeded'],
        ['no', 'succeeded'],
        ['yes', 'skipped'],
      ]);
      expect(result.nodes[1].output).toEqual({ result: false });
    });

    it('ends the run successfully on an empty branch', async () => {
      const definition: WorkflowDefinition = {
        nodes: [
          trigger,
          condition('{{ trigger.count }}', 'equals', 0),
          reaction('yes'),
        ],
        edges: [
          { from: 'trigger', to: 'cond' },
          { from: 'cond', to: 'yes', branch: 'then' },
        ],
      };
      const result = await run(definition, registry({ send: echo }));
      expect(result.status).toBe('succeeded');
      expect(statuses(result.nodes)).toEqual([
        ['trigger', 'succeeded'],
        ['cond', 'succeeded'],
        ['yes', 'skipped'],
      ]);
    });

    it('lets a condition read the outputs of a reaction before it', async () => {
      const definition = branching(
        condition('{{ a.messageId }}', 'starts_with', 'id-'),
      );
      definition.nodes.splice(1, 0, reaction('a', { content: 'x' }));
      definition.edges[0] = { from: 'trigger', to: 'a' };
      definition.edges.push({ from: 'a', to: 'cond' });

      const result = await run(definition, registry({ send: echo }));
      expect(statuses(result.nodes).slice(0, 4)).toEqual([
        ['trigger', 'succeeded'],
        ['a', 'succeeded'],
        ['cond', 'succeeded'],
        ['yes', 'succeeded'],
      ]);
    });

    it('fails the run when the condition cannot be evaluated', async () => {
      const reactions = registry({ send: echo });
      const result = await run(
        branching(condition('{{ trigger.missing }}', 'equals', 'x')),
        reactions,
      );
      expect(result).toMatchObject({
        status: 'failed',
        error: {
          nodeId: 'cond',
          message: 'Missing value for {{ trigger.missing }}',
        },
      });
      expect(statuses(result.nodes)).toEqual([
        ['trigger', 'succeeded'],
        ['cond', 'failed'],
        ['yes', 'skipped'],
        ['no', 'skipped'],
      ]);
      expect(reactions.calls).toEqual([]);
    });
  });

  describe('failures', () => {
    it('fails the node whose reaction throws, and skips every node after it', async () => {
      const reactions = registry({
        send: echo,
        boom: async () => {
          throw new Error('Discord answered 403');
        },
      });
      const result = await run(
        chain(
          reaction('a', { content: 'x' }),
          reaction('b', { content: 'y' }, 'boom'),
          reaction('c'),
        ),
        reactions,
      );

      expect(result).toMatchObject({
        status: 'failed',
        error: { nodeId: 'b', message: 'Discord answered 403' },
      });
      expect(result.nodes[2]).toEqual({
        nodeId: 'b',
        type: 'reaction',
        status: 'failed',
        input: { content: 'y' },
        error: 'Discord answered 403',
        startedAt: NOW,
        finishedAt: NOW,
      });
      expect(statuses(result.nodes)).toEqual([
        ['trigger', 'succeeded'],
        ['a', 'succeeded'],
        ['b', 'failed'],
        ['c', 'skipped'],
      ]);
      expect(result.nodes[3]).toEqual({
        nodeId: 'c',
        type: 'reaction',
        status: 'skipped',
      });
      expect(reactions.calls.map(([name]) => name)).toEqual(['send', 'boom']);
    });

    it('fails a node with a missing value before calling its connector', async () => {
      const reactions = registry({ send: echo });
      const result = await run(
        chain(
          reaction('a', {
            content: '{{ trigger.nope }}',
            title: '{{ trigger.cc }}',
          }),
        ),
        reactions,
      );
      expect(result.error).toEqual({
        nodeId: 'a',
        message:
          'Missing values for {{ trigger.nope }} in content, {{ trigger.cc }} in title',
      });
      expect(result.nodes[1].input).toBeUndefined();
      expect(reactions.calls).toEqual([]);
    });

    it('fails a node whose reaction is unknown', async () => {
      const result = await run(
        chain(reaction('a', {}, 'gone')),
        registry({ send: echo }),
      );
      expect(result.error).toEqual({
        nodeId: 'a',
        message: 'The service test has no reaction gone',
      });
    });

    it('fails a node whose reaction takes longer than the timeout', async () => {
      const result = await run(
        chain(reaction('a', {}, 'slow'), reaction('b')),
        registry({ send: echo, slow: () => new Promise(() => {}) }),
        { timeoutMs: 20 },
      );
      expect(result.error).toEqual({
        nodeId: 'a',
        message: 'Timed out after 20ms',
      });
      expect(statuses(result.nodes)).toEqual([
        ['trigger', 'succeeded'],
        ['a', 'failed'],
        ['b', 'skipped'],
      ]);
    });

    it('aborts the signal of a reaction that times out, so its requests stop', async () => {
      let signal: AbortSignal | undefined;
      const result = await run(
        chain(reaction('a', {}, 'slow')),
        registry({
          slow: (_params, context) => {
            signal = context.signal;
            return new Promise(() => {});
          },
        }),
        { timeoutMs: 20 },
      );
      expect(result.error?.message).toBe('Timed out after 20ms');
      expect(signal?.aborted).toBe(true);
    });

    it('reports the timeout, not the abort error, when the request is cancelled', async () => {
      const result = await run(
        chain(reaction('a', {}, 'fetching')),
        registry({
          fetching: (_params, { signal }) =>
            new Promise((_, reject) => {
              signal.addEventListener('abort', () =>
                reject(
                  new DOMException('This operation was aborted', 'AbortError'),
                ),
              );
            }),
        }),
        { timeoutMs: 20 },
      );
      expect(result.error?.message).toBe('Timed out after 20ms');
    });

    it('leaves the signal alone when the reaction finishes in time', async () => {
      let signal: AbortSignal | undefined;
      await run(
        chain(reaction('a', {}, 'quick')),
        registry({
          quick: async (_params, context) => {
            signal = context.signal;
            return {};
          },
        }),
        { timeoutMs: 20 },
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(signal?.aborted).toBe(false);
    });

    it('stores "Unknown error" for something thrown that is not an Error', async () => {
      const result = await run(
        chain(reaction('a', {}, 'odd')),
        registry({
          odd: () => {
            throw 'a string';
          },
        }),
      );
      expect(result.error).toEqual({ nodeId: 'a', message: 'Unknown error' });
    });
  });

  describe('onNodeFinished', () => {
    it('announces every node with its position, skipped ones last', async () => {
      const seen: [string, string, number][] = [];
      await run(
        branching(condition(true, 'equals', true)),
        registry({ send: echo }),
        {
          onNodeFinished: async (node, seq) => {
            seen.push([node.nodeId, node.status, seq]);
          },
        },
      );
      expect(seen).toEqual([
        ['trigger', 'succeeded', 0],
        ['cond', 'succeeded', 1],
        ['yes', 'succeeded', 2],
        ['no', 'skipped', 3],
      ]);
    });

    it('stops the run when recording a node fails, without running the next reaction', async () => {
      const reactions = registry({ send: echo });
      await expect(
        run(chain(reaction('a', { content: 'x' }), reaction('b')), reactions, {
          onNodeFinished: async (node) => {
            if (node.nodeId === 'a') throw new Error('database is gone');
          },
        }),
      ).rejects.toThrow('database is gone');
      expect(reactions.calls).toHaveLength(1);
    });
  });

  describe('access tokens', () => {
    const usesToken: ReactionHandler = async (_params, context) => ({
      token: await context.accessToken(),
    });

    it('gives a reaction the access token of its own service', async () => {
      const asked: string[] = [];
      const result = await run(
        chain(reaction('a', {}, 'mail')),
        registry({ mail: usesToken }),
        {
          accessToken: async (serviceId) => {
            asked.push(serviceId);
            return `token-of-${serviceId}`;
          },
        },
      );

      expect(result.status).toBe('succeeded');
      expect(asked).toEqual(['test']);
      expect(result.nodes[1].output).toEqual({ token: 'token-of-test' });
    });

    it('fails the node with the error of the token, and skips the rest', async () => {
      const reactions = registry({ mail: usesToken, send: echo });
      const result = await run(
        chain(reaction('a', {}, 'mail'), reaction('b')),
        reactions,
        {
          accessToken: () =>
            Promise.reject(
              new Error(
                'The service test is not connected, or needs a new consent',
              ),
            ),
        },
      );

      expect(result.error).toEqual({
        nodeId: 'a',
        message: 'The service test is not connected, or needs a new consent',
      });
      expect(statuses(result.nodes)).toEqual([
        ['trigger', 'succeeded'],
        ['a', 'failed'],
        ['b', 'skipped'],
      ]);
    });

    it('fails a reaction that asks for a token when none can be given', async () => {
      const result = await run(
        chain(reaction('a', {}, 'mail')),
        registry({ mail: usesToken }),
      );

      expect(result.error?.message).toBe('No credentials for the service test');
    });

    it('does not ask for a token for reactions that need none', async () => {
      const accessToken = vi.fn(async () => 'token');
      await run(
        chain(reaction('a', { content: 'x' })),
        registry({ send: echo }),
        {
          accessToken,
        },
      );
      expect(accessToken).not.toHaveBeenCalled();
    });
  });
});
