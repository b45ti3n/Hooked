import {
  DATABASE,
  type Database,
  nodeRuns,
  runs,
  type Transaction,
  workflows,
} from '@app/database';
import type { NodeResult, RunResult } from '@app/engine';
import { enqueueRun } from '@app/events';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';

/** A run the worker took from the queue: it is `running` and belongs to that worker. */
export interface ClaimedRun {
  id: string;
  workflowId: string;
  triggerPayload: Record<string, unknown>;
}

/** After this long, a `running` run is taken for one whose worker stopped. */
export const STALE_RUN_MS = 30 * 60_000;
export const STALE_RUN_MESSAGE = 'Worker stopped during the run';

/**
 * The job queue of the worker is the `runs` table: a `pending` run is a job. Enqueuing is
 * an insert, so it can share a transaction with what caused it (a trigger's event).
 * Claiming takes the oldest pending run with `FOR UPDATE SKIP LOCKED`, so two workers
 * never take the same one. Could be replaced by another queue behind the same methods
 * (and `enqueueRun` of `@app/events`, which the services that push events use).
 */
@Injectable()
export class RunQueue {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  enqueue(
    workflowId: string,
    triggerPayload: Record<string, unknown>,
    tx: Database | Transaction = this.db,
  ): Promise<string> {
    return enqueueRun(tx, workflowId, triggerPayload);
  }

  /** The oldest pending run, now `running`, or `undefined` when none is waiting. */
  async claim(): Promise<ClaimedRun | undefined> {
    const { rows } = await this.db.execute<{
      id: string;
      workflow_id: string;
      trigger_payload: Record<string, unknown>;
    }>(sql`
      UPDATE ${runs} SET status = 'running', started_at = now()
      WHERE id = (
        SELECT id FROM ${runs} WHERE status = 'pending'
        ORDER BY queued_at LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, workflow_id, trigger_payload`);
    const [row] = rows;
    return (
      row && {
        id: row.id,
        workflowId: row.workflow_id,
        triggerPayload: row.trigger_payload,
      }
    );
  }

  /**
   * The workflow's owner and its definition as it is now, or `undefined` if it was
   * deleted. The definition is not checked here.
   */
  async workflowOf(
    workflowId: string,
  ): Promise<{ userId: string; definition: unknown } | undefined> {
    const [row] = await this.db
      .select({ userId: workflows.userId, definition: workflows.definition })
      .from(workflows)
      .where(eq(workflows.id, workflowId));
    return row;
  }

  async recordNode(
    runId: string,
    seq: number,
    node: NodeResult,
  ): Promise<void> {
    await this.db.insert(nodeRuns).values({
      runId,
      nodeId: node.nodeId,
      seq,
      nodeType: node.type,
      status: node.status,
      input: node.input ?? null,
      output: node.output ?? null,
      error: node.error ?? null,
      startedAt: node.startedAt ?? null,
      finishedAt: node.finishedAt ?? null,
    });
  }

  /** Records how the run ended. A run the sweeper already failed stays failed. */
  async finish(runId: string, result: RunResult): Promise<void> {
    await this.end(runId, result.status, result.error);
  }

  /** Fails a run that couldn't start: its workflow is gone, or its definition broken. */
  async fail(runId: string, message: string): Promise<void> {
    await this.end(runId, 'failed', { message });
  }

  /** Fails the runs left `running` for longer than `STALE_RUN_MS`. Returns how many. */
  async sweepStale(): Promise<number> {
    const swept = await this.db
      .update(runs)
      .set({
        status: 'failed',
        errorMessage: STALE_RUN_MESSAGE,
        finishedAt: sql`now()`,
      })
      .where(
        and(
          eq(runs.status, 'running'),
          lt(
            runs.startedAt,
            sql`now() - make_interval(secs => ${STALE_RUN_MS / 1000})`,
          ),
        ),
      )
      .returning({ id: runs.id });
    return swept.length;
  }

  private async end(
    runId: string,
    status: RunResult['status'],
    error: { nodeId?: string; message: string } | undefined,
  ): Promise<void> {
    await this.db
      .update(runs)
      .set({
        status,
        errorNodeId: error?.nodeId ?? null,
        errorMessage: error?.message ?? null,
        finishedAt: sql`now()`,
      })
      .where(and(eq(runs.id, runId), eq(runs.status, 'running')));
  }
}
