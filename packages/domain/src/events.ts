import {
  addDays,
  daysBetween,
  resolveLocalTime,
  UK_ZONE,
  type ResolvedTime,
  type TimeInput,
  type TimeProblem,
} from './local-time.js';

export const EVENT_KINDS = ['class', 'lecture', 'iftar', 'gathering', 'food'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const AUDIENCES = ['everyone', 'women', 'men', 'families', 'young_people'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const LONGEST_SERIES_DAYS = 370;

/** A rule kept in the mosque's own local time. Each date is worked out on its own. */
export interface EventRule {
  startDate: string;
  time: TimeInput;
  minutes: number;
  /** The last date of a weekly series. Leave out for a single event. */
  weeklyUntil?: string | undefined;
  /** Dates of the series on which nothing takes place. */
  except?: string[] | undefined;
}
export interface EventDate {
  date: string;
  startsAt: ResolvedTime;
  endsAt: string;
}
export type EventProblem =
  | { code: 'series_ends_first' }
  | { code: 'series_too_long'; days: number }
  | { code: 'not_in_series'; date: string }
  | { code: 'nothing_left' }
  | { code: 'time'; date: string; problem: TimeProblem };

/**
 * Every date of an event with its exact start. A weekly class at 18:00 stays at 18:00 when the
 * clocks change. An offset is used only on the date whose time happens twice.
 */
export function eventDates(
  rule: EventRule,
  zone = UK_ZONE,
): { ok: true; dates: EventDate[] } | { ok: false; problems: EventProblem[] } {
  const last = rule.weeklyUntil ?? rule.startDate;
  const length = daysBetween(rule.startDate, last);
  if (length < 0) return { ok: false, problems: [{ code: 'series_ends_first' }] };
  if (length > LONGEST_SERIES_DAYS)
    return { ok: false, problems: [{ code: 'series_too_long', days: length }] };
  const series: string[] = [];
  for (let date = rule.startDate; date <= last; date = addDays(date, 7)) series.push(date);
  const except = new Set(rule.except ?? []);
  const problems: EventProblem[] = [...except]
    .filter((date) => !series.includes(date))
    .map((date) => ({ code: 'not_in_series', date }));
  const dates: EventDate[] = [];
  for (const date of series.filter((d) => !except.has(d))) {
    const plain = resolveLocalTime(date, { time: rule.time.time }, zone);
    const found =
      !plain.ok && plain.problem.code === 'offset_required' && rule.time.offset
        ? resolveLocalTime(date, rule.time, zone)
        : plain;
    if (!found.ok) problems.push({ code: 'time', date, problem: found.problem });
    else
      dates.push({
        date,
        startsAt: found.value,
        endsAt: new Date(Date.parse(found.value.instant) + rule.minutes * 60_000).toISOString(),
      });
  }
  if (!problems.length && !dates.length) problems.push({ code: 'nothing_left' });
  return problems.length ? { ok: false, problems } : { ok: true, dates };
}
