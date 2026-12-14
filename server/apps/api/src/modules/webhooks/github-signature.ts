import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Whether GitHub signed `body` with the webhook's secret: `X-Hub-Signature-256` is
 * `sha256=` and the HMAC-SHA256 of the raw body, in hex. Compared in constant time, so the
 * answer's timing tells nothing about the right signature.
 */
export function isSignedByGitHub(
  secret: string,
  body: Buffer,
  header: string | undefined,
): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const received = Buffer.from(header.slice('sha256='.length), 'hex');
  const expected = createHmac('sha256', secret).update(body).digest();
  return (
    received.length === expected.length && timingSafeEqual(received, expected)
  );
}
