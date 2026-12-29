import {
  addDays,
  describeTimeProblem,
  isLocalDate,
  localClockAt,
  localDateAt,
  resolveLocalTime,
  startOfLocalDay,
  UK_ZONE,
} from '@mosque/domain';

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
const short = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const noon = (date: string) => new Date(`${date}T12:00:00Z`);

/** Friday 9 July 2027 */
export const dateText = (date: string) => day.format(noon(date)).replace(',', '');
export const shortDate = (date: string) => short.format(noon(date)).replace(/,/g, '');
/** 14:05, Fri 9 Jul 2027. Always UK time, whatever the computer is set to. */
export function momentText(instant: string): string {
  const at = Date.parse(instant);
  return `${localClockAt(at, UK_ZONE)}, ${shortDate(localDateAt(at, UK_ZONE))}`;
}
/** Fri 9 Jul 2027, 14:05 to 16:00 */
export function spanText(from: string, until: string): string {
  const [start, end] = [Date.parse(from), Date.parse(until)];
  return `${shortDate(localDateAt(start, UK_ZONE))}, ${localClockAt(start, UK_ZONE)} to ${localClockAt(end, UK_ZONE)}`;
}
export const today = () => localDateAt(Date.now(), UK_ZONE);

const monthName = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
/** July 2027 */
export const monthText = (month: string) => monthName.format(noon(`${month}-01`));
/** The last twelve months that are over in the UK, newest first, such as `2027-06`. */
export function endedMonths(now = Date.now()): string[] {
  const [year = 0, month = 0] = localDateAt(now, UK_ZONE).split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) =>
    new Date(Date.UTC(year, month - 2 - i, 1)).toISOString().slice(0, 7),
  );
}

/** "Until 31 July" means until that day is over. */
export function endOfDate(date: string): string | undefined {
  if (!isLocalDate(date)) return undefined;
  return new Date(startOfLocalDay(addDays(date, 1), UK_ZONE)).toISOString();
}
/** The last whole day before an instant: the opposite of `endOfDate`. */
export const lastDateBefore = (instant: string) => localDateAt(Date.parse(instant) - 1, UK_ZONE);

/** `2027-07-09T14:30` from the browser's own picker, read as UK time. */
export function momentOf(typed: string): { instant: string } | { problem: string } | null {
  const [date = '', time = ''] = typed.split('T');
  if (!typed) return null;
  if (!isLocalDate(date)) return { problem: 'Choose a date and a time.' };
  const result = resolveLocalTime(date, { time: time.slice(0, 5) }, UK_ZONE);
  if (result.ok) return { instant: result.value.instant };
  return {
    problem:
      result.problem.code === 'offset_required'
        ? 'The clocks go back and this time happens twice. Choose a time before 01:00 or after 02:00.'
        : describeTimeProblem(date, result.problem),
  };
}
export function pickerValue(at: number): string {
  return `${localDateAt(at, UK_ZONE)}T${localClockAt(at, UK_ZONE)}`;
}
