import { Injectable } from '@nestjs/common';
import { GoogleOidcClient } from './google-oidc.client.js';
import type { OidcProvider } from './oidc-provider.js';

/** The providers users can sign in with, by id, in the order of the buttons. */
@Injectable()
export class OidcProviders {
  private readonly providers: Map<string, OidcProvider>;

  constructor(google: GoogleOidcClient) {
    this.providers = new Map<string, OidcProvider>([[google.id, google]]);
  }

  /** `undefined` for an id no provider has. */
  get(id: string): OidcProvider | undefined {
    return this.providers.get(id);
  }

  list(): OidcProvider[] {
    return [...this.providers.values()];
  }
}
