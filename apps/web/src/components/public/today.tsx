'use client';
import { useLocale, useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import { hoursInDay, longDate, ltr } from '@/lib/format';
import { useLive, useNotices, type LiveProps } from '@/lib/use-live';
import type { PublicNotice, PublicSite } from '@/lib/server-api';
import { DayLine } from './day-line';
import { Announcer, NextPanel } from './next-panel';
import { NoticeList } from './notices';
import { SaveButton } from './save-button';
import { StatusLine } from './status-line';
import { TimesTable } from './times-table';

/** One mosque on a phone: the next congregation, then the day, then notices. */
export function Today({
  site,
  live,
  notices,
}: {
  site: PublicSite;
  live: LiveProps;
  notices: PublicNotice[];
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { view, missed } = useLive(live);
  const shown = useNotices(site.slug, locale, notices, view.now, live.drawnAt);
  const doc = view.doc;
  const ends = doc?.sourceExpiresAt ? Date.parse(doc.sourceExpiresAt) : null;
  const approved = doc ? Date.parse(doc.publishedAt) : 0;
  return (
    <>
      <section className="on-pine bg-pine text-cream">
        <div className="mx-auto max-w-5xl px-4 pt-6 pb-7 sm:px-6">
          <h1 className="text-[1.75rem] leading-tight sm:text-4xl">{site.name}</h1>
          <p className="mt-1 text-cream/90">
            {site.locality} · {longDate(t, view.date)}
            {doc?.day.hijriLabel && (
              <>
                {' · '}
                <bdi>{doc.day.hijriLabel}</bdi>
              </>
            )}
            {doc?.day.occasion && ` · ${t(`occasion.${doc.day.occasion}`)}`}
          </p>
          <div data-times className="mt-6">
            <NextPanel view={view} />
            {doc && (
              <div className="mt-6">
                <DayLine day={doc.day} now={view.now} next={view.next?.next ?? null} />
              </div>
            )}
            <div className="mt-3">
              <StatusLine view={view} zone={site.zone} phone={site.phone} missed={missed} />
            </div>
          </div>
          <p className="old-note mt-6">{t('status.waiting')}</p>
          <Announcer view={view} />
        </div>
      </section>
      <div className="mx-auto grid max-w-5xl gap-10 px-4 py-8 sm:px-6 lg:grid-cols-[3fr_2fr]">
        {doc && (
          <section data-times aria-labelledby="times">
            <h2 id="times" className="text-2xl">
              {t('today.title')}
            </h2>
            {hoursInDay(doc.date, site.zone) !== 24 && (
              <p className="mt-2 border-s-4 border-gold bg-paper px-3 py-2">
                {t('time.clocksChange')}
              </p>
            )}
            <div className="mt-3">
              <TimesTable
                day={doc.day}
                siteName={site.name}
                next={view.next?.next ?? null}
                now={view.now}
              />
            </div>
            {doc.day.sunrise && (
              <p className="px-1 py-2.5 sm:px-3">
                {t('prayer.sunrise')}{' '}
                <span className="clock font-semibold">{doc.day.sunrise.local}</span>
              </p>
            )}
            <p className="mt-4 text-sm text-quiet">{t('app.promise')}</p>
            <p className="text-sm text-quiet">
              {t('today.revision', {
                revision: ltr(String(doc.revision)),
                time: ltr(localClockAt(approved, site.zone)),
                date: longDate(t, localDateAt(approved, site.zone)),
              })}
              {'. '}
              {ends !== null &&
                `${t('today.sourceUntil', {
                  time: ltr(localClockAt(ends, site.zone)),
                  date: longDate(t, localDateAt(ends, site.zone)),
                })}. `}
              {t('app.ukTime')}
            </p>
            <p className="mt-4 flex flex-wrap gap-3">
              <a className="button" href={`/m/${site.slug}/print?date=${doc.date}`}>
                {t('today.print')}
              </a>
              <a className="button" href={`/m/${site.slug}/display`}>
                {t('today.display')}
              </a>
            </p>
          </section>
        )}
        <div className="space-y-8">
          <section aria-labelledby="notices">
            <h2 id="notices" className="mb-3 text-2xl">
              {t('today.notices')}
            </h2>
            {shown.length ? (
              <NoticeList notices={shown} zone={site.zone} />
            ) : (
              <p className="text-quiet">{t('today.noNotices')}</p>
            )}
          </section>
          <SaveButton slug={site.slug} name={site.name} />
        </div>
      </div>
    </>
  );
}
