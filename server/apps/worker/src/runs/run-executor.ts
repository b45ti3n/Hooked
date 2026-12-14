import { ConnectorRegistry } from '@app/connectors';
import {
  DEFAULT_NODE_TIMEOUT_MS,
  definitionSchema,
  executeWorkflow,
} from '@app/engine';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConnectionTokens } from '@app/oauth';
import { type ClaimedRun, RunQueue } from './run-queue.js';

export interface RunExecutorOptions {
  /** How many runs execute at the same time. */
  concurrency: number;
  nodeTimeoutMs?: number;
}

export const RUN_EXECUTOR_OPTIONS = Symbol('RUN_EXECUTOR_OPTIONS');

/**
 * Takes pending runs from the queue and executes them with the engine, up to
 * `concurrency` at a time. Each node is recorded as it finishes, so a run can be followed
 * while it executes.
 */
@Injectable()
export class RunExecutor implements BeforeApplicationShutdown {
  private readonly logger = new Logger(RunExecutor.name);
  private readonly inFlight = new Set<Promise<void>>();
  /** The claim round going on, if any: shutdown waits for it. */
  private claiming?: Promise<number>;
  /** Set when shutdown begins: no run is claimed after it. */
  private stopping = false;

  constructor(
    private readonly queue: RunQueue,
    private readonly registry: ConnectorRegistry,
    private readonly tokens: ConnectionTokens,
    @Inject(RUN_EXECUTOR_OPTIONS) private readonly options: RunExecutorOptions,
  ) {}

  /**
   * Claims pending runs while fewer than `concurrency` execute, and starts them without
   * waiting for them to finish. Returns how many it claimed. A call made while a round is
   * going on joins it; once shutdown has begun, claims nothing.
   */
  claimAvailable(): Promise<number> {
    if (this.stopping) return Promise.resolve(0);
    this.claiming ??= this.claimWhileRoom().finally(() => {
      this.claiming = undefined;
    });
    return this.claiming;
  }

  private async claimWhileRoom(): Promise<number> {
    let claimed = 0;
    while (!this.stopping && this.inFlight.size < this.options.concurrency) {
      const run = await this.queue.claim();
      if (!run) break;
      claimed++;
      const execution: Promise<void> = this.execute(run)
        .catch((error: unknown) => {
          this.logger.error(`Run ${run.id} stopped: ${String(error)}`);
        })
        .finally(() => this.inFlight.delete(execution));
      this.inFlight.add(execution);
    }
    return claimed;
  }

  /** Resolves once every run started so far has finished. */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all(this.inFlight);
  }

  /**
   * Stops claiming, then lets the runs in progress finish before the database connection
   * closes. The scheduler's intervals still fire until `onApplicationShutdown`: they find
   * `stopping` set. A run claimed by the round going on is waited for too.
   */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    await this.claiming?.catch(() => undefined);
    await this.idle();
  }

  /** Executes a claimed run and records it. Throws only when recording fails. */
  async execute(run: ClaimedRun): Promise<void> {
    const workflow = await this.queue.workflowOf(run.workflowId);
    const definition = definitionSchema.safeParse(workflow?.definition);
    if (!workflow || !definition.success) {
      await this.queue.fail(run.id, 'The workflow definition is not valid');
      return;
    }

    const result = await executeWorkflow(definition.data, run.triggerPayload, {
      reactions: this.registry,
      accessToken: (serviceId) =>
        this.tokens.getAccessToken(workflow.userId, serviceId),
      timeoutMs: this.options.nodeTimeoutMs ?? DEFAULT_NODE_TIMEOUT_MS,
      onNodeFinished: (node, seq) => this.queue.recordNode(run.id, seq, node),
    });
    await this.queue.finish(run.id, result);
  }
}
