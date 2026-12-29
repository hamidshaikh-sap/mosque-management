import { eventDates, isLocalDate } from '@mosque/domain';
import type { Language } from '@/i18n/names';
import { timeInput } from './day-form';
import type { Shape } from './staff-api';

type Event = Shape<'EventInput'>;
export interface EventForm {
  kind: Event['kind'];
  audience: Event['audience'];
  words: Record<Language, { title: string; about: string }>;
  venue: string;
  access: string;
  startDate: string;
  time: string;
  minutes: string;
  weekly: boolean;
  weeklyUntil: string;
  except: string[];
  books: boolean;
  booking: { capacity: string; maxSeats: string; offerMinutes: string };
}

const blank = { title: '', about: '' };
export const emptyEvent: EventForm = {
  kind: 'class',
  audience: 'everyone',
  words: { en: blank, ar: blank, ur: blank, bn: blank },
  venue: '',
  access: '',
  startDate: '',
  time: '',
  minutes: '60',
  weekly: false,
  weeklyUntil: '',
  except: [],
  books: false,
  booking: { capacity: '', maxSeats: '4', offerMinutes: '120' },
};

export const eventForm = (e: Event): EventForm => ({
  ...emptyEvent,
  ...e,
  words: { ...emptyEvent.words, ...e.words },
  time: `${e.time.time}${e.time.offset ?? ''}`,
  minutes: String(e.minutes),
  weekly: e.weeklyUntil !== null,
  weeklyUntil: e.weeklyUntil ?? '',
  books: e.booking !== null,
  booking: e.booking
    ? {
        capacity: String(e.booking.capacity),
        maxSeats: String(e.booking.maxSeats),
        offerMinutes: String(e.booking.offerMinutes),
      }
    : emptyEvent.booking,
});

/** An empty box is a missing number, not zero. */
const whole = (typed: string) => (typed.trim() ? Number(typed) : undefined);

/** What is sent. Blank boxes are named by the shared rule, not here. */
export function eventInput(f: EventForm): unknown {
  const { weekly, books, words, ...rest } = f;
  return {
    ...rest,
    words: Object.fromEntries(
      Object.entries(words).filter(([l, w]) => l === 'en' || w.title.trim() || w.about.trim()),
    ),
    time: timeInput(f.time),
    minutes: whole(f.minutes),
    weeklyUntil: weekly ? f.weeklyUntil : null,
    except: weekly ? f.except.filter((d) => plannedDates(f).includes(d)) : [],
    booking: books
      ? {
          capacity: whole(f.booking.capacity),
          maxSeats: whole(f.booking.maxSeats),
          offerMinutes: whole(f.booking.offerMinutes),
        }
      : null,
  };
}

/** Every date of a weekly event, those left out included. Empty until the boxes make sense. */
export function plannedDates(f: EventForm): string[] {
  if (!f.weekly || !isLocalDate(f.startDate) || !isLocalDate(f.weeklyUntil)) return [];
  const found = eventDates({
    startDate: f.startDate,
    // The dates do not depend on the time, so a time that is missing must not hide them.
    time: { time: '12:00' },
    minutes: 1,
    weeklyUntil: f.weeklyUntil,
  });
  return found.ok ? found.dates.map((d) => d.date) : [];
}
