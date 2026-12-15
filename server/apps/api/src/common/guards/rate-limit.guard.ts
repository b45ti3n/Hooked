import { type ExecutionContext, Injectable } from '@nestjs/common';
import {
  minutes,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerOptions,
} from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ApiError } from '../errors/api-error.js';

/** The email of the request body, as the routes store it, or `undefined` without one. */
function emailOf(request: Request): string | undefined {
  const email = (request.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? email.trim().toLowerCase() : undefined;
}

/**
 * The limits of the routes marked `@RateLimited()` (docs/api.md, "Rate limits"), counted
 * per route: one per IP, one per email of the body. A route changes them with `@Throttle`.
 */
export const RATE_LIMITS: ThrottlerOptions[] = [
  { name: 'ip', limit: 10, ttl: minutes(1) },
  {
    name: 'email',
    limit: 10,
    ttl: minutes(15),
    getTracker: (request) => emailOf(request as Request) ?? '',
    skipIf: (context) =>
      emailOf(context.switchToHttp().getRequest<Request>()) === undefined,
  },
];

/**
 * `ThrottlerGuard`, answering as the rest of the API does: `429 rate_limited` in
 * problem+json, with `Retry-After` in seconds. The counters are in memory, per process.
 */
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(
    context: ExecutionContext,
    limit: ThrottlerLimitDetail,
  ): Promise<void> {
    context
      .switchToHttp()
      .getResponse<Response>()
      .header('Retry-After', String(limit.timeToBlockExpire));
    throw new ApiError(429, 'rate_limited', 'Too many requests');
  }
}
