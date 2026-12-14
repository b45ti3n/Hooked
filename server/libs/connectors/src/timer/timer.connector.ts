import { Cron } from 'croner';
import { z } from 'zod';
import type { Connector, TriggerEvent } from '../connector.types.js';

/**
 * The built-in `timer` service: Actions that fire at given times, without any third party.
 * Both are polled by the worker, which calls them every few seconds; they decide whether
 * a time was reached since the last call, kept in the cursor.
 */

export const WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;

/** IANA time zones the runtime knows, plus `UTC`, which `Intl` leaves out of the list. */
export const TIMEZONES: readonly string[] = [
  'UTC',
  ...Intl.supportedValuesOf('timeZone'),
];

export const MIN_INTERVAL_MINUTES = 5;
export const MAX_INTERVAL_MINUTES = 1440;

const scheduleParams = z.object({
  days: z.array(z.enum(WEEKDAYS)).min(1),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be HH:MM'),
  timezone: z
    .string()
    .refine((zone) => TIMEZONES.includes(zone), 'unknown timezone'),
});

const intervalParams = z.object({
  minutes: z.number().int().min(MIN_INTERVAL_MINUTES).max(MAX_INTERVAL_MINUTES),
});

/** Up to when the poller has looked. Anything else (`null`, a stale shape) is a first poll. */
const cursorSchema = z.object({ checkedUntil: z.iso.datetime() });
const intervalCursorSchema = z.object({ lastFiredAt: z.iso.datetime() });

/** Cron's day of the week: 0 is Sunday. */
const CRON_DAY: Record<(typeof WEEKDAYS)[number], number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

export const timerConnector: Connector = {
  serviceId: 'timer',
  actions: {
    /**
     * Fires at `time` on each of `days`, in `timezone`. The first poll only records the
     * time: an occurrence before the trigger was enabled doesn't fire. When polls were
     * missed (the worker was down), only the latest occurrence fires, once.
     */
    schedule: async (params, cursor, now) => {
      const { days, time, timezone } = parse(scheduleParams, params);
      const next = { checkedUntil: now.toISOString() };
      const previous = cursorSchema.safeParse(cursor);
      if (!previous.success) return { events: [], cursor: next };

      const [hour, minute] = time.split(':').map(Number);
      const weekdays = [...new Set(days.map((day) => CRON_DAY[day]))].join(',');
      const cron = new Cron(`${minute} ${hour} * * ${weekdays}`, { timezone });
      const [latest] = cron.previousRuns(1, new Date(now.getTime() + 1));
      const since = new Date(previous.data.checkedUntil);
      const events =
        latest && latest > since ? [scheduleEvent(latest, timezone)] : [];
      return { events, cursor: next };
    },

    /** Fires every `minutes`, counted from the first poll, then from the last firing. */
    every_n_minutes: async (params, cursor, now) => {
      const { minutes } = parse(intervalParams, params);
      const previous = intervalCursorSchema.safeParse(cursor);
      if (!previous.success) {
        return { events: [], cursor: { lastFiredAt: now.toISOString() } };
      }
      const due =
        new Date(previous.data.lastFiredAt).getTime() + minutes * 60_000;
      if (now.getTime() < due) return { events: [], cursor: previous.data };

      const firedAt = now.toISOString();
      return {
        events: [{ key: firedAt, payload: { firedAt } }],
        cursor: { lastFiredAt: firedAt },
      };
    },
  },
  reactions: {},
};

function parse<T extends z.ZodType>(schema: T, params: unknown): z.output<T> {
  const result = schema.safeParse(params);
  if (!result.success) {
    throw new Error(`Invalid params: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** The occurrence, as an instant and as it reads on a clock in `timezone`. */
function scheduleEvent(occurrence: Date, timezone: string): TriggerEvent {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'long',
      hourCycle: 'h23',
    })
      .formatToParts(occurrence)
      .map((part) => [part.type, part.value]),
  );
  const firedAt = occurrence.toISOString();
  return {
    key: firedAt,
    payload: {
      firedAt,
      date: `${parts.year}-${parts.month}-${parts.day}`,
      time: `${parts.hour}:${parts.minute}`,
      weekday: parts.weekday.toLowerCase(),
    },
  };
}
