import { Temporal } from 'temporal-polyfill';

export const UK_ZONE = 'Europe/London';

/** A wall-clock time typed by a person. `offset` is needed only when the clock repeats. */
export interface TimeInput {
  time: string;
  offset?: string | undefined;
}

export interface ResolvedTime {
  /** ISO instant in UTC. */
  instant: string;
  /** Wall-clock time as the mosque reads it. */
  local: string;
  offset: string;
}

export type TimeProblem =
  | { code: 'invalid_time'; time: string }
  | { code: 'time_does_not_exist'; time: string }
  | { code: 'offset_required'; time: string; offsets: [string, string] }
  | { code: 'offset_mismatch'; time: string; given: string; allowed: string[] };

export type TimeResult = { ok: true; value: ResolvedTime } | { ok: false; problem: TimeProblem };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Turn a local date and time into an exact instant without ever guessing.
 * A time skipped by the spring change is refused. A time repeated by the autumn
 * change is refused until someone says which one they mean.
 */
export function resolveLocalTime(date: string, input: TimeInput, zone = UK_ZONE): TimeResult {
  const { time, offset } = input;
  if (!TIME.test(time) || !isLocalDate(date)) {
    return { ok: false, problem: { code: 'invalid_time', time } };
  }
  const plain = Temporal.PlainDateTime.from(`${date}T${time}`);
  const earlier = plain.toZonedDateTime(zone, { disambiguation: 'earlier' });
  const later = plain.toZonedDateTime(zone, { disambiguation: 'later' });

  if (!earlier.toPlainDateTime().equals(plain)) {
    return { ok: false, problem: { code: 'time_does_not_exist', time } };
  }

  const ambiguous = !earlier.toInstant().equals(later.toInstant());
  const candidates = ambiguous ? [earlier, later] : [earlier];
  if (offset === undefined) {
    if (ambiguous) {
      return {
        ok: false,
        problem: { code: 'offset_required', time, offsets: [earlier.offset, later.offset] },
      };
    }
    return { ok: true, value: toResolved(earlier, time) };
  }
  const match = candidates.find((c) => c.offset === offset);
  if (!match) {
    return {
      ok: false,
      problem: {
        code: 'offset_mismatch',
        time,
        given: offset,
        allowed: candidates.map((c) => c.offset),
      },
    };
  }
  return { ok: true, value: toResolved(match, time) };
}

function toResolved(z: Temporal.ZonedDateTime, local: string): ResolvedTime {
  return { instant: z.toInstant().toString(), local, offset: z.offset };
}

/** Strict YYYY-MM-DD that is a real calendar date. */
export function isLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString() === value;
  } catch {
    return false;
  }
}

export function isFriday(date: string): boolean {
  return Temporal.PlainDate.from(date).dayOfWeek === 5;
}

export function addDays(date: string, days: number): string {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}

export function daysBetween(from: string, to: string): number {
  return Temporal.PlainDate.from(from).until(Temporal.PlainDate.from(to), { largestUnit: 'days' })
    .days;
}

/** The mosque's civil date at an instant. */
export function localDateAt(epochMs: number, zone = UK_ZONE): string {
  return Temporal.Instant.fromEpochMilliseconds(epochMs)
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toString();
}

/** The mosque's wall-clock time (HH:MM) at an instant. */
export function localClockAt(epochMs: number, zone = UK_ZONE): string {
  return Temporal.Instant.fromEpochMilliseconds(epochMs)
    .toZonedDateTimeISO(zone)
    .toPlainTime()
    .toString({ smallestUnit: 'minute' });
}

/**
 * One moment for a clock time, for when nobody can be asked which one is meant. A time that the
 * spring change skips becomes the hour after it, and one that happens twice means the first.
 */
export function momentOf(date: string, time: string, zone = UK_ZONE): number {
  return Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(zone, {
    disambiguation: 'compatible',
  }).epochMilliseconds;
}

/** Epoch ms at which the given civil date ends. Correct on 23 and 25 hour days. */
export function endOfLocalDay(date: string, zone = UK_ZONE): number {
  return Temporal.PlainDate.from(date).add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds;
}

export function startOfLocalDay(date: string, zone = UK_ZONE): number {
  return Temporal.PlainDate.from(date).toZonedDateTime(zone).epochMilliseconds;
}

/** Weekly rule kept in local time; each occurrence is resolved on its own date. */
export function weeklyDates(from: string, until: string, isoWeekday: number): string[] {
  let day = Temporal.PlainDate.from(from);
  const last = Temporal.PlainDate.from(until);
  day = day.add({ days: (isoWeekday - day.dayOfWeek + 7) % 7 });
  const out: string[] = [];
  while (Temporal.PlainDate.compare(day, last) <= 0) {
    out.push(day.toString());
    day = day.add({ days: 7 });
  }
  return out;
}
