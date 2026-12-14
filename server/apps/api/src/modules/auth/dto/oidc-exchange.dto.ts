import { z } from 'zod';

/** Body of `/auth/oidc/exchange`: the code of the client's callback URL. */
export const oidcExchangeSchema = z.strictObject({
  code: z.string().min(1).max(256),
});
export type OidcExchangeInput = z.infer<typeof oidcExchangeSchema>;
