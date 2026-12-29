import { addDays, localDateAt, momentOf } from './local-time.js';

/** What came of a case, without saying what the case was about. */
export const CARE_OUTCOMES = ['helped', 'referred', 'not_possible', 'not_reached'] as const;
export type CareOutcome = (typeof CARE_OUTCOMES)[number];
/** A call that was made, or a note. Only a note must have words. */
export const CARE_ENTRIES = ['spoke', 'no_answer', 'note'] as const;
export type CareEntry = (typeof CARE_ENTRIES)[number];
export const CARE_VOICES = ['either', 'woman', 'man'] as const;
export type CareVoice = (typeof CARE_VOICES)[number];
export const CARE_STAGES = ['waiting', 'working', 'closed', 'review', 'withdrawn'] as const;
export type CareStage = (typeof CARE_STAGES)[number];

/** How long a person can ask somebody else to look at an answer. */
export const REVIEW_DAYS = 28;
/** How soon a review should be finished. Reviewers are reminded after that. */
export const REVIEW_AIM_DAYS = 7;
/** How soon after a conversation the person should have an answer. The lead is reminded after that. */
export const ANSWER_AIM_DAYS = 7;
/** Tries on this many days, before a case can end without having reached the person. */
export const TRIES = 3;
/** Shorter than this, and a volunteer with two calls to make would miss it. */
export const SHORTEST_WINDOW_MINUTES = 60;

/** Days of the week (1 is Monday) and clock times at the mosque, such as 10:00 to 16:00. */
export interface CallTimes {
  days: readonly number[];
  from: string;
  to: string;
}
export type CallTimesProblem = 'day_not_staffed' | 'outside_hours' | 'too_short';

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
/** The safe time on this date. Null on other days, and when a clock change leaves nothing of it. */
const windowOn = (safe: CallTimes, date: string) => {
  if (!safe.days.includes(weekday(date))) return null;
  const [from, until] = [momentOf(date, safe.from), momentOf(date, safe.to)];
  return from < until ? { from, until } : null;
};

/** Whether somebody is at the phone for all of the time that a person says is safe. */
export function callTimesProblem(staffed: CallTimes, safe: CallTimes): CallTimesProblem | null {
  if (!safe.days.length || safe.days.some((d) => !staffed.days.includes(d)))
    return 'day_not_staffed';
  if (safe.from < staffed.from || safe.to > staffed.to) return 'outside_hours';
  if (minutes(safe.to) - minutes(safe.from) < SHORTEST_WINDOW_MINUTES) return 'too_short';
  return null;
}

/**
 * When the mosque aims to have called: the end of the person's own safe time, on the first day that
 * suits them once the promised number of staffed days has passed. Today does not count, because it
 * may be nearly over.
 */
export function callBy(
  staffed: CallTimes,
  replyDays: number,
  safe: CallTimes,
  now: number,
): number {
  if (callTimesProblem(staffed, safe)) throw new Error('These times do not fit the staffed hours');
  let date = localDateAt(now);
  for (let left = replyDays; left > 0;) {
    date = addDays(date, 1);
    if (staffed.days.includes(weekday(date))) left -= 1;
  }
  let window = windowOn(safe, date);
  while (!window) {
    date = addDays(date, 1);
    window = windowOn(safe, date);
  }
  return window.until;
}

/** After a call that nobody answered: by the end of the safe time on the next day that suits them. */
export const nextTry = (safe: CallTimes, now: number): number => callBy(safe, 1, safe, now);

export type Safety = { now: true; until: number } | { now: false; from: number; until: number };

/** Whether a call is safe at this moment, and if not, when it next is. */
export function safeToCall(safe: CallTimes, now: number): Safety {
  const today = localDateAt(now);
  // Two weeks, because a clock change can swallow a short safe time on its only day.
  for (let n = 0; n <= 14; n += 1) {
    const window = windowOn(safe, addDays(today, n));
    if (!window || window.until <= now) continue;
    return window.from <= now ? { now: true, until: window.until } : { now: false, ...window };
  }
  throw new Error('No day is safe');
}
