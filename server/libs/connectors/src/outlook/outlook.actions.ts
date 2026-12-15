import type {
  ActionListener,
  PushEvent,
  TriggerEvent,
} from '../connector.types.js';
import { OUTLOOK_EVENTS as E } from './outlook.events.js';

/**
 * The Actions: each listens to one event type and keeps the emails that pass the trigger's
 * filters. The events come from the owner's own mailbox (the dispatcher only gives a
 * workflow the events of its owner), so there is no mailbox to choose. An empty filter is no
 * filter: forms send `''` for a field left blank. Text filters are "contains", case ignored.
 */

type Params = Record<string, unknown>;
type Data = Record<string, unknown>;

function filter(params: Params, name: string): string | undefined {
  const value = params[name];
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim().toLowerCase()
    : undefined;
}

/** True when the filter is not set, or one of `fields` contains it, case ignored. */
function containsIfSet(
  params: Params,
  name: string,
  ...fields: unknown[]
): boolean {
  const expected = filter(params, name);
  return (
    expected === undefined ||
    fields.some(
      (field) =>
        typeof field === 'string' && field.toLowerCase().includes(expected),
    )
  );
}

/** True when the choice is unset or `any`, or equals `actual`. */
function choiceIfSet(params: Params, name: string, actual: unknown): boolean {
  const expected = filter(params, name);
  return expected === undefined || expected === 'any' || expected === actual;
}

const fromAndSubject = (params: Params, data: Data) =>
  containsIfSet(params, 'from', data.from, data.fromName) &&
  containsIfSet(params, 'subject', data.subject);

function listener(
  event: string,
  accept: (params: Params, data: Data) => boolean,
): ActionListener {
  return {
    events: [event],
    match(params: Params, pushed: PushEvent): TriggerEvent | null {
      if (!accept(params, pushed.data)) return null;
      return { key: pushed.key, payload: pushed.data };
    },
  };
}

export const outlookListeners: Record<string, ActionListener> = {
  new_email: listener(
    E.received,
    (params, data) =>
      fromAndSubject(params, data) &&
      containsIfSet(params, 'keyword', data.subject, data.preview, data.body) &&
      choiceIfSet(
        params,
        'hasAttachment',
        data.hasAttachments === true ? 'yes' : 'no',
      ) &&
      choiceIfSet(
        params,
        'importance',
        typeof data.importance === 'string'
          ? data.importance.toLowerCase()
          : undefined,
      ),
  ),
  email_flagged: listener(E.flagged, fromAndSubject),
};
