import type { NextFunction, Request, Response } from 'express';

/** The largest delivery GitHub sends: it caps webhook payloads at 25 MB. */
export const MAX_WEBHOOK_BYTES = 25 * 1024 * 1024;

/** A request whose body this middleware read, as received. */
export type RawBodyRequest = Request & { rawBody?: Buffer };

/**
 * Reads the body of a webhook as raw bytes into `req.rawBody`, before the JSON parser: the
 * signature is computed over the exact bytes sent, and the JSON parser's 100 kB limit is
 * too small for a large push. The body is parsed only once its signature is checked. A
 * consumed request is one the JSON parser skips.
 *
 * Mounted on the webhook routes only, by `configureApp`: the other routes keep the parser
 * and its limit.
 */
export function readRawBody(limit = MAX_WEBHOOK_BYTES) {
  return (req: RawBodyRequest, res: Response, next: NextFunction): void => {
    const tooLarge = () => {
      res.status(413).type('application/problem+json').json({
        status: 413,
        code: 'payload_too_large',
        title: 'Request body is too large',
      });
    };
    if (Number(req.headers['content-length'] ?? 0) > limit) {
      tooLarge();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        tooLarge();
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      req.rawBody = Buffer.concat(chunks);
      next();
    });
    req.on('error', (error) => {
      if (done) return;
      done = true;
      next(error);
    });
  };
}
