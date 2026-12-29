import { localClockAt, localDateAt } from '@mosque/domain';
import type { Email } from './mail.js';

/**
 * Words for email. A phone shows the subject and the first line on its lock screen, so
 * neither names a mosque, a person or a prayer.
 */
export type Message = Omit<Email, 'to' | 'stopLink'>;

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

export type PersonalKind =
  | 'offer'
  | 'cancelled'
  | 'reminder'
  | 'shift_confirmed'
  | 'shift_declined'
  | 'shift_released'
  | 'shift_reminder'
  | 'cover'
  | 'appointment_released'
  | 'appointment_reminder'
  | 'correction';

/**
 * Subject, first line, and what to do. A family may share the phone, so the kind of event or shift
 * is left to the signed-in page.
 */
const PERSONAL: Record<PersonalKind, [subject: string, first: string, next: string]> = {
  offer: [
    'A place is free for you',
    'You are next on a waiting list, and a place is held for you.',
    'If you do not take it by then, it goes to the next person.',
  ],
  cancelled: [
    'Something you booked is cancelled',
    'The mosque cancelled a date that you had booked or were waiting for.',
    'You do not need to do anything.',
  ],
  reminder: [
    'A reminder about your booking',
    'You have a booking within the next day.',
    'If you cannot come, please cancel so that someone else can have your place.',
  ],
  shift_confirmed: [
    'Your offer to help is confirmed',
    'The coordinator is expecting you.',
    'If you cannot come any more, step back on this page. You do not have to say why.',
  ],
  shift_declined: [
    'Your offer to help was not needed this time',
    'Thank you for offering. This shift has enough people.',
    'Other shifts are listed on this page.',
  ],
  shift_released: [
    'You are free from a shift',
    'The coordinator changed or cancelled a shift, so you do not need to come.',
    'Other shifts are listed on this page.',
  ],
  shift_reminder: [
    'A reminder about your shift',
    'You have a shift within the next day.',
    'If you cannot come, step back on this page now, so that someone else can be found.',
  ],
  cover: [
    'Can you help?',
    'A shift needs someone.',
    'If you can come, offer on this page. If not, there is nothing to do.',
  ],
  appointment_released: [
    'A time you booked was withdrawn',
    'The mosque can no longer keep an appointment time that you had.',
    'Choose another time on this page, or call the office.',
  ],
  appointment_reminder: [
    'A reminder about your appointment',
    'You have an appointment within the next day.',
    'If you cannot come, cancel it on this page so that someone else can have the time.',
  ],
  correction: [
    'Some times were changed',
    'A mosque that you follow corrected its approved times for today or tomorrow.',
    'Please look at the current times before you set out.',
  ],
};

/** "Friday 9 July 2027, 19:00" at the mosque's own clock. */
const localMoment = (at: Date, zone?: string) =>
  `${longDate(localDateAt(at.getTime(), zone))}, ${localClockAt(at.getTime(), zone).slice(0, 5)}`;

export function personal(
  about: { kind: PersonalKind; at: Date; until: Date; stopToken: string },
  place: { name: string; slug: string; zone: string },
  origin: string,
): Message {
  const [subject, first, next] = PERSONAL[about.kind];
  return {
    subject,
    text: signed(
      [
        first,
        '',
        `Mosque: ${place.name}`,
        ...(about.kind === 'correction' ? [] : [`When: ${localMoment(about.at, place.zone)}`]),
        ...(about.kind === 'offer' ? [`Held until: ${localMoment(about.until, place.zone)}`] : []),
        '',
        next,
        '',
        about.kind === 'correction'
          ? `Current times: ${origin}/m/${place.slug}`
          : `Your page: ${origin}/account`,
      ],
      `You asked for these messages. Stop them at once here: ${origin}/stop/${about.stopToken}`,
    ),
  };
}

export function gapInShift(o: {
  site: string;
  at: Date;
  zone?: string | undefined;
  link: string;
}): Message {
  return {
    subject: 'A shift needs someone',
    text: signed(
      [
        'A helper stepped back, so there is a gap.',
        '',
        `Mosque: ${o.site}`,
        `When: ${localMoment(o.at, o.zone)}`,
        '',
        `Confirm someone else, or tell people about the gap, here: ${o.link}`,
      ],
      'You get this because you coordinate volunteers at this mosque.',
    ),
  };
}

/** Nothing here says what it is about, because a family can share a phone or a mailbox. */
const CARE = {
  asked: [
    'Something needs a volunteer',
    'A new task waits for you to give it to somebody.',
    'Give it to a volunteer here',
    'you arrange private help',
  ],
  assigned: [
    'Something was given to you',
    'A new task waits for you.',
    'Read it here before you do anything',
    'you volunteer',
  ],
  review: [
    'Something needs a second look',
    'Somebody asked for a second look at an answer.',
    'Take it here, unless you dealt with it before',
    'you review answers',
  ],
  overdue: [
    'Something is late',
    'A task has passed the time that was promised.',
    'See which one, and give it to somebody who can do it today',
    'you arrange private help',
  ],
  nobody: [
    'Nobody has this task any more',
    'Something waits, and the person who arranged it has no access now.',
    'Give the role of care lead to somebody here',
    'you decide who has access',
  ],
  no_reviewer: [
    'A second look needs somebody new',
    'Everybody who could take a second look dealt with this before.',
    'Ask somebody else to become a care reviewer here',
    'you arrange private help or decide who has access',
  ],
  review_overdue: [
    'A second look is late',
    'Somebody has waited longer than a week for a second look.',
    'Take it or finish it here',
    'you review answers',
  ],
} as const;
export function careWaiting(kind: keyof typeof CARE, site: string, link: string): Message {
  const [subject, first, next, role] = CARE[kind];
  return {
    subject,
    text: signed(
      [
        first,
        '',
        `Mosque: ${site}`,
        '',
        'This email leaves out the details on purpose. Please do not reply with any.',
        '',
        `${next}: ${link}`,
      ],
      `You get this because ${role} at this mosque.`,
    ),
  };
}

const MONEY = {
  check: [
    'Something needs your approval',
    'A colleague prepared something for you to check.',
    'Check it here',
    'you check what a colleague prepared',
  ],
  explain: [
    'Something needs an explanation',
    'The system could not finish something by itself.',
    'See what it is here',
    'you keep the records',
  ],
} as const;
/** A lock screen must not say that somebody looks after money. */
export function moneyWaiting(kind: keyof typeof MONEY, site: string, link: string): Message {
  const [subject, first, next, role] = MONEY[kind];
  return {
    subject,
    text: signed(
      [
        first,
        '',
        `Mosque: ${site}`,
        '',
        `${next}: ${link}`,
        '',
        'We never ask for a password, a card or a payment by email.',
      ],
      `You get this because ${role} at this mosque.`,
    ),
  };
}
