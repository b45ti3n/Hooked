import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { STATUS_CODES } from 'node:http';
import { ApiError } from '../errors/api-error.js';

interface Problem {
  code: string;
  title: string;
}

const CODE_BY_STATUS: Record<number, Problem> = {
  400: { code: 'bad_request', title: 'Request is not valid' },
  401: {
    code: 'unauthenticated',
    title: 'Missing, invalid or expired access token',
  },
  403: { code: 'forbidden', title: 'Not allowed' },
  404: { code: 'not_found', title: 'Not found' },
  405: { code: 'method_not_allowed', title: 'Method not allowed' },
  413: { code: 'payload_too_large', title: 'Request body is too large' },
  415: { code: 'unsupported_media_type', title: 'Unsupported content type' },
  429: { code: 'rate_limited', title: 'Too many requests' },
};

const INTERNAL_ERROR: Problem = {
  code: 'internal_error',
  title: 'Internal server error',
};

/**
 * Turns every error into `application/problem+json` with a stable `code`.
 * Unexpected errors become `500 internal_error` with a `traceId`: the id of the request,
 * which finds the full error in the logs. Nothing internal goes in the body.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const traceId = http.getRequest<Request & { id: string }>().id;
    const body = this.toProblem(exception, traceId);
    response.status(body.status).type('application/problem+json').json(body);
  }

  private toProblem(
    exception: unknown,
    traceId: string,
  ): { status: number; code: string; title: string } & Record<string, unknown> {
    if (exception instanceof ApiError) {
      return {
        status: exception.status,
        code: exception.code,
        title: exception.title,
        ...exception.extra,
      };
    }

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : httpStatusOf(exception);
    if (status !== undefined && status >= 400 && status < 500) {
      return { status, ...clientError(status) };
    }

    this.logger.error({ err: exception, traceId }, 'Unhandled error');
    return { status: 500, ...INTERNAL_ERROR, traceId };
  }
}

/**
 * The code of a 4xx status: from the table, else from its standard name (`409` →
 * `conflict`, "Conflict"), so the code always says the same as the status.
 */
function clientError(status: number): Problem {
  const known = CODE_BY_STATUS[status];
  if (known) return known;
  const title = STATUS_CODES[status];
  if (!title) return { code: 'client_error', title: 'Request refused' };
  const code = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return { code, title };
}

function httpStatusOf(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null) return undefined;
  const { status, expose } = exception as {
    status?: unknown;
    expose?: unknown;
  };
  return typeof status === 'number' && expose === true ? status : undefined;
}
