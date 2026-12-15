import { z } from 'zod';

/** Answer of `POST /webhooks/github`. */
export const githubReceiptSchema = z.object({
  queued: z
    .number()
    .int()
    .min(0)
    .describe(
      'How many runs the delivery started: 0 when no workflow listens to it, or when it was already received',
    ),
});

/** Answer of `POST /webhooks/outlook_mail` to a delivery of notifications. */
export const outlookReceiptSchema = z.object({
  accepted: z
    .number()
    .int()
    .min(0)
    .describe(
      'How many email notifications were queued for the worker, which reads the emails and starts the runs',
    ),
});
