import { ConnectorRegistry } from '@app/connectors';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectionRequiredError,
  ProviderUnavailableError,
} from './connection-errors.js';
import { ConnectionsRepository } from './connections.repository.js';
import type { OAuthEnv } from './oauth.env.js';
import { OAuthProviderError } from './oauth-provider.js';
import { OAuthProviders } from './oauth-providers.js';
import { decrypt, encrypt, TOKEN_KEY_ID } from './token-cipher.js';

/** Refresh a bit before the real expiry, so the token does not expire during the call. */
const EXPIRY_MARGIN_MS = 60 * 1000;

/** Gives a working access token for a connected service, refreshing it when needed. */
@Injectable()
export class ConnectionTokens {
  private readonly encryptionKey: Buffer;

  constructor(
    private readonly connections: ConnectionsRepository,
    private readonly connectors: ConnectorRegistry,
    private readonly providers: OAuthProviders,
    config: ConfigService<OAuthEnv, true>,
  ) {
    this.encryptionKey = config.get('TOKEN_ENCRYPTION_KEY', { infer: true });
  }

  /**
   * The access token of the user's connection to the service, in clear text, for one call.
   * Throws `ConnectionRequiredError` when the service is not connected or needs a new
   * consent, and `ProviderUnavailableError` when the provider fails for another reason.
   */
  async getAccessToken(userId: string, serviceId: string): Promise<string> {
    const connection = await this.connections.find(userId, serviceId);
    if (!connection || connection.status !== 'active') {
      throw new ConnectionRequiredError(serviceId);
    }

    const expiresAt = connection.accessExpiresAt?.getTime() ?? 0;
    if (expiresAt > Date.now() + EXPIRY_MARGIN_MS) {
      return decrypt(connection.accessTokenEnc, this.encryptionKey);
    }

    if (!connection.refreshTokenEnc) {
      await this.connections.markNeedsReauth(connection);
      throw new ConnectionRequiredError(serviceId);
    }

    const provider = this.providerOf(serviceId);
    try {
      const tokens = await provider.refresh(
        decrypt(connection.refreshTokenEnc, this.encryptionKey),
      );
      await this.connections.updateTokens(connection, {
        accessTokenEnc: encrypt(tokens.accessToken, this.encryptionKey),
        refreshTokenEnc: tokens.refreshToken
          ? encrypt(tokens.refreshToken, this.encryptionKey)
          : undefined,
        keyId: TOKEN_KEY_ID,
        accessExpiresAt: tokens.expiresAt,
      });
      return tokens.accessToken;
    } catch (error) {
      if (!(error instanceof OAuthProviderError)) throw error;
      if (error.code === 'invalid_grant') {
        await this.connections.markNeedsReauth(connection);
        throw new ConnectionRequiredError(serviceId);
      }
      throw new ProviderUnavailableError(serviceId);
    }
  }

  private providerOf(serviceId: string) {
    const auth = this.connectors.get(serviceId).auth;
    if (!auth) throw new Error(`The service ${serviceId} has no OAuth`);
    return this.providers.get(auth.provider);
  }
}
