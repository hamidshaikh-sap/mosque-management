'use client';
import { useLocale, useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import { directionOf } from '@/i18n/languages';
import { longDate, ltr } from '@/lib/format';
import type { PublicNotice } from '@/lib/server-api';

export function NoticeList({
  notices,
  zone,
  withEnd = false,
  big = false,
  heading: Heading = 'h3',
}: {
  notices: PublicNotice[];
  zone: string;
  withEnd?: boolean;
  /** In the hall: larger, and a long notice stops after three lines. */
  big?: boolean;
  /** One level below the heading that stands above the list. */
  heading?: 'h2' | 'h3';
}) {
  const t = useTranslations();
  const locale = useLocale();
  const ordered = [...notices].sort((a, b) => Number(b.urgent) - Number(a.urgent));
  return (
    <ul className="space-y-3">
      {ordered.map((n) => {
        const until = Date.parse(n.validUntil);
        return (
          <li
            key={n.id}
            className={`border-s-4 ${big ? 'px-[0.8em] py-[0.4em]' : 'px-4 py-3'} ${n.urgent ? 'border-alert bg-alert-paper' : 'border-leaf bg-paper'}`}
          >
            {n.urgent && (
              <p className={`${big ? 'text-[0.85em]' : 'text-sm'} font-bold text-alert`}>
                {t('today.urgent')}
              </p>
            )}
            <div lang={n.language} dir={directionOf(n.language)}>
              <Heading className={big ? 'text-[1.35em] leading-tight' : 'text-lg'}>
                {n.title}
              </Heading>
              <p className={`whitespace-pre-line ${big ? 'line-clamp-3' : ''}`}>{n.body}</p>
            </div>
            {n.language !== locale && (
              <p className={`mt-1 text-quiet ${big ? 'text-[0.85em]' : 'text-sm'}`}>
                {t('today.englishOnly')}
              </p>
            )}
            {withEnd && (
              <p className="mt-1 text-sm text-quiet">
                {t('events.until', {
                  time: ltr(localClockAt(until, zone)),
                  date: longDate(t, localDateAt(until, zone)),
                })}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
