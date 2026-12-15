import type { PushEvent } from '../connector.types.js';
import { outlookListeners } from './outlook.actions.js';
import { OUTLOOK_EVENTS } from './outlook.events.js';

function event(type: string, data: Record<string, unknown> = {}): PushEvent {
  return {
    type,
    key: `k:${type}`,
    scope: 'user-1',
    data: {
      from: 'billing@contoso.com',
      fromName: 'Contoso Billing',
      subject: 'Invoice 118',
      preview: 'Please pay',
      body: 'Please pay before Friday',
      hasAttachments: true,
      importance: 'high',
      ...data,
    },
  };
}

describe('outlookListeners', () => {
  const { new_email: newEmail, email_flagged: flagged } = outlookListeners;
  const received = event(OUTLOOK_EVENTS.received);

  it('listen to their event types', () => {
    expect(newEmail.events).toEqual([OUTLOOK_EVENTS.received]);
    expect(flagged.events).toEqual([OUTLOOK_EVENTS.flagged]);
  });

  it('match any email without filters, forms sending empty strings', () => {
    expect(newEmail.match({}, received)).toEqual({
      key: received.key,
      payload: received.data,
    });
    expect(
      newEmail.match(
        { from: '', subject: ' ', keyword: '', hasAttachment: 'any' },
        received,
      ),
    ).not.toBeNull();
  });

  it('filter by sender address or name, subject and keyword, case ignored', () => {
    expect(newEmail.match({ from: 'CONTOSO.com' }, received)).not.toBeNull();
    expect(newEmail.match({ from: 'billing' }, received)).not.toBeNull();
    expect(newEmail.match({ from: 'fabrikam' }, received)).toBeNull();
    expect(newEmail.match({ subject: 'invoice' }, received)).not.toBeNull();
    expect(newEmail.match({ subject: 'receipt' }, received)).toBeNull();
    expect(newEmail.match({ keyword: 'friday' }, received)).not.toBeNull();
    expect(newEmail.match({ keyword: 'monday' }, received)).toBeNull();
  });

  it('filter by attachments and importance', () => {
    expect(newEmail.match({ hasAttachment: 'yes' }, received)).not.toBeNull();
    expect(newEmail.match({ hasAttachment: 'no' }, received)).toBeNull();
    expect(newEmail.match({ importance: 'high' }, received)).not.toBeNull();
    expect(newEmail.match({ importance: 'low' }, received)).toBeNull();
    expect(
      newEmail.match(
        { hasAttachment: 'no' },
        event(OUTLOOK_EVENTS.received, { hasAttachments: false }),
      ),
    ).not.toBeNull();
  });

  it('filters a flagged email by sender and subject', () => {
    const pushed = event(OUTLOOK_EVENTS.flagged);
    expect(flagged.match({ from: 'contoso' }, pushed)).not.toBeNull();
    expect(flagged.match({ subject: 'other' }, pushed)).toBeNull();
  });
});
