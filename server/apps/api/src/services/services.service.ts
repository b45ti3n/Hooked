import { createHash } from 'node:crypto';
import { type ConnectorAuth, ConnectorRegistry } from '@app/connectors';
import {
  type Connection,
  ConnectionsRepository,
  decrypt,
  encrypt,
  type OAuthProvider,
  OAuthProviderError,
  OAuthProviders,
  TOKEN_KEY_ID,
} from '@app/oauth';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { generateToken, hashToken } from '../common/cipher/tokens.js';
import { ApiError } from '../common/errors/api-error.js';
import type { Env } from '../config/env.validation.js';
import { CatalogService } from '../modules/catalog/catalog.service.js';
import {
  type OAuthFlow,
  OAuthFlowsRepository,
} from './oauth-flows.repository.js';
import type { CallbackQuery } from './services.schemas.js';

/** How long the user has to accept at the provider. */
const FLOW_TTL_MS = 10 * 60 * 1000;

export type OAuthClient = 'web' | 'mobile';

/** Codes sent back to the client in the redirect, see docs/api.md. */
type CallbackError =
  | 'access_denied'
  | 'flow_expired'
  | 'missing_scopes'
  | 'provider_error'
  | 'internal_error';

/** One entry of `GET /services`: the user's state for a service of the catalogue. */
export interface UserServiceState {
  id: string;
  subscribed: boolean;
  connection: {
    status: string;
    accountLabel: string | null;
    connectedAt: Date;
  } | null;
}

/** A service connected with OAuth: its provider, and the scopes its connector needs. */
interface OAuthService {
  provider: OAuthProvider;
  scopes: ConnectorAuth['scopes'];
}

@Injectable()
export class ServicesService {
  private readonly logger = new Logger(ServicesService.name);
  private readonly encryptionKey: Buffer;
  private readonly apiUrl: string;
  private readonly webUrl: string;

  constructor(
    private readonly flows: OAuthFlowsRepository,
    private readonly connections: ConnectionsRepository,
    private readonly providers: OAuthProviders,
    private readonly catalog: CatalogService,
    private readonly connectors: ConnectorRegistry,
    config: ConfigService<Env, true>,
  ) {
    this.encryptionKey = config.get('TOKEN_ENCRYPTION_KEY', { infer: true });
    this.apiUrl = config.get('API_URL', { infer: true });
    this.webUrl = config.get('WEB_URL', { infer: true });
  }

  /** The user's state for every service of the catalogue, in its order. */
  async list(userId: string): Promise<UserServiceState[]> {
    const subscribed = new Map(
      (await this.connections.listForUser(userId)).map((s) => [
        s.serviceId,
        s.connection,
      ]),
    );
    return this.catalog.getCatalog().services.map(({ id }) => {
      const connection = subscribed.get(id);
      return {
        id,
        subscribed: subscribed.has(id),
        connection: connection
          ? {
              status: connection.status,
              accountLabel: connection.accountLabel,
              connectedAt: connection.connectedAt,
            }
          : null,
      };
    });
  }

  /**
   * Starts connecting a service for the user: stores an OAuth flow and returns the URL of
   * the provider's consent page.
   */
  async authorize(
    serviceId: string,
    userId: string,
    client: OAuthClient,
  ): Promise<string> {
    const service = this.oauthServiceOf(serviceId);
    if (service === undefined) throw ApiError.notFound();
    if (service === 'none') {
      throw new ApiError(
        409,
        'no_auth_needed',
        'The service needs no connection',
      );
    }
    const { provider, scopes } = service;

    // 1. Two random secrets: the state (our ticket) and the PKCE code verifier.
    const state = generateToken();
    const codeVerifier = generateToken();

    // 2. What the provider receives instead of the verifier: its SHA-256, in base64url.
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');

    // 3. Remember who is connecting what, until the provider sends the user back.
    await this.flows.create({
      stateHash: hashToken(state),
      purpose: 'connect',
      provider: provider.id,
      serviceId,
      userId,
      client,
      codeVerifierEnc: encrypt(codeVerifier, this.encryptionKey),
      expiresAt: new Date(Date.now() + FLOW_TTL_MS),
    });

    // 4. The consent page, asking for what the service needs. The client opens it.
    return provider.authorizationUrl({
      redirectUri: this.redirectUri(serviceId),
      scopes: [...provider.identityScopes, ...scopes],
      state,
      codeChallenge,
    });
  }

