import { z } from 'zod';

/**
 * The environment of OAuth connections, read by the API (to connect services) and by the
 * worker (to act with the tokens). Spread into each app's env schema.
 */
export const oauthEnvShape = {
  /** Encrypts the third-party OAuth tokens at rest (AES-256-GCM): 32 bytes, written in base64. */
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .transform((value) => Buffer.from(value, 'base64'))
    .refine((key) => key.length === 32, {
      message: 'TOKEN_ENCRYPTION_KEY must be 32 bytes encoded in base64',
    }),
  /** OAuth client of the Google Cloud project, used to connect Gmail. */
  GOOGLE_CLIENT_ID: z.string().min(1),
  /** Secret of that OAuth client. */
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  /** OAuth client of the Discord application, used to connect Discord and add the bot. */
  DISCORD_CLIENT_ID: z.string().min(1),
  /** Secret of that OAuth client. */
  DISCORD_CLIENT_SECRET: z.string().min(1),
  /** Token of the application's bot: the Discord Actions and REActions act as it. */
  DISCORD_BOT_TOKEN: z.string().min(1),
  /** OAuth client of the Hooked GitHub App (its Client ID), used to connect GitHub. */
  GITHUB_CLIENT_ID: z.string().min(1),
  /** A client secret of that App. */
  GITHUB_CLIENT_SECRET: z.string().min(1),
  /** The App's slug, as in `https://github.com/apps/<slug>`: where users install it. */
  GITHUB_APP_SLUG: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, {
    message: 'GITHUB_APP_SLUG must be the slug of the GitHub App',
  }),
  /** The Microsoft Entra app registration (its Application ID), used to connect Outlook. */
  MICROSOFT_CLIENT_ID: z.string().min(1),
  /** A client secret of that app registration. */
  MICROSOFT_CLIENT_SECRET: z.string().min(1),
  /**
   * Who may connect: `common` (work, school and personal Microsoft accounts), `consumers`,
   * `organizations`, or one tenant's id or domain. Must match the app's supported account
   * types.
   */
  MICROSOFT_TENANT: z
    .string()
    .regex(/^[A-Za-z0-9.-]+$/, {
      message: 'MICROSOFT_TENANT must be common, a tenant id or a domain',
    })
    .default('common'),
};

const oauthEnvSchema = z.object(oauthEnvShape);

export type OAuthEnv = z.infer<typeof oauthEnvSchema>;
