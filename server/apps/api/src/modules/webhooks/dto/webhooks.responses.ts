import { z } from 'zod';

/** Answer of `POST /webhooks/{serviceId}`. */
export const webhookReceiptSchema = z.object({
  queued: z
    .number()
    .int()
    .min(0)
    .describe(
      'How many runs the delivery started: 0 when no workflow listens to it, or when it was already received',
    ),
});
