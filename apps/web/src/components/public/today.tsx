'use client';
import { useLocale, useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import { hoursInDay, longDate, ltr } from '@/lib/format';
import { tileSpans } from '@/lib/tile-spans';
import { useLive, useNotices, type LiveProps } from '@/lib/use-live';
import type { PublicNotice, PublicSite } from '@/lib/server-api';
import { HallClock } from './hall-clock';
import { MosqueLogo } from './mosque-logo';
import { Countdown, HallTable } from './hall-screen';
import { Announcer } from './next-panel';
import { NoticeList } from './notices';
import { SaveButton } from './save-button';
import { StatusLine } from './status-line';

/**
 * One mosque, as it looks on the screen in its hall: the next congregation and the day's times,
 * on a dark panel. Below it, one tile for each thing a visitor can open next.
 */
export function Today({
  site,
  live,
  notices,
  ask,
}: {
  site: PublicSite;
  live: LiveProps;
  notices: PublicNotice[];
  ask: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { view, missed } = useLive(live);
  const shown = useNotices(site.slug, locale, notices, view.now, live.drawnAt);
  const doc = view.doc;
  const ends = doc?.sourceExpiresAt ? Date.parse(doc.sourceExpiresAt) : null;
  const approved = doc ? Date.parse(doc.publishedAt) : 0;
  const trusted = view.reason !== 'clock_untrusted';
  const base = `/m/${site.slug}`;
  const on = (service: PublicSite['services'][number]) => site.services.includes(service);
  // Services appear only where the mosque has switched them on; their pages are not found otherwise.
  const tiles: { href: string; title: string; text: string }[] = [
    { href: `${base}/visit`, title: t('nav.visit'), text: t('tile.visit') },
    { href: `${base}/events`, title: t('nav.events'), text: t('tile.events') },
    ...(on('finance')
      ? [{ href: `${base}/give`, title: t('tile.give'), text: t('tile.giveText') }]
      : []),
    ...(on('operations')
      ? [
          {
            href: `${base}/appointments`,
            title: t('tile.appointments'),
            text: t('tile.appointmentsText'),
          },
        ]
      : []),
    ...(on('education')
      ? [{ href: `${base}/classes`, title: t('tile.classes'), text: t('tile.classesText') }]
      : []),
    ...(on('community')
      ? [{ href: `${base}/volunteer`, title: t('tile.volunteer'), text: t('tile.volunteerText') }]
      : []),
    ...(on('care')
      ? [{ href: `${base}/help`, title: t('tile.help'), text: t('tile.helpText') }]
      : []),
    { href: `${base}/contact`, title: t('nav.contact'), text: t('tile.contact') },
    ...(ask ? [{ href: `${base}/ask`, title: t('nav.ask'), text: t('tile.ask') }] : []),
    { href: `${base}/display`, title: t('today.display'), text: t('tile.display') },
    ...(doc
      ? [
          {
            href: `${base}/print?date=${doc.date}`,
            title: t('today.print'),
            text: t('tile.print'),
          },
        ]
      : []),
  ];
  const spans = tileSpans(tiles.length);
  return (
    <>
      <section className="on-pine bg-night text-mist">
        <div className="mx-auto grid max-w-6xl gap-x-12 gap-y-6 px-4 pt-7 pb-8 sm:px-6 lg:grid-cols-[2fr_3fr] lg:pt-10 lg:pb-12">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-4">
              <MosqueLogo src={site.logo} className="size-16 sm:size-20" />
              <h1 className="min-w-0 text-3xl leading-tight [overflow-wrap:break-word] text-mist sm:text-5xl">
                {site.name}
              </h1>
            </div>
            <p>
              <bdi>{site.locality}</bdi>
            </p>
            <p className="text-dim">{longDate(t, view.date)}</p>
            {doc?.day.hijriLabel && (
              <p className="text-dim">
                <bdi>{doc.day.hijriLabel}</bdi>
              </p>
            )}
            {doc?.day.occasion && (
              <p className="font-semibold text-gold">{t(`occasion.${doc.day.occasion}`)}</p>
            )}
            {trusted && (
              <div className="mt-6 hidden size-44 lg:block" aria-hidden="true">
                <HallClock start={view.now} zone={site.zone} />
              </div>
            )}
            {trusted && (
              <p className="mt-4 flex items-baseline gap-3">
                <span className="text-dim">{t('display.now')}</span>
                <span className="clock clock-head text-4xl font-semibold text-mist">
                  {localClockAt(view.now, site.zone)}
                </span>
              </p>
            )}
            <div className="mt-auto pt-4 text-sm text-dim">
              <StatusLine view={view} zone={site.zone} phone={site.phone} missed={missed} />
            </div>
          </div>

          <div data-times className="min-w-0">
            {doc && (
              <>
                <Countdown view={view} big="text-[3.25rem] sm:text-[4.75rem]" />
                {hoursInDay(doc.date, site.zone) !== 24 && (
                  <p className="mt-3 rounded-lg border border-gold px-3 py-2 text-mist">
                    {t('time.clocksChange')}
                  </p>
                )}
                {/* The table may be wider than a small phone; it scrolls in its own box. */}
                <div className="mt-2 overflow-x-auto text-[0.75rem] sm:text-[0.85rem]">
                  <HallTable
                    day={doc.day}
                    tomorrow={view.tomorrow}
                    view={view}
                    narrow="max-sm:hidden"
                  />
                </div>
              </>
            )}
          </div>
          <p className="old-note text-xl">{t('status.waiting')}</p>
          <Announcer view={view} />
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <section aria-labelledby="notices" className="tile col-span-2 lg:row-span-2">
            <h2 id="notices" className="mb-2 text-2xl">
              {t('today.notices')}
            </h2>
            {shown.length ? (
              <NoticeList notices={shown} zone={site.zone} />
            ) : (
              <p className="text-quiet">{t('today.noNotices')}</p>
            )}
          </section>
          <div className="tile col-span-2">
            <SaveButton slug={site.slug} name={site.name} />
          </div>
          {tiles.map((tile, i) => (
            <Tile key={tile.href} {...tile} span={spans[i] ?? ''} />
          ))}
        </div>

        {doc && (
          <div className="mt-8 max-w-3xl text-sm text-quiet">
            <p>{t('app.promise')}</p>
            <p>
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
          </div>
        )}
      </div>
    </>
  );
}

function Tile({
  href,
  title,
  text,
  span,
}: {
  href: string;
  title: string;
  text: string;
  span: string;
}) {
  return (
    <div className={span ? `tile ${span}` : 'tile'}>
      <h2 className="text-xl">
        <a href={href} className="tile-link">
          {title}
        </a>
      </h2>
      <p className="text-quiet">{text}</p>
    </div>
  );
}