  /**
   * Finishes connecting the service when the provider sends the user back, and returns
   * where to redirect the user: the services page of the client that started, with the
   * result. Never throws: the user is in a browser tab, and must land back on the client
   * whatever happens.
   */
  async callback(serviceId: string, query: CallbackQuery): Promise<string> {
    let client: OAuthClient = 'web';
    try {
      // 1. Find the flow by its state, and delete it: a state works only once.
      const flow = query.state
        ? await this.flows.consume(hashToken(query.state))
        : undefined;
      if (flow?.client === 'mobile') client = 'mobile';

      const result = await this.connect(serviceId, query, flow);
      if ('error' in result) {
        return this.clientRedirect(client, serviceId, { error: result.error });
      }
      // 8. A setup left at the provider (installing the GitHub App): the web client goes
      //    there first; the provider sends the user back to it (see docs/oauth.md).
      if (client === 'web' && result.setupUrl) return result.setupUrl;
      return this.clientRedirect(client, serviceId, { status: 'connected' });
    } catch (error) {
      // A bug or the database: the details go to the log, never to the redirect.
      this.logger.error(
        `Connecting ${serviceId} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      return this.clientRedirect(client, serviceId, {
        error: 'internal_error',
      });
    }
  }

  /**
   * Steps 2 to 7 of the callback. Returns the error to send back, or where the web client
   * should finish the setup at the provider, if anywhere.
   */
  private async connect(
    serviceId: string,
    query: CallbackQuery,
    flow: OAuthFlow | undefined,
  ): Promise<{ error: CallbackError } | { setupUrl?: string }> {
    // 2. The flow must have been started for this service, at its provider, and still be
    //    valid: a flow of another service must not connect this one with its consent.
    const service = this.oauthServiceOf(serviceId);
    if (
      !flow ||
      typeof service !== 'object' ||
      flow.purpose !== 'connect' ||
      flow.serviceId !== serviceId ||
      flow.provider !== service.provider.id ||
      !flow.userId ||
      !flow.codeVerifierEnc ||
      flow.expiresAt.getTime() < Date.now()
    ) {
      return { error: 'flow_expired' };
    }
    const { provider, scopes } = service;

    // 3. The user refused on the provider's page.
    if (query.error || !query.code) return { error: 'access_denied' };

    try {
      // 4. Trade the code and the PKCE verifier for tokens, server to server.
      const codeVerifier = decrypt(flow.codeVerifierEnc, this.encryptionKey);
      const tokens = await provider.exchangeCode(
        query.code,
        codeVerifier,
        this.redirectUri(serviceId),
      );

      // 5. The user may have unticked some permissions the service needs.
      if (!scopes.every((scope) => tokens.scopes.includes(scope))) {
        return { error: 'missing_scopes' };
      }

      // 6. A label to show which account is connected.
      const accountLabel = await provider.fetchAccountLabel(tokens.accessToken);

      // 7. Encrypt the tokens, then save the connection for this user.
      await this.connections.save({
        userId: flow.userId,
        serviceId,
        accountLabel,
        accessTokenEnc: encrypt(tokens.accessToken, this.encryptionKey),
        refreshTokenEnc: tokens.refreshToken
          ? encrypt(tokens.refreshToken, this.encryptionKey)
          : undefined,
        keyId: TOKEN_KEY_ID,
        accessExpiresAt: tokens.expiresAt,
      });

      return flow.client === 'web'
        ? { setupUrl: await this.setupUrl(provider, tokens.accessToken) }
        : {};
    } catch (error) {
      // The provider refused, failed, or couldn't be reached.
      if (error instanceof OAuthProviderError)
        return { error: 'provider_error' };
      throw error;
    }
  }

  /**
   * Where the provider still needs the user, if anywhere. Best effort: the connection is
   * saved, so failing to tell only skips the step.
   */
  private async setupUrl(
    provider: OAuthProvider,
    accessToken: string,
  ): Promise<string | undefined> {
    try {
      return await provider.setupUrl?.(accessToken);
    } catch (error) {
      this.logger.warn(
        `Could not check the setup at ${provider.id}: ${String(error)}`,
      );
      return undefined;
    }
  }

  /**
   * Deletes the user's connection to the service, after asking its provider to forget the
   * grant. The subscription stays. 404 when there is no connection.
   */
  async disconnect(userId: string, serviceId: string): Promise<void> {
    const service = this.oauthServiceOf(serviceId);
    if (typeof service !== 'object') throw ApiError.notFound();

    const connection = await this.connections.delete(userId, serviceId);
    if (!connection) throw ApiError.notFound();
    await this.revoke(service.provider, connection);
  }

  /**
   * Best effort: the tokens are already deleted, so Hooked can no longer act even when the
   * provider fails.
   */
  private async revoke(
    provider: OAuthProvider,
    connection: Connection,
  ): Promise<void> {
    try {
      await provider.revoke({
        accessToken: decrypt(connection.accessTokenEnc, this.encryptionKey),
        refreshToken: connection.refreshTokenEnc
          ? decrypt(connection.refreshTokenEnc, this.encryptionKey)
          : undefined,
      });
    } catch (error) {
      this.logger.warn(
        `Could not revoke the ${connection.serviceId} connection ${connection.id}: ${String(error)}`,
      );
    }
  }

  /**
   * How the user connects the service: `undefined` when the catalogue doesn't have it,
   * `'none'` when it needs no connection, else its provider and scopes.
   */
  private oauthServiceOf(serviceId: string): OAuthService | 'none' | undefined {
    const service = this.catalog
      .getCatalog()
      .services.find((s) => s.id === serviceId);
    if (!service) return undefined;
    if (service.auth.type === 'none') return 'none';
    // The catalogue and the connectors agree (catalog-connectors.spec.ts).
    const auth = this.connectors.get(serviceId).auth;
    if (!auth) throw new Error(`The connector of ${serviceId} has no auth`);
    return { provider: this.providers.get(auth.provider), scopes: auth.scopes };
  }

  /** The services page of the web or mobile client, with the result in the query. */
  private clientRedirect(
    client: OAuthClient,
    serviceId: string,
    result: { status: 'connected' } | { error: CallbackError },
  ): string {
    const base =
      client === 'mobile' ? 'area://services' : `${this.webUrl}/services`;
    const params = new URLSearchParams({ service: serviceId, ...result });
    return `${base}?${params.toString()}`;
  }

  /** Where the provider sends the user back: must match the URI declared at the provider. */
  private redirectUri(serviceId: string): string {
    return `${this.apiUrl}/api/v1/services/${serviceId}/connection/callback`;
  }
}
