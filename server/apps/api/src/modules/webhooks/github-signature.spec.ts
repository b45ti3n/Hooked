import { createHmac } from 'node:crypto';
import { isSignedByGitHub } from './github-signature.js';

describe('isSignedByGitHub', () => {
  const secret = "It's a Secret to Everybody";
  const body = Buffer.from('Hello, World!');

  it("accepts GitHub's own example", () => {
    // From GitHub's documentation on validating webhook deliveries.
    expect(
      isSignedByGitHub(
        secret,
        body,
        'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17',
      ),
    ).toBe(true);
  });

  it('refuses another body, another secret, or no signature', () => {
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    expect(
      isSignedByGitHub(secret, Buffer.from('Hello, World?'), signature),
    ).toBe(false);
    expect(isSignedByGitHub('another secret', body, signature)).toBe(false);
    expect(isSignedByGitHub(secret, body, undefined)).toBe(false);
  });

  it('refuses the older SHA-1 header and malformed values', () => {
    const sha1 = `sha1=${createHmac('sha1', secret).update(body).digest('hex')}`;
    expect(isSignedByGitHub(secret, body, sha1)).toBe(false);
    expect(isSignedByGitHub(secret, body, 'sha256=')).toBe(false);
    expect(isSignedByGitHub(secret, body, 'sha256=not-hex')).toBe(false);
  });
});
