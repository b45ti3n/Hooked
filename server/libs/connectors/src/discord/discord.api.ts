/**
 * Calls to Discord's REST API, and checks of the values that go into them. Values come from
 * users and templates: an id goes into a path, so it must be digits only; a reason goes
 * into a header, so it must be one line.
 */

import { optionalText } from '../params.js';

export { optionalText, requiredText, toInteger } from '../params.js';

export const DISCORD_API = 'https://discord.com/api/v10';

/** Who a request acts as: the Hooked bot, or the workflow owner with their OAuth token. */
export type DiscordAuth = { bot: string } | { bearer: string };

export interface DiscordRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Shown in the server's audit log (`X-Audit-Log-Reason`). */
  reason?: string;
  signal: AbortSignal;
}

/** Discord answered with an error. Its message is Discord's, never a token. */
export class DiscordApiError extends Error {
  constructor(
    readonly status: number,
    detail: string | undefined,
  ) {
    super(
      detail
        ? `Discord answered ${status}: ${detail}`
        : `Discord answered ${status}`,
    );
    this.name = 'DiscordApiError';
  }
}

/**
 * One request to Discord. Resolves with the JSON body, or `undefined` for `204`. Throws
 * `DiscordApiError` on any other answer.
 */
export async function discordFetch<T>(
  path: string,
  auth: DiscordAuth,
  request: DiscordRequest,
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: 'bot' in auth ? `Bot ${auth.bot}` : `Bearer ${auth.bearer}`,
  };
  if (request.body !== undefined) headers['Content-Type'] = 'application/json';
  if (request.reason) {
    headers['X-Audit-Log-Reason'] = encodeURIComponent(request.reason);
  }
  const response = await fetch(`${DISCORD_API}${path}`, {
    method: request.method ?? 'GET',
    headers,
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
    signal: request.signal,
  });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => undefined)) as unknown;
  if (!response.ok) {
    throw new DiscordApiError(response.status, errorDetail(response, body));
  }
  return body as T;
}

function errorDetail(response: Response, body: unknown): string | undefined {
  if (response.status === 429) {
    const after = (body as { retry_after?: unknown } | undefined)?.retry_after;
    return typeof after === 'number'
      ? `rate limited, retry after ${Math.ceil(after)}s`
      : 'rate limited';
  }
  const message = (body as { message?: unknown } | undefined)?.message;
  return typeof message === 'string' ? message.slice(0, 200) : undefined;
}

/** The bot token, or an error when the app has none: Discord nodes need the bot. */
export function botAuth(botToken: string | undefined): { bot: string } {
  if (!botToken) throw new Error('The Discord bot is not configured');
  return { bot: botToken };
}

/** A Discord id (a snowflake): digits only, so it can't change the path it goes into. */
export function toSnowflake(name: string, value: unknown): string {
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) {
    throw new Error(`${name} must be a Discord id`);
  }
  return value;
}

/** A Discord id, or `undefined` when the param is absent or empty. */
export function optionalSnowflake(
  name: string,
  value: unknown,
): string | undefined {
  return value === undefined || value === ''
    ? undefined
    : toSnowflake(name, value);
}

/** A reason for the audit log: it goes into a header, so a single line. */
export function optionalReason(value: unknown): string | undefined {
  const reason = optionalText('reason', value, 512);
  if (reason !== undefined && /[\r\n]/.test(reason)) {
    throw new Error('reason must be a single line');
  }
  return reason;
}
