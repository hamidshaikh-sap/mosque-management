import type { useTranslations } from 'next-intl';
import { daysBetween, endOfLocalDay, startOfLocalDay } from '@mosque/domain';

export type T = ReturnType<typeof useTranslations<never>>;

/** Keeps a time or a phone number left to right inside an Arabic or Urdu sentence. */
export const ltr = (text: string) => `\u2066${text}\u2069`;

/** The full date in the page's language. The parts come from the messages, so reviewers see them. */
export function longDate(t: T, date: string): string {
  const [year = '', month = '', day = ''] = date.split('-');
  const weekday = (((daysBetween('2024-01-01', date) % 7) + 7) % 7) + 1; // 1 January 2024 was a Monday.
  return t('date.long', {
    weekday: t(`date.days.${weekday}` as 'date.days.1'),
    day: ltr(String(Number(day))),
    month: t(`date.months.${Number(month)}` as 'date.months.1'),
    year: ltr(year),
  });
}

/** Where an instant falls in its local day, from 0 to 1. Right on 23 and 25 hour days too. */
export function dayFraction(instant: number, date: string, zone: string): number {
  const start = startOfLocalDay(date, zone);
  return Math.min(1, Math.max(0, (instant - start) / (endOfLocalDay(date, zone) - start)));
}

export const hoursInDay = (date: string, zone: string) =>
  (endOfLocalDay(date, zone) - startOfLocalDay(date, zone)) / 3_600_000;

interface Named {
  kind: 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha' | 'jumuah' | 'eid' | 'taraweeh';
  seq: number;
}
/** Jumu'ah and Eid sessions carry their number. The others happen once a day. */
export const slotName = (t: T, { kind, seq }: Named) =>
  kind === 'jumuah' || kind === 'eid'
    ? t('prayer.session', { name: t(`prayer.${kind}`), number: ltr(String(seq)) })
    : t(`prayer.${kind}`);

/** Null once the start has passed. */
export function untilText(t: T, instant: string, now: number): string | null {
  const minutes = Math.ceil((Date.parse(instant) - now) / 60_000);
  if (minutes < 0) return null;
  if (minutes < 60) return t('next.minutes', { minutes });
  return t('next.hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}
