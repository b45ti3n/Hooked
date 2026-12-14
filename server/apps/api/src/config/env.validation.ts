import { oauthEnvShape } from '@app/oauth';
import { createEnvValidator, nodeEnvSchema, portSchema } from '@app/shared';
import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: nodeEnvSchema,
    /** Port of the HTTP API. 8080 is the one the clients expect. */
    API_PORT: portSchema(8080),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** Signs the access tokens (HS256). */
    JWT_SECRET: z.string().min(32),
    /** The OAuth key and clients, to connect services and act with their tokens. */
    ...oauthEnvShape,
    /**
     * Secret of the GitHub App's webhook: GitHub signs each delivery with it
     * (`X-Hub-Signature-256`), and the API refuses what it didn't sign.
     */
    GITHUB_WEBHOOK_SECRET: z.string().min(16),
    /** Public origin of this API, used in the OAuth redirect URIs given to providers. */
    API_URL: z
      .url()
      .default('http://localhost:8080')
      .transform((url) => url.replace(/\/+$/, '')),
    /** Origin of the web client, used in the links sent by email. */
    WEB_URL: z.url().transform((url) => url.replace(/\/+$/, '')),
    MAIL_FROM: z.string().min(1),
    /** SMTP server. Without it, outside production, emails are written to the log. */
    SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
    /**
     * STARTTLS on `smtp://`: `required` refuses a server without it, `opportunistic`
     * upgrades when offered (Mailpit in Docker has no TLS), `never` stays in plaintext.
     * Unset: `required`, except `opportunistic` for localhost.
     */
    SMTP_STARTTLS: z.enum(['required', 'opportunistic', 'never']).optional(),
    /**
     * Set behind a reverse proxy (Caddy in production): the API then reads the client's IP
     * from the `X-Forwarded-For` the proxy adds, so the per-IP rate limits count each
     * client instead of the proxy. Never set it when clients reach the API directly: they
     * could send any `X-Forwarded-For`.
     */
    TRUST_PROXY: z.stringbool().default(false),
  })
  .refine(
    (env) => env.NODE_ENV !== 'production' || env.SMTP_URL !== undefined,
    {
      path: ['SMTP_URL'],
      message: 'SMTP_URL is required in production',
    },
  );

export type Env = z.infer<typeof envSchema>;

export const validateEnv = createEnvValidator(envSchema);
