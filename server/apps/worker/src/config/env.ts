import { oauthEnvShape } from '@app/oauth';
import { createEnvValidator, nodeEnvSchema, portSchema } from '@app/shared';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  /** Port of the worker's HTTP endpoint. Differs from API_PORT so both run side by side. */
  WORKER_PORT: portSchema(8082),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** How many runs one worker executes at the same time. */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  /**
   * Whether this worker may hold the Discord Gateway connection, which pushes the Discord
   * Actions. Only one worker holds it at a time; the e2e tests switch it off.
   */
  DISCORD_GATEWAY_ENABLED: z.stringbool().default(true),
  /**
   * Where Microsoft Graph sends the Outlook change notifications: the API's
   * `/api/v1/webhooks/outlook_mail`, at a public HTTPS address (Graph refuses anything else).
   * Unset: the worker subscribes to no mailbox, and the Outlook Actions never start.
   */
  OUTLOOK_NOTIFICATION_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url({ protocol: /^https$/ }).optional(),
  ),
  /** The tokens of connected services, to act in the users' accounts. */
  ...oauthEnvShape,
});

export type WorkerEnv = z.infer<typeof envSchema>;

export const validateEnv = createEnvValidator(envSchema);
