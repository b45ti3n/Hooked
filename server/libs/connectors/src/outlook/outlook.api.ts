import type { OwnerContext } from '../connector.types.js';

/** Microsoft Graph, as the signed-in user. */
export const GRAPH_API = 'https://graph.microsoft.com/v1.0';

/**
 * Ids that stay the same when an email moves between folders (Graph's are otherwise tied to
 * the folder), and bodies as plain text. Sent with every request, and with the subscription,
 * so the notifications carry the same ids as the REActions: `{{ trigger.messageId }}` still
 * works after the email was moved.
 */
export const GRAPH_PREFER =
  'IdType="ImmutableId", outlook.body-content-type="text"';

/** Graph refused or failed: its status, and its error code and message when it gave them. */
export class GraphApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    detail: string,
  ) {
    super(detail);
    this.name = 'GraphApiError';
  }
}

/**
 * A request to Graph with the owner's token. Answers the JSON body, or `undefined` for an
 * empty one (`202`, `204`). Throws `GraphApiError` on any other status, with a message
 * meant for the user: errors are shown in the run.
 */
export async function graphFetch<T>(
  path: string,
  context: OwnerContext,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const accessToken = await context.accessToken();
  const response = await fetch(`${GRAPH_API}${path}`, {
    method: init.method ?? 'GET',
    signal: context.signal,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Prefer: GRAPH_PREFER,
      ...(init.body === undefined
        ? {}
        : { 'Content-Type': 'application/json' }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (response.ok) {
    const text = await response.text();
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }
  const body = (await response.json().catch(() => ({}))) as {
    error?: { code?: unknown; message?: unknown };
  };
  const code =
    typeof body.error?.code === 'string' ? body.error.code : undefined;
  const message =
    typeof body.error?.message === 'string' ? body.error.message : undefined;
  throw new GraphApiError(
    response.status,
    code,
    describe(response.status, message),
  );
}

function describe(status: number, message: string | undefined): string {
  if (status === 401) return 'Outlook refused the access token';
  if (status === 403) {
    return 'Outlook refused: reconnect Outlook Mail to allow this action';
  }
  return message
    ? `Outlook answered ${status}: ${message}`
    : `Outlook answered ${status}`;
}

/**
 * A Graph id (an email, a folder, a subscription) or a well-known folder name (`inbox`,
 * `archive`…): letters, digits, `-`, `_`, `=` and `+`, so it can't change the path it goes
 * into. Encoded anyway.
 */
export function toGraphId(name: string, value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9_=+-]{1,1024}$/.test(value.trim())
  ) {
    throw new Error(`${name} must be an Outlook id`);
  }
  return encodeURIComponent(value.trim());
}
