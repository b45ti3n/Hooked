import { Injectable } from '@nestjs/common';
import { ApiError } from '../../common/errors/api-error.js';
import type { ListRunsQuery } from './dto/list-runs.dto.js';
import {
  type RunDetailRow,
  type RunsPosition,
  RunsRepository,
  type RunSummary,
} from './runs.repository.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** One run of `GET /runs`, as in api.md section 9. */
export interface RunItem {
  id: string;
  workflowId: string;
  workflowName: string;
  status: string;
  /** Test runs (`POST /workflows/{id}/test`) do not exist yet. */
  test: boolean;
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  error: { nodeId: string | null; message: string } | null;
}

export interface RunsPage {
  items: RunItem[];
  /** Gives the next page; `null` on the last one. */
  nextCursor: string | null;
}

export interface RunNode {
  nodeId: string;
  type: string;
  status: string;
  input?: unknown;
  output?: unknown;
  error?: string;
  startedAt?: Date;
  finishedAt?: Date;
}

export interface RunDetail {
  id: string;
  workflowId: string;
  workflowName: string;
  status: string;
  test: boolean;
  triggerPayload: unknown;
  nodes: RunNode[];
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  error: { nodeId: string | null; message: string } | null;
}

@Injectable()
export class RunsService {
  constructor(private readonly runs: RunsRepository) {}

  async list(userId: string, query: ListRunsQuery): Promise<RunsPage> {
    const after =
      query.cursor === undefined ? undefined : decodeCursor(query.cursor);
    const rows = await this.runs.list(userId, {
      workflowId: query.workflowId,
      status: query.status,
      limit: query.limit + 1,
      after,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(toItem),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null,
    };
  }

  async get(userId: string, runId: string): Promise<RunDetail> {
    const run = UUID.test(runId)
      ? await this.runs.find(userId, runId)
      : undefined;
    if (!run) throw ApiError.notFound();
    return toDetail(run);
  }
}

function toItem(run: RunSummary): RunItem {
  return {
    id: run.id,
    workflowId: run.workflowId,
    workflowName: run.workflowName,
    status: run.status,
    test: false,
    queuedAt: run.queuedAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    error:
      run.status === 'failed'
        ? {
            nodeId: run.errorNodeId,
            message: run.errorMessage ?? 'Unknown error',
          }
        : null,
  };
}

function toDetail(run: RunDetailRow): RunDetail {
  return {
    ...toItem(run),
    triggerPayload: run.triggerPayload,
    nodes: run.nodes.map((node) => ({
      nodeId: node.nodeId,
      type: node.nodeType,
      status: node.status,
      ...(node.input != null && { input: node.input }),
      ...(node.output != null && { output: node.output }),
      ...(node.error != null && { error: node.error }),
      ...(node.startedAt && { startedAt: node.startedAt }),
      ...(node.finishedAt && { finishedAt: node.finishedAt }),
    })),
  };
}

/** The position of the last run of a page, as an opaque text for the client. */
function encodeCursor(run: RunSummary): string {
  return Buffer.from(
    JSON.stringify([run.queuedAt.toISOString(), run.id]),
  ).toString('base64url');
}

function decodeCursor(cursor: string): RunsPosition {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    );
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === 'string' &&
      typeof value[1] === 'string' &&
      UUID.test(value[1]) &&
      !Number.isNaN(Date.parse(value[0]))
    ) {
      return { queuedAt: new Date(value[0]), id: value[1] };
    }
  } catch {}
  throw new ApiError(422, 'validation_failed', 'Request is not valid', {
    errors: [{ path: '/cursor', code: 'invalid' }],
  });
}
