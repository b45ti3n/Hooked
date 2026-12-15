import { ConnectorRegistry, type PushEvent } from '@app/connectors';
import {
  DATABASE,
  type Database,
  hookEvents,
  workflows,
  workflowTriggers,
} from '@app/database';
import { ConnectionTokens } from '@app/oauth';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { enqueueRun } from './enqueue-run.js';

/** How long a "may this owner watch this scope" answer is kept. */
export const WATCH_CACHE_MS = 5 * 60_000;
/** How long checking it may take: well within the 10 seconds GitHub waits for a webhook. */
const WATCH_CHECK_TIMEOUT_MS = 5_000;

/** A workflow an event started, or would have started had it not been seen already. */
export interface DispatchMatch {
  workflowId: string;
  params: Record<string, unknown>;
  /** False when `hook_events` already had the event: no new run. */
  queued: boolean;
}

/**
 * Turns an event a service pushed (a Discord Gateway dispatch, a GitHub webhook, an Outlook
 * change notification…) into runs, with no polling. The event goes to the enabled workflows
 * whose trigger is a pushed Action of the service listening to its type, in its scope:
 *
 * - for a `param` source, `params.guildId` or `params.repo` equal to `event.scope`, case
 *   ignored, and only when the owner may watch that scope with the access the Action needs;
 * - for an `owner` source, the workflows of the user `event.scope`, the owner of the account
 *   the event was read from: nothing to check.
 *
 * For each one the listener's filters match, the event is recorded in `hook_events` and a
 * run queued, in one transaction: an event delivered twice starts one run.
 *
 * The owners are checked together, not one after the other: GitHub waits 10 seconds at
 * most for the answer to a webhook.
 */
@Injectable()
export class EventDispatcher {
  private readonly logger = new Logger(EventDispatcher.name);
  /**
   * `userId|serviceId|scope|access` → whether the owner may watch it, and until when that
   * holds.
   */
  private readonly watchCache = new Map<
    string,
    { allowed: Promise<boolean>; until: number }
  >();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly registry: ConnectorRegistry,
    private readonly tokens: ConnectionTokens,
  ) {}

  async dispatch(
    serviceId: string,
    event: PushEvent,
  ): Promise<DispatchMatch[]> {
    const actionIds = this.registry.listenersOf(serviceId, event.type);
    if (actionIds.length === 0) return [];
    const push = this.registry.getPushSource(serviceId);

    const candidates = await this.db
      .select({
        workflowId: workflowTriggers.workflowId,
        userId: workflows.userId,
        actionId: workflowTriggers.actionId,
        params: workflowTriggers.params,
      })
      .from(workflowTriggers)
      .innerJoin(workflows, eq(workflows.id, workflowTriggers.workflowId))
      .where(
        and(
          eq(workflows.enabled, true),
          eq(workflowTriggers.serviceId, serviceId),
          inArray(workflowTriggers.actionId, actionIds),
          push.kind === 'owner'
            ? eq(workflows.userId, event.scope)
            : sql`lower(${workflowTriggers.params} ->> ${push.scopeParam}) = ${event.scope}`,
        ),
      );

    const triggered = candidates.flatMap((candidate) => {
      const params = candidate.params as Record<string, unknown>;
      const listener = this.registry.getListener(serviceId, candidate.actionId);
      const match = listener.match(params, event);
      return match ? [{ ...candidate, params, listener, match }] : [];
    });
    const allowed = await Promise.all(
      triggered.map((candidate) =>
        push.kind === 'owner'
          ? Promise.resolve(true)
          : this.canWatch(
              candidate.userId,
              serviceId,
              event.scope,
              candidate.listener.access,
            ),
      ),
    );

    const matches: DispatchMatch[] = [];
    for (const [index, candidate] of triggered.entries()) {
      if (!allowed[index]) continue;
      const { params, match: triggeredEvent } = candidate;
      const queued = await this.db.transaction(async (tx) => {
        const fresh = await tx
          .insert(hookEvents)
          .values({
            workflowId: candidate.workflowId,
            eventKey: triggeredEvent.key,
          })
          .onConflictDoNothing()
          .returning({ eventKey: hookEvents.eventKey });
        if (fresh.length === 0) return false;
        await enqueueRun(tx, candidate.workflowId, triggeredEvent.payload);
        return true;
      });
      matches.push({ workflowId: candidate.workflowId, params, queued });
    }
    return matches;
  }

  /**
   * Whether the user may watch the scope with `access` (the Action's, `undefined` for the
   * service's default), as the service says with their connection.
   * Kept a few minutes, refusals included: a busy server must not call the service for
   * each event. A disconnected service, or a failing check, is a refusal.
   */
  canWatch(
    userId: string,
    serviceId: string,
    scope: string,
    access?: string,
  ): Promise<boolean> {
    const key = `${userId}|${serviceId}|${scope}|${access ?? ''}`;
    const now = Date.now();
    const cached = this.watchCache.get(key);
    if (cached && cached.until > now) return cached.allowed;

    const push = this.registry.getPushSource(serviceId);
    if (push.kind !== 'param') return Promise.resolve(true);
    const allowed = push
      .canWatch(
        scope,
        {
          accessToken: () => this.tokens.getAccessToken(userId, serviceId),
          signal: AbortSignal.timeout(WATCH_CHECK_TIMEOUT_MS),
        },
        access,
      )
      .catch((error: unknown) => {
        this.logger.warn(
          `Could not check that user ${userId} may watch ${serviceId} ${scope}${access ? ` (${access})` : ''}: ${String(error)}`,
        );
        return false;
      });
    this.watchCache.set(key, { allowed, until: now + WATCH_CACHE_MS });
    for (const [k, entry] of this.watchCache) {
      if (entry.until <= now) this.watchCache.delete(k);
    }
    return allowed;
  }
}
