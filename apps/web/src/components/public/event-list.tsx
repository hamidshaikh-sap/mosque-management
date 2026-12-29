'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import { directionOf } from '@/i18n/languages';
import { eventsQuery, placesText, useNow, type EventDate } from '@/lib/community';
import { longDate, ltr } from '@/lib/format';
import { ShowMore } from './member';

/** After this long without an answer the list says how old it is. */
const OLD_MS = 3 * 60_000;

/** Coming events under their dates, in the order in which they take place. */
export function EventList({
  slug,
  zone,
  first,
  drawnAt,
}: {
  slug: string;
  zone: string;
  first: { items: EventDate[]; nextCursor: string | null };
  drawnAt: number;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const now = useNow(drawnAt);
  const list = useInfiniteQuery(eventsQuery(slug, locale, first, drawnAt));
  const days = new Map<string, EventDate[]>();
  for (const date of list.data.pages.flatMap((p) => p.items))
    if (Date.parse(date.endsAt) > now) days.set(date.date, [...(days.get(date.date) ?? []), date]);
  return (
    <>
      {now - list.dataUpdatedAt > OLD_MS && (
        <p role="status" className="mb-4 font-semibold">
          {t('events.checked', {
            time: ltr(localClockAt(list.dataUpdatedAt, zone)),
            date: longDate(t, localDateAt(list.dataUpdatedAt, zone)),
          })}
        </p>
      )}
      {days.size === 0 && <p>{t('events.noneComing')}</p>}
      {[...days].map(([day, dates]) => (
        <section key={day} className="mb-6">
          <h3 className="border-b border-line pb-1 text-lg">{longDate(t, day)}</h3>
          <ul className="divide-y divide-line">
            {dates.map((date) => (
              <OneDate key={date.id} date={date} slug={slug} zone={zone} />
            ))}
          </ul>
        </section>
      ))}
      <ShowMore query={list}>{t('events.more')}</ShowMore>
    </>
  );
}

function OneDate({ date, slug, zone }: { date: EventDate; slug: string; zone: string }) {
  const t = useTranslations();
  const off = date.cancelled;
  return (
    <li className="grid grid-cols-[4.5rem_1fr] gap-x-4 py-3 sm:grid-cols-[4.5rem_1fr_auto]">
      <span className={`clock text-xl ${off ? 'line-through' : ''}`}>
        {localClockAt(Date.parse(date.startsAt), zone)}
      </span>
      <div>
        <a
          href={`/m/${slug}/events/${date.id}`}
          lang={date.language}
          dir={directionOf(date.language)}
          className="block text-lg font-semibold"
        >
          {date.title}
        </a>
        <p className="text-quiet">
          <bdi>{date.venue}</bdi> · {t(`event.audience.${date.audience}`)}
        </p>
      </div>
      <p
        className={`col-start-2 sm:col-start-3 sm:max-w-52 sm:text-end ${off ? 'font-semibold text-alert' : ''}`}
      >
        {placesText(t, date)}
      </p>
    </li>
  );
}
