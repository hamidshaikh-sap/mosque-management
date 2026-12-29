import type { Email } from './mail.js';

/**
 * Words for staff email. A phone shows the subject and the first line on its lock screen, so
 * neither names a mosque, a person or a prayer.
 */
export type Message = Omit<Email, 'to'>;

/** "Friday 9 July 2027" */
export const longDate = (date: string) =>
  new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(`${date}T12:00:00Z`))
    .replace(',', '');

const signed = (lines: string[], why: string): string => [...lines, '', why, ''].join('\n');

interface Waiting {
  site: string;
  link: string;
  days: { date: string; action: 'publish' | 'withdraw' }[];
}

export function waitingForYou({ site, link, days }: Waiting): Message {
  const [first] = days;
  if (!first) throw new Error('There is nothing to say about no days.');
  const last = days.at(-1) ?? first;
  const which =
    days.length === 1
      ? longDate(first.date)
      : `${days.length} days, ${longDate(first.date)} to ${longDate(last.date)}`;
  const takingDown = first.action === 'withdraw';
  return {
    subject: takingDown ? 'A request needs your answer soon' : 'Something needs your approval',
    text: signed(
      [
        takingDown
          ? 'A colleague asked to take something down.'
          : 'A colleague prepared something for you to check.',
        '',
        `Mosque: ${site}`,
        `Times for: ${which}`,
        '',
        takingDown
          ? 'Visitors still see these times until a second person agrees.'
          : 'Visitors do not see the new times until you compare them with the source and approve them.',
        '',
        `Check them here: ${link}`,
      ],
      'You get this because you approve times at this mosque. Your site administrator can change that.',
    ),
  };
}

export function sentBack({
  site,
  link,
  date,
}: {
  site: string;
  link: string;
  date: string;
}): Message {
  return {
    subject: 'Something you prepared was sent back',
    text: signed(
      [
        'A colleague checked it and asks for a correction.',
        '',
        `Mosque: ${site}`,
        `Times for: ${longDate(date)}`,
        '',
        `Read why and correct it here: ${link}`,
      ],
      'You get this because you prepared these times.',
    ),
  };
}

export function runningOut(o: {
  site: string;
  link: string;
  lastDay: string | null;
  missing: string;
}): Message {
  return {
    subject: 'Something runs out soon',
    text: signed(
      [
        'There is a gap ahead that only your team can fill.',
        '',
        `Mosque: ${o.site}`,
        o.lastDay
          ? `The last day with approved times is ${longDate(o.lastDay)}.`
          : `No times are approved for ${longDate(o.missing)}.`,
        `From ${longDate(o.missing)}, phones and hall screens show no times.`,
        '',
        `Prepare the next days here: ${o.link}`,
      ],
      'You get this because you look after times or access at this mosque.',
    ),
  };
}
