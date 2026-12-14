import type { ReactionHandler } from '@app/connectors';
import { renderParams } from '@app/templating';
import { evaluateCondition } from './condition-evaluator.js';
import type { NodeResult, RunResult } from './run-result.js';
import type {
  ConditionNode,
  ReactionNode,
  WorkflowDefinition,
  WorkflowNode,
} from './workflow-definition.js';

/** What the engine needs of the connectors: `ConnectorRegistry` fits. */
export interface ReactionLookup {
  /** Throws when the service or the reaction is unknown. */
  getReaction(serviceId: string, reactionId: string): ReactionHandler;
}

export interface ExecutionOptions {
  reactions: ReactionLookup;
  /**
   * A working access token of the workflow owner for the service, given to the reactions
   * that ask for one. Without it, a reaction that needs a connection fails.
   */
  accessToken?: (serviceId: string) => Promise<string>;
  /** How long a reaction may take before its node fails. */
  timeoutMs?: number;
  now?: () => Date;
  /**
   * Called, and awaited, as each node finishes, then for each skipped node, with its
   * position in the run. When it throws, the run stops and the error propagates.
   */
  onNodeFinished?: (result: NodeResult, seq: number) => Promise<void>;
}

export const DEFAULT_NODE_TIMEOUT_MS = 30_000;

/**
 * Runs a workflow once, as if its trigger had fired with `triggerPayload`. Starts at the
 * trigger and follows the edges: a reaction renders its params and calls its connector, a
 * condition takes its `then` or `else` edge. The first node that fails stops the run.
 * Every node that didn't run is `skipped`: the other branch of a condition, the nodes after
 * a failure.
 *
 * Doesn't read or write the database: what happens is returned, and announced node by node
 * through `onNodeFinished`. The definition is expected to be valid (`workflow-validator`).
 */
export async function executeWorkflow(
  definition: WorkflowDefinition,
  triggerPayload: Record<string, unknown>,
  options: ExecutionOptions,
): Promise<RunResult> {
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? DEFAULT_NODE_TIMEOUT_MS;
  const results: NodeResult[] = [];
  const finish = async (result: NodeResult) => {
    results.push(result);
    await options.onNodeFinished?.(result, results.length - 1);
  };

  const context: Record<string, unknown> = {};
  let failure: RunResult['error'];
  let node: WorkflowNode | undefined = definition.nodes.find(
    (n) => n.type === 'trigger',
  );

  while (node) {
    const result = await runNode(node, {
      context,
      triggerPayload,
      now,
      timeoutMs,
      options,
    });
    await finish(result.node);
    if (result.node.status === 'failed') {
      failure = {
        nodeId: node.id,
        message: result.node.error ?? 'Unknown error',
      };
      break;
    }
    if (result.node.output) context[node.id] = result.node.output;
    node = nextNode(definition, node, result.branch);
  }

  const ran = new Set(results.map((r) => r.nodeId));
  for (const skipped of definition.nodes.filter((n) => !ran.has(n.id))) {
    await finish({ nodeId: skipped.id, type: skipped.type, status: 'skipped' });
  }

  return failure
    ? { status: 'failed', error: failure, nodes: results }
    : { status: 'succeeded', nodes: results };
}

interface NodeRun {
  context: Record<string, unknown>;
  triggerPayload: Record<string, unknown>;
  now: () => Date;
  timeoutMs: number;
  options: ExecutionOptions;
}

async function runNode(
  node: WorkflowNode,
  run: NodeRun,
): Promise<{ node: NodeResult; branch?: 'then' | 'else' }> {
  const startedAt = run.now();
  const base = { nodeId: node.id, type: node.type, startedAt };
  switch (node.type) {
    case 'trigger':
      return {
        node: {
          ...base,
          status: 'succeeded',
          output: run.triggerPayload,
          finishedAt: startedAt,
        },
      };
    case 'reaction':
      return {
        node: {
          ...base,
          ...(await runReaction(node, run)),
          finishedAt: run.now(),
        },
      };
    case 'condition':
      return runCondition(node, run, base);
  }
}

async function runReaction(
  node: ReactionNode,
  { context, timeoutMs, options }: NodeRun,
): Promise<Pick<NodeResult, 'status' | 'input' | 'output' | 'error'>> {
  let input: Record<string, unknown> | undefined;
  const timeout = new AbortController();
  const timer = setTimeout(
    () =>
      timeout.abort(new Error(`Timed out after ${formatDuration(timeoutMs)}`)),
    timeoutMs,
  );
  try {
    input = renderParams(node.params, context);
    const handler = options.reactions.getReaction(node.service, node.reaction);
    const accessToken = () =>
      options.accessToken
        ? options.accessToken(node.service)
        : Promise.reject(
            new Error(`No credentials for the service ${node.service}`),
          );
    const output = await untilAborted(
      handler(input, { accessToken, signal: timeout.signal }),
      timeout.signal,
    );
    return { status: 'succeeded', input, output };
  } catch (error) {
    const reason: unknown = timeout.signal.aborted
      ? timeout.signal.reason
      : error;
    return { status: 'failed', input, error: messageOf(reason) };
  } finally {
    clearTimeout(timer);
  }
}

function runCondition(
  node: ConditionNode,
  { context, now }: NodeRun,
  base: Pick<NodeResult, 'nodeId' | 'type' | 'startedAt'>,
): { node: NodeResult; branch?: 'then' | 'else' } {
  try {
    const { operands, result } = evaluateCondition(node, context);
    return {
      node: {
        ...base,
        status: 'succeeded',
        input: { ...operands, operator: node.operator },
        output: { result },
        finishedAt: now(),
      },
      branch: result ? 'then' : 'else',
    };
  } catch (error) {
    return {
      node: {
        ...base,
        status: 'failed',
        error: messageOf(error),
        finishedAt: now(),
      },
    };
  }
}

/** The node after `node`: its only edge, or the edge of `branch` for a condition. */
function nextNode(
  definition: WorkflowDefinition,
  node: WorkflowNode,
  branch: 'then' | 'else' | undefined,
): WorkflowNode | undefined {
  const edge = definition.edges.find(
    (e) =>
      e.from === node.id && (node.type !== 'condition' || e.branch === branch),
  );
  return edge && definition.nodes.find((n) => n.id === edge.to);
}

/**
 * `promise`, or a rejection with the signal's reason as soon as it aborts: a handler that
 * ignores the signal still can't hold the run past its timeout.
 */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    void promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

function formatDuration(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`;
}

/** Only the message is kept: it is stored in `node_runs` and shown to the user. */
function messageOf(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'Unknown error';
}
