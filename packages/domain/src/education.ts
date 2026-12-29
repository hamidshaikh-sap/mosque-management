import { addDays } from './local-time.js';
import { eventDates, type EventDate, type EventProblem, type EventRule } from './events.js';

/** What a teacher can record for one child at one lesson. */
export const ATTENDANCE_MARKS = ['present', 'late', 'absent', 'excused'] as const;
export type AttendanceMark = (typeof ATTENDANCE_MARKS)[number];

/**
 * Who a note is for. It is chosen once, when the note is written: a private note can never be
 * turned into a shared one.
 */
export const NOTE_AUDIENCES = ['guardians', 'teachers'] as const;
export type NoteAudience = (typeof NOTE_AUDIENCES)[number];

export const GUARDIAN_RELATIONS = ['parent', 'legal_guardian', 'carer'] as const;
export type GuardianRelation = (typeof GUARDIAN_RELATIONS)[number];
/** What the safeguarding lead saw. The paper itself and its number are never kept. */
export const GUARDIAN_PROOFS = ['birth_record', 'court_order', 'council_letter', 'other'] as const;
export type GuardianProof = (typeof GUARDIAN_PROOFS)[number];

/** One teacher cannot know more children than this, and a register stays on one page. */
export const LARGEST_CLASS = 60;

/** Nobody keeps access to a child's records for longer than this without being checked again. */
export const LONGEST_LINK_DAYS = 366;

export interface CourseRule extends Omit<EventRule, 'startDate' | 'weeklyUntil'> {
  firstDate: string;
  lastDate: string;
  /** 1 is Monday, 7 is Sunday. */
  weekdays: readonly number[];
}

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

/** Every lesson of a class that meets on one or more days of the week, in order. */
export function lessonDates(
  rule: CourseRule,
): { ok: true; dates: EventDate[] } | { ok: false; problems: EventProblem[] } {
  if (rule.lastDate < rule.firstDate)
    return { ok: false, problems: [{ code: 'series_ends_first' }] };
  const except = rule.except ?? [];
  const meets = (date: string) =>
    date >= rule.firstDate && date <= rule.lastDate && rule.weekdays.includes(weekday(date));
  const problems: EventProblem[] = except
    .filter((date) => !meets(date))
    .map((date) => ({ code: 'not_in_series', date }));
  if (problems.length) return { ok: false, problems };
  const dates: EventDate[] = [];
  for (let n = 0; n < 7; n += 1) {
    const startDate = addDays(rule.firstDate, n);
    if (!meets(startDate)) continue;
    const found = eventDates({
      startDate,
      weeklyUntil: rule.lastDate,
      time: rule.time,
      minutes: rule.minutes,
      except: except.filter((date) => weekday(date) === weekday(startDate)),
    });
    if (found.ok) dates.push(...found.dates);
    // One day of the week may be all holidays while the others still meet.
    else problems.push(...found.problems.filter((p) => p.code !== 'nothing_left'));
  }
  if (!problems.length && !dates.length) problems.push({ code: 'nothing_left' });
  if (problems.length) return { ok: false, problems };
  return { ok: true, dates: dates.sort((a, b) => a.date.localeCompare(b.date)) };
}
