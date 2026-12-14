import { Inject, Injectable } from '@nestjs/common';
import {
  connections,
  DATABASE,
  type Database,
  hookState,
  runs,
  workflows,
  workflowTriggers,
} from '@app/database';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { isDeepStrictEqual } from 'node:util';
import type { WorkflowDefinition } from '@app/engine';

export interface StoredWorkflow {
  id: string;
  name: string;
  enabled: boolean;
  version: number;
  definition: WorkflowDefinition;
  createdAt: Date;
  updatedAt: Date;
}

/** The copy of the trigger node kept in `workflow_triggers`, for the hooks to search. */
export interface WorkflowTrigger {
  serviceId: string;
  actionId: string;
  params: Record<string, unknown>;
}

export interface LastRun {
  id: string;
  status: string;
  finishedAt: Date | null;
}

export type ReplaceResult =
  | { status: 'saved'; workflow: StoredWorkflow }
  | { status: 'not_found' }
  | { status: 'version_conflict'; version: number };

const columns = {
  id: workflows.id,
  name: workflows.name,
  enabled: workflows.enabled,
  version: workflows.version,
  definition: workflows.definition,
  createdAt: workflows.createdAt,
  updatedAt: workflows.updatedAt,
};

/** Every method only sees the workflows of `userId`: another user's is "not found". */
@Injectable()
export class WorkflowsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(userId: string): Promise<StoredWorkflow[]> {
    const rows = await this.db
      .select(columns)
      .from(workflows)
      .where(eq(workflows.userId, userId))
      .orderBy(desc(workflows.createdAt), desc(workflows.id));
    return rows.map(asStored);
  }

  async find(userId: string, id: string): Promise<StoredWorkflow | undefined> {
    const [row] = await this.db
      .select(columns)
      .from(workflows)
      .where(and(eq(workflows.id, id), eq(workflows.userId, userId)));
    return row && asStored(row);
  }

  /** The latest run of each workflow that has one. */
  async lastRuns(workflowIds: string[]): Promise<Map<string, LastRun>> {
    if (workflowIds.length === 0) return new Map();
    const rows = await this.db
      .selectDistinctOn([runs.workflowId], {
        workflowId: runs.workflowId,
        id: runs.id,
        status: runs.status,
        finishedAt: runs.finishedAt,
      })
      .from(runs)
      .where(inArray(runs.workflowId, workflowIds))
      .orderBy(runs.workflowId, desc(runs.queuedAt));
    return new Map(rows.map(({ workflowId, ...run }) => [workflowId, run]));
  }

  /** Services the user has connected and Hooked can use right now. */
  async usableServices(userId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ serviceId: connections.serviceId })
      .from(connections)
      .where(
        and(eq(connections.userId, userId), eq(connections.status, 'active')),
      );
    return new Set(rows.map((row) => row.serviceId));
  }

  /** Writes the workflow and its trigger in one transaction. A new workflow is disabled. */
  create(
    userId: string,
    workflow: {
      name: string;
      definition: WorkflowDefinition;
      trigger: WorkflowTrigger;
    },
  ): Promise<StoredWorkflow> {
    return this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(workflows)
        .values({
          userId,
          name: workflow.name,
          definition: workflow.definition,
        })
        .returning(columns);
      await tx
        .insert(workflowTriggers)
        .values({ workflowId: created.id, ...workflow.trigger });
      return asStored(created);
    });
  }

  /**
   * Replaces the name and definition if `version` is still the stored one, and increases it.
   * When the trigger changes, the hook's cursor is dropped: the new trigger starts afresh.
   */
  replace(
    userId: string,
    id: string,
    workflow: {
      version: number;
      name: string;
      definition: WorkflowDefinition;
      trigger: WorkflowTrigger;
    },
  ): Promise<ReplaceResult> {
    return this.db.transaction(async (tx): Promise<ReplaceResult> => {
      const [current] = await tx
        .select({
          version: workflows.version,
          serviceId: workflowTriggers.serviceId,
          actionId: workflowTriggers.actionId,
          params: workflowTriggers.params,
        })
        .from(workflows)
        .leftJoin(
          workflowTriggers,
          eq(workflowTriggers.workflowId, workflows.id),
        )
        .where(and(eq(workflows.id, id), eq(workflows.userId, userId)))
        .for('update', { of: workflows });
      if (!current) return { status: 'not_found' };
      if (current.version !== workflow.version) {
        return { status: 'version_conflict', version: current.version };
      }

      const [saved] = await tx
        .update(workflows)
        .set({
          name: workflow.name,
          definition: workflow.definition,
          version: sql`${workflows.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(eq(workflows.id, id))
        .returning(columns);

      const previous = current.serviceId === null ? undefined : current;
      if (!sameTrigger(previous, workflow.trigger)) {
        await tx
          .insert(workflowTriggers)
          .values({ workflowId: id, ...workflow.trigger })
          .onConflictDoUpdate({
            target: workflowTriggers.workflowId,
            set: workflow.trigger,
          });
        await tx.delete(hookState).where(eq(hookState.workflowId, id));
      }
      return { status: 'saved', workflow: asStored(saved) };
    });
  }

  /**
   * Renames, enables or disables. `version` is left alone: the builder's work is intact.
   * Disabling drops the hook's cursor, so a workflow enabled again starts afresh instead
   * of firing for what happened while it was off.
   */
  update(
    userId: string,
    id: string,
    changes: { name?: string; enabled?: boolean },
  ): Promise<StoredWorkflow | undefined> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(workflows)
        .set({ ...changes, updatedAt: sql`now()` })
        .where(and(eq(workflows.id, id), eq(workflows.userId, userId)))
        .returning(columns);
      if (row && changes.enabled === false) {
        await tx.delete(hookState).where(eq(hookState.workflowId, id));
      }
      return row && asStored(row);
    });
  }

  /** The trigger, hook state, events and runs go with it (`ON DELETE CASCADE`). */
  async delete(userId: string, id: string): Promise<boolean> {
    const deleted = await this.db
      .delete(workflows)
      .where(and(eq(workflows.id, id), eq(workflows.userId, userId)))
      .returning({ id: workflows.id });
    return deleted.length > 0;
  }
}

function asStored(
  row: { definition: unknown } & Omit<StoredWorkflow, 'definition'>,
) {
  return { ...row, definition: row.definition as WorkflowDefinition };
}

function sameTrigger(
  previous:
    | { serviceId: string | null; actionId: string | null; params: unknown }
    | undefined,
  next: WorkflowTrigger,
): boolean {
  return (
    previous !== undefined &&
    previous.serviceId === next.serviceId &&
    previous.actionId === next.actionId &&
    // jsonb doesn't keep the order of keys: compare the values.
    isDeepStrictEqual(previous.params, next.params)
  );
}
