import { toGitHubPushEvents } from '@app/connectors';
import { EventDispatcher } from '@app/events';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiError } from '../../common/errors/api-error.js';
import type { Env } from '../../config/env.validation.js';
import { isSignedByGitHub } from './github-signature.js';

/** The headers of a GitHub delivery. */
export interface GitHubDelivery {
  /** `X-GitHub-Event`: `push`, `pull_request`… */
  event: string | undefined;
  /** `X-GitHub-Delivery`: unique, kept by a redelivery. */
  deliveryId: string | undefined;
  /** `X-Hub-Signature-256`. */
  signature: string | undefined;
}

/**
 * Receives the events services push to Hooked over HTTP. Only GitHub for now: the Hooked
 * GitHub App sends the webhooks of every repository it is installed on to one URL.
 */
@Injectable()
export class WebhooksService {
  private readonly secret: string;
  private readonly appSlug: string;

  constructor(
    private readonly dispatcher: EventDispatcher,
    config: ConfigService<Env, true>,
  ) {
    this.secret = config.get('GITHUB_WEBHOOK_SECRET', { infer: true });
    this.appSlug = config.get('GITHUB_APP_SLUG', { infer: true });
  }

  /**
   * Checks the delivery's signature, then turns it into runs: recorded in `hook_events`
   * and queued, for the worker to run. Returns how many runs it started.
   */
  async receive(
    serviceId: string,
    delivery: GitHubDelivery,
    body: Buffer | undefined,
  ): Promise<number> {
    if (serviceId !== 'github') throw ApiError.notFound();
    if (!body || !isSignedByGitHub(this.secret, body, delivery.signature)) {
      throw new ApiError(
        401,
        'invalid_signature',
        'The signature is missing or does not match the body',
      );
    }
    if (!delivery.event || !delivery.deliveryId) {
      throw new ApiError(
        400,
        'bad_request',
        'X-GitHub-Event and X-GitHub-Delivery are required',
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(body.toString('utf8'));
    } catch {
      throw new ApiError(400, 'bad_request', 'The body is not JSON', {
        detail: 'Set the webhook content type to application/json',
      });
    }

    const events = toGitHubPushEvents(delivery.event, payload, {
      deliveryId: delivery.deliveryId,
      appSlug: this.appSlug,
    });
    let queued = 0;
    for (const event of events) {
      const matches = await this.dispatcher.dispatch('github', event);
      queued += matches.filter((match) => match.queued).length;
    }
    return queued;
  }
}
