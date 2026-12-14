import { timerConnector } from './timer.connector.js';

const schedule = timerConnector.actions!.schedule;
const everyNMinutes = timerConnector.actions!.every_n_minutes;

/** Weekdays at 08:00 in Paris: 07:00 UTC in winter. */
const WEEKDAYS_8AM = {
  days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
  time: '08:00',
  timezone: 'Europe/Paris',
};
const at = (iso: string) => new Date(iso);
const checked = (iso: string) => ({ checkedUntil: at(iso).toISOString() });

describe('timer.schedule', () => {
  it('only records the time on the first poll, even past an occurrence', async () => {
    const result = await schedule(
      WEEKDAYS_8AM,
      null,
      at('2026-12-07T09:00:00Z'),
    );
    expect(result).toEqual({
      events: [],
      cursor: { checkedUntil: '2026-12-07T09:00:00.000Z' },
    });
  });

  it('treats a cursor of another shape as a first poll', async () => {
    const result = await schedule(
      WEEKDAYS_8AM,
      { lastFiredAt: 'x' },
      at('2026-12-07T09:00:00Z'),
    );
    expect(result.events).toEqual([]);
  });

  it('does not fire before the time', async () => {
    const result = await schedule(
      WEEKDAYS_8AM,
      checked('2026-12-07T06:59:00Z'),
      at('2026-12-07T06:59:50Z'),
    );
    expect(result).toEqual({
      events: [],
      cursor: { checkedUntil: '2026-12-07T06:59:50.000Z' },
    });
  });

  it('fires once the time is reached, with the time as read in the time zone', async () => {
    const result = await schedule(
      WEEKDAYS_8AM,
      checked('2026-12-07T06:59:55Z'),
      at('2026-12-07T07:00:05Z'),
    );
    expect(result.events).toEqual([
      {
        key: '2026-12-07T07:00:00.000Z',
        payload: {
          firedAt: '2026-12-07T07:00:00.000Z',
          date: '2026-12-07',
          time: '08:00',
          weekday: 'monday',
        },
      },
    ]);
  });

  it('fires for an occurrence at the very time of the poll, and not again after', async () => {
    const first = await schedule(
      WEEKDAYS_8AM,
      checked('2026-12-07T06:59:50Z'),
      at('2026-12-07T07:00:00Z'),
    );
    expect(first.events).toHaveLength(1);
    const second = await schedule(
      WEEKDAYS_8AM,
      first.cursor,
      at('2026-12-07T07:00:10Z'),
    );
    expect(second.events).toEqual([]);
  });

  it('skips the days that are not chosen', async () => {
    const result = await schedule(
      WEEKDAYS_8AM,
      checked('2026-12-12T06:59:55Z'),
      at('2026-12-12T07:00:05Z'),
    );
    expect(result.events).toEqual([]);
  });

  it('fires only the latest occurrence after missed polls', async () => {
    const result = await schedule(
      WEEKDAYS_8AM,
      checked('2026-12-04T18:00:00Z'),
      at('2026-12-08T09:00:00Z'),
    );
    expect(result.events.map((event) => event.payload)).toEqual([
      {
        firedAt: '2026-12-08T07:00:00.000Z',
        date: '2026-12-08',
        time: '08:00',
        weekday: 'tuesday',
      },
    ]);
  });

  it('follows daylight saving time', async () => {
    const result = await schedule(
      { days: ['monday'], time: '08:00', timezone: 'Europe/Paris' },
      checked('2026-07-06T05:59:00Z'),
      at('2026-07-06T06:00:01Z'),
    );
    expect(result.events[0]?.payload).toMatchObject({
      firedAt: '2026-07-06T06:00:00.000Z',
      time: '08:00',
    });
  });

  it('reads the date in the time zone, not in UTC', async () => {
    const result = await schedule(
      { days: ['monday'], time: '00:30', timezone: 'Asia/Tokyo' },
      checked('2026-12-06T15:29:00Z'),
      at('2026-12-06T15:30:01Z'),
    );
    expect(result.events[0]?.payload).toEqual({
      firedAt: '2026-12-06T15:30:00.000Z',
      date: '2026-12-07',
      time: '00:30',
      weekday: 'monday',
    });
  });

  it('accepts UTC as a time zone', async () => {
    const result = await schedule(
      { days: ['sunday'], time: '23:59', timezone: 'UTC' },
      checked('2026-12-06T23:58:00Z'),
      at('2026-12-06T23:59:30Z'),
    );
    expect(result.events).toHaveLength(1);
  });

  it('refuses invalid params', async () => {
    const now = at('2026-12-07T07:00:00Z');
    for (const params of [
      { ...WEEKDAYS_8AM, days: [] },
      { ...WEEKDAYS_8AM, days: ['funday'] },
      { ...WEEKDAYS_8AM, time: '24:00' },
      { ...WEEKDAYS_8AM, time: '8:00' },
      { ...WEEKDAYS_8AM, timezone: 'Mars/Olympus' },
    ]) {
      await expect(schedule(params, null, now)).rejects.toThrow(
        /Invalid params/,
      );
    }
  });
});

describe('timer.every_n_minutes', () => {
  it('only records the time on the first poll', async () => {
    expect(
      await everyNMinutes({ minutes: 5 }, null, at('2026-12-07T08:00:00Z')),
    ).toEqual({
      events: [],
      cursor: { lastFiredAt: '2026-12-07T08:00:00.000Z' },
    });
  });

  it('waits for the interval, then fires and counts again from there', async () => {
    const cursor = { lastFiredAt: '2026-12-07T08:00:00.000Z' };
    const early = await everyNMinutes(
      { minutes: 5 },
      cursor,
      at('2026-12-07T08:04:59Z'),
    );
    expect(early).toEqual({ events: [], cursor });

    const due = await everyNMinutes(
      { minutes: 5 },
      cursor,
      at('2026-12-07T08:05:03Z'),
    );
    expect(due).toEqual({
      events: [
        {
          key: '2026-12-07T08:05:03.000Z',
          payload: { firedAt: '2026-12-07T08:05:03.000Z' },
        },
      ],
      cursor: { lastFiredAt: '2026-12-07T08:05:03.000Z' },
    });
  });

  it('fires once after missed intervals', async () => {
    const result = await everyNMinutes(
      { minutes: 5 },
      { lastFiredAt: '2026-12-07T08:00:00.000Z' },
      at('2026-12-07T09:00:00Z'),
    );
    expect(result.events).toHaveLength(1);
  });

  it('refuses an interval under 5 minutes or that is not whole', async () => {
    const now = at('2026-12-07T08:00:00Z');
    for (const minutes of [4, 1441, 5.5, '10']) {
      await expect(everyNMinutes({ minutes }, null, now)).rejects.toThrow(
        /Invalid params/,
      );
    }
  });
});
