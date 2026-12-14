import { ConnectorRegistry } from '@app/connectors';
import {
  DATABASE,
  type Database,
  hookEvents,
  hookState,
  workflows,
  workflowTriggers,
} from '@app/database';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, or, sql } from 'drizzle-orm';
import { RunQueue } from '../runs/run-queue.js';

/**
 * Detects the Actions that are polled. On each round it polls every enabled workflow whose
 * trigger has a poller, and turns each new event into a pending run.
 */
@Injectable()
export class TriggerPoller {
  private readonly logger = new Logger(TriggerPoller.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly registry: ConnectorRegistry,
    private readonly queue: RunQueue,
  ) {}

  /** Polls every enabled workflow with a polled trigger. Returns how many runs it queued. */
  async pollAll(now = new Date()): Promise<number> {
    const polled = this.registry.polledActions();
    if (polled.length === 0) return 0;

    const due = await this.db
      .select({ workflowId: workflowTriggers.workflowId })
      .from(workflowTriggers)
      .innerJoin(workflows, eq(workflows.id, workflowTriggers.workflowId))
      .where(
        and(
          eq(workflows.enabled, true),
          or(
            ...polled.map(([serviceId, actionId]) =>
              and(
                eq(workflowTriggers.serviceId, serviceId),
                eq(workflowTriggers.actionId, actionId),
              ),
            ),
          ),
        ),
      );

    let queued = 0;
    for (const { workflowId } of due) {
      try {
        queued += await this.poll(workflowId, now);
      } catch (error) {
        this.logger.warn(
          `Polling workflow ${workflowId} failed: ${String(error)}`,
        );
      }
    }
    return queued;
  }

  /**
   * Polls one workflow, in one transaction: the new events, their runs and the new cursor
   * are saved together or not at all. The workflow's `hook_state` row is locked, and
   * skipped when another worker holds it. An event whose key `hook_events` already has
   * starts nothing. Returns how many runs it queued.
   */
  poll(workflowId: string, now: Date): Promise<number> {
    return this.db.transaction(async (tx) => {
      await tx.insert(hookState).values({ workflowId }).onConflictDoNothing();
      const [hook] = await tx
        .select({
          cursor: hookState.cursor,
          serviceId: workflowTriggers.serviceId,
          actionId: workflowTriggers.actionId,
          params: workflowTriggers.params,
        })
        .from(hookState)
        .innerJoin(
          workflowTriggers,
          eq(workflowTriggers.workflowId, hookState.workflowId),
        )
        .innerJoin(workflows, eq(workflows.id, hookState.workflowId))
        .where(
          and(
            eq(hookState.workflowId, workflowId),
            eq(workflows.enabled, true),
          ),
        )
        .for('update', { of: hookState, skipLocked: true });
      if (!hook) return 0;

      const poller = this.registry.getPoller(hook.serviceId, hook.actionId);
      const { events, cursor } = await poller(
        hook.params as Record<string, unknown>,
        hook.cursor,
        now,
      );

      let queued = 0;
      for (const event of events) {
        const fresh = await tx
          .insert(hookEvents)
          .values({ workflowId, eventKey: event.key })
          .onConflictDoNothing()
          .returning({ eventKey: hookEvents.eventKey });
        if (fresh.length === 0) continue;
        await this.queue.enqueue(workflowId, event.payload, tx);
        queued++;
      }

      await tx
        .update(hookState)
        .set({ cursor, lastPolledAt: sql`now()` })
        .where(eq(hookState.workflowId, workflowId));
      return queued;
    });
  }
}
