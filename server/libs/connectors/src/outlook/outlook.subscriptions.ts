import type { OwnerContext } from '../connector.types.js';
import { GraphApiError, graphFetch, toGraphId } from './outlook.api.js';

/**
 * Microsoft Graph subscriptions: Graph calls Hooked's webhook when an email of the owner's
 * Inbox is created or updated, so nothing is polled. A subscription lasts at most 7 days
 * for emails: the worker renews it before it ends (`OutlookSubscriptions`), and stores what
 * routes its notifications to the owner. These calls only talk to Graph.
 */

/** What is watched: the Inbox's emails. */
export const OUTLOOK_RESOURCE = "me/mailFolders('inbox')/messages";

/**
 * How long a subscription is asked for: under Graph's 7-day limit for emails, so a clock a
 * little ahead doesn't get it refused, and renewed well before the end.
 */
export const SUBSCRIPTION_LIFETIME_MS = 3 * 24 * 60 * 60_000;

export interface OutlookSubscription {
  /** Graph's id of the subscription: each notification names it. */
  id: string;
  expiresAt: Date;
}

interface GraphSubscription {
  id: string;
  expirationDateTime: string;
}

/**
 * Subscribes to the Inbox of the owner. `notificationUrl` gets both the change and the
 * lifecycle notifications; Graph first checks it answers (`?validationToken=`).
 * `clientState` comes back with every notification: a secret only Graph and Hooked know.
 */
export async function createSubscription(
  options: { notificationUrl: string; clientState: string; now?: Date },
  context: OwnerContext,
): Promise<OutlookSubscription> {
  const created = await graphFetch<GraphSubscription>(
    '/subscriptions',
    context,
    {
      method: 'POST',
      body: {
        changeType: 'created,updated',
        notificationUrl: options.notificationUrl,
        lifecycleNotificationUrl: options.notificationUrl,
        resource: OUTLOOK_RESOURCE,
        expirationDateTime: expiry(options.now).toISOString(),
        clientState: options.clientState,
      },
    },
  );
  return toSubscription(created);
}

/**
 * Pushes the end of the subscription back, which also renews its authorization. `undefined`
 * when Graph no longer has it: subscribe again.
 */
export async function renewSubscription(
  subscriptionId: string,
  context: OwnerContext,
  now?: Date,
): Promise<OutlookSubscription | undefined> {
  try {
    const renewed = await graphFetch<GraphSubscription>(
      `/subscriptions/${toGraphId('subscriptionId', subscriptionId)}`,
      context,
      {
        method: 'PATCH',
        body: { expirationDateTime: expiry(now).toISOString() },
      },
    );
    return toSubscription(renewed);
  } catch (error) {
    if (error instanceof GraphApiError && error.status === 404)
      return undefined;
    throw error;
  }
}

/** Ends the subscription. One Graph no longer has is already ended. */
export async function deleteSubscription(
  subscriptionId: string,
  context: OwnerContext,
): Promise<void> {
  try {
    await graphFetch<undefined>(
      `/subscriptions/${toGraphId('subscriptionId', subscriptionId)}`,
      context,
      { method: 'DELETE' },
    );
  } catch (error) {
    if (error instanceof GraphApiError && error.status === 404) return;
    throw error;
  }
}

function expiry(now = new Date()): Date {
  return new Date(now.getTime() + SUBSCRIPTION_LIFETIME_MS);
}

function toSubscription(subscription: GraphSubscription): OutlookSubscription {
  const expiresAt = new Date(subscription.expirationDateTime);
  if (
    typeof subscription.id !== 'string' ||
    Number.isNaN(expiresAt.getTime())
  ) {
    throw new Error('Outlook answered with a malformed subscription');
  }
  return { id: subscription.id, expiresAt };
}
