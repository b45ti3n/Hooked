import type { Connector, ReactionContext } from '../connector.types.js';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

/** Reading the email to reply to, and sending. */
export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];

/** Headers of the email read to reply to it. */
const REPLY_HEADERS = [
  'Subject',
  'From',
  'Reply-To',
  'Message-ID',
  'References',
];

/**
 * A value that goes into a header. A line break would end the header and start another
 * one (`Bcc: …`): a templated value could add recipients. So it is refused.
 */
function toHeaderValue(
  name: string,
  value: unknown,
  { required }: { required: boolean },
): string {
  if (typeof value !== 'string') throw new Error(`${name} must be a string`);
  if (/[\r\n]/.test(value)) throw new Error(`${name} must be a single line`);
  if (required && value.trim() === '') {
    throw new Error(`${name} must not be empty`);
  }
  return value;
}

function toBody(value: unknown): string {
  if (typeof value !== 'string') throw new Error('body must be a string');
  return value;
}

/** A Gmail message id: letters and digits only, so it can't change the path it goes into. */
function toMessageId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(value)) {
    throw new Error('messageId must be a Gmail message id');
  }
  return value;
}

/**
 * A header value as RFC 2047 encoded words when it isn't plain ASCII, each word short
 * enough for a header line, on folded lines.
 */
function encodeHeader(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const words: string[] = [];
  let chunk = '';
  for (const char of value) {
    if (Buffer.byteLength(chunk + char) > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += char;
  }
  words.push(chunk);
  return words
    .map((word) => `=?UTF-8?B?${Buffer.from(word).toString('base64')}?=`)
    .join('\r\n ');
}

/** An RFC 2822 email in plain text, its body in base64 so any character fits. */
function buildMessage(
  headers: [name: string, value: string][],
  body: string,
): string {
  const encodedBody =
    Buffer.from(body)
      .toString('base64')
      .match(/.{1,76}/g) ?? [];
  return [
    ...headers.map(([name, value]) => `${name}: ${value}`),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...encodedBody,
  ].join('\r\n');
}

async function gmailFetch(
  path: string,
  context: ReactionContext,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): Promise<Response> {
  const accessToken = await context.accessToken();
  const response = await fetch(`${GMAIL_API}${path}`, {
    ...init,
    signal: context.signal,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (response.status === 401) {
    throw new Error('Gmail refused the access token');
  }
  return response;
}

async function send(
  message: string,
  context: ReactionContext,
  threadId?: string,
): Promise<{ messageId: string; threadId: string }> {
  const response = await gmailFetch('/messages/send', context, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      raw: Buffer.from(message).toString('base64url'),
      ...(threadId ? { threadId } : {}),
    }),
  });
  if (!response.ok) throw new Error(`Gmail answered ${response.status}`);
  const sent = (await response.json()) as { id: string; threadId: string };
  return { messageId: sent.id, threadId: sent.threadId };
}

/** The headers of an email, by lower-case name, and its thread. */
async function readHeaders(
  messageId: string,
  context: ReactionContext,
): Promise<{ headers: Map<string, string>; threadId: string }> {
  const query = new URLSearchParams({ format: 'metadata' });
  for (const name of REPLY_HEADERS) query.append('metadataHeaders', name);
  const response = await gmailFetch(
    `/messages/${messageId}?${query.toString()}`,
    context,
  );
  if (response.status === 404) {
    throw new Error(`Gmail has no email with id ${messageId}`);
  }
  if (!response.ok) throw new Error(`Gmail answered ${response.status}`);
  const message = (await response.json()) as {
    threadId: string;
    payload?: { headers?: { name: string; value: string }[] };
  };
  const headers = new Map(
    (message.payload?.headers ?? []).map((h) => [
      h.name.toLowerCase(),
      h.value,
    ]),
  );
  return { headers, threadId: message.threadId };
}

export const gmailConnector: Connector = {
  serviceId: 'gmail',
  auth: { provider: 'google', scopes: GMAIL_SCOPES },
  reactions: {
    send_email: async (params, context) => {
      const to = toHeaderValue('to', params.to, { required: true });
      const subject = toHeaderValue('subject', params.subject, {
        required: false,
      });
      const body = toBody(params.body);
      const message = buildMessage(
        [
          ['To', to],
          ['Subject', encodeHeader(subject)],
        ],
        body,
      );
      return send(message, context);
    },
    /** Answers an email in its thread, to its Reply-To or its sender. */
    reply_to_email: async (params, context) => {
      const messageId = toMessageId(params.messageId);
      const body = toBody(params.body);
      const original = await readHeaders(messageId, context);
      const header = (name: string) =>
        toHeaderValue(name, original.headers.get(name.toLowerCase()) ?? '', {
          required: false,
        });

      const to = header('Reply-To') || header('From');
      if (!to) throw new Error('The email has no sender to reply to');
      const subject = header('Subject');
      const headers: [string, string][] = [
        ['To', to],
        [
          'Subject',
          encodeHeader(/^re:/i.test(subject) ? subject : `Re: ${subject}`),
        ],
      ];
      const originalId = header('Message-ID');
      if (originalId) {
        const references = header('References');
        headers.push(
          ['In-Reply-To', originalId],
          [
            'References',
            references ? `${references} ${originalId}` : originalId,
          ],
        );
      }
      return send(buildMessage(headers, body), context, original.threadId);
    },
  },
};
