import { type Database, runs, type Transaction } from '@app/database';

/**
 * Queues a run of the workflow: a `pending` row of `runs`, which a worker claims (the
 * worker's `RunQueue`). An insert, so it can share the transaction of what caused it (a
 * trigger's event): an event is never recorded without its run, nor the reverse.
 */
export async function enqueueRun(
  db: Database | Transaction,
  workflowId: string,
  triggerPayload: Record<string, unknown>,
): Promise<string> {
  const [run] = await db
    .insert(runs)
    .values({ workflowId, triggerPayload })
    .returning({ id: runs.id });
  return run.id;
}
