import { Inject, Injectable, Optional } from '@nestjs/common';
import type {
  ActionListener,
  ActionPoller,
  Connector,
  ConnectorSecrets,
  OptionsProvider,
  PushSource,
  ReactionHandler,
} from './connector.types.js';
import { createDiscordConnector } from './discord/discord.connector.js';
import { githubConnector } from './github/github.connector.js';
import { gmailConnector } from './gmail/gmail.connector.js';
import { outlookMailConnector } from './outlook/outlook.connector.js';
import { timerConnector } from './timer/timer.connector.js';

/** The injection token of the app's own secrets: `ConnectorsModule` reads them from the env. */
export const CONNECTOR_SECRETS = Symbol('CONNECTOR_SECRETS');

@Injectable()
export class ConnectorRegistry {
  private readonly connectors = new Map<string, Connector>();

  constructor(
    @Optional() @Inject(CONNECTOR_SECRETS) secrets: ConnectorSecrets = {},
  ) {
    const all: Connector[] = [
      createDiscordConnector({ botToken: secrets.discordBotToken }),
      githubConnector,
      gmailConnector,
      outlookMailConnector,
      timerConnector,
    ];
    for (const connector of all) {
      if (this.connectors.has(connector.serviceId)) {
        throw new Error(
          `Two connectors for the service ${connector.serviceId}`,
        );
      }
      this.connectors.set(connector.serviceId, connector);
    }
  }

  /** Every connector, to compare with the catalogue. */
  list(): Connector[] {
    return [...this.connectors.values()];
  }

  get(serviceId: string): Connector {
    const connector = this.connectors.get(serviceId);
    if (!connector) {
      throw new Error(`No connector for the service ${serviceId}`);
    }
    return connector;
  }

  getReaction(serviceId: string, reactionId: string): ReactionHandler {
    const reaction = this.get(serviceId).reactions[reactionId];
    if (!reaction) {
      throw new Error(`The service ${serviceId} has no reaction ${reactionId}`);
    }
    return reaction;
  }

  getPoller(serviceId: string, actionId: string): ActionPoller {
    const poller = this.get(serviceId).actions?.[actionId];
    if (!poller) {
      throw new Error(
        `The service ${serviceId} has no polled action ${actionId}`,
      );
    }
    return poller;
  }

  getListener(serviceId: string, actionId: string): ActionListener {
    const listener = this.get(serviceId).listeners?.[actionId];
    if (!listener) {
      throw new Error(
        `The service ${serviceId} has no pushed action ${actionId}`,
      );
    }
    return listener;
  }

  getPushSource(serviceId: string): PushSource {
    const push = this.get(serviceId).push;
    if (!push) {
      throw new Error(`The service ${serviceId} pushes no events`);
    }
    return push;
  }

  /** The options provider of `optionsId`, or `undefined` when the service has none. */
  findOptions(
    serviceId: string,
    optionsId: string,
  ): OptionsProvider | undefined {
    const options = this.connectors.get(serviceId)?.options;
    return options && Object.hasOwn(options, optionsId)
      ? options[optionsId]
      : undefined;
  }

  /** `[serviceId, actionId]` of every Action detected by polling. */
  polledActions(): [string, string][] {
    return this.list().flatMap((connector) =>
      Object.keys(connector.actions ?? {}).map((actionId): [string, string] => [
        connector.serviceId,
        actionId,
      ]),
    );
  }

  /** The ids of the service's pushed Actions that listen to events of `type`. */
  listenersOf(serviceId: string, type: string): string[] {
    const listeners = this.connectors.get(serviceId)?.listeners ?? {};
    return Object.entries(listeners)
      .filter(([, listener]) => listener.events.includes(type))
      .map(([actionId]) => actionId);
  }
}
