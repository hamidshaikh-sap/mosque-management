import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { isLocalDate, localClockAt, localDateAt } from '@mosque/domain';
import { OldGuard } from '@/components/public/old-guard';
import { PrintButton } from '@/components/public/print-button';
import { TimesTable } from '@/components/public/times-table';
import { hoursInDay, longDate, ltr } from '@/lib/format';
import { loadDay, loadSite } from '@/lib/server-api';
import { settings } from '@/lib/settings';

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ date?: string | string[] }>;
};
export const metadata: Metadata = { robots: { index: false } };

/** One dated sheet for the notice board. It names its revision and where to check for a newer one. */
export default async function PrintPage({ params, searchParams }: Props) {
  const { site, now } = await loadSite((await params).slug);
  const asked = (await searchParams).date;
  const date =
    typeof asked === 'string' && isLocalDate(asked) ? asked : localDateAt(now, site.zone);
  const check = await loadDay(site.slug, date);
  const t = await getTranslations();
  const when = (ms: number) => ({
    time: ltr(localClockAt(ms, site.zone)),
    date: longDate(t, localDateAt(ms, site.zone)),
  });
  const url = `${settings().PUBLIC_ORIGIN}/m/${site.slug}`;
  const doc = check.doc;
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 print:max-w-none print:p-0">
      <div className="no-print mb-6 flex flex-wrap gap-3">
        <a className="button" href={`/m/${site.slug}`}>
          {site.name}
        </a>
        {doc && <PrintButton drawnAt={now} />}
      </div>
      <p className="old-note text-xl font-semibold">{t('status.waiting')}</p>
      <article data-times>
        <h1 className="text-3xl">{site.name}</h1>
        <p>
          <bdi>{site.address}</bdi>
        </p>
        <h2 className="mt-4 text-2xl">
          {longDate(t, date)}
          {doc?.day.hijriLabel && (
            <>
              {' · '}
              <bdi>{doc.day.hijriLabel}</bdi>
            </>
          )}
        </h2>
        {doc ? (
          <>
            {doc.day.occasion && <p>{t(`occasion.${doc.day.occasion}`)}</p>}
            {hoursInDay(date, site.zone) !== 24 && <p>{t('time.clocksChange')}</p>}
            <div className="mt-3 sm:text-xl print:text-xl">
              <TimesTable day={doc.day} siteName={site.name} />
            </div>
            {doc.day.sunrise && (
              <p className="px-1 py-2 sm:px-3 sm:text-xl print:text-xl">
                {t('prayer.sunrise')}{' '}
                <span className="clock font-semibold">{doc.day.sunrise.local}</span>
              </p>
            )}
            <footer className="mt-6 space-y-1 border-t border-line pt-3">
              <p>
                {t('today.revision', {
                  revision: ltr(String(doc.revision)),
                  ...when(Date.parse(doc.publishedAt)),
                })}
              </p>
              {doc.sourceExpiresAt && (
                <p>{t('today.sourceUntil', when(Date.parse(doc.sourceExpiresAt)))}</p>
              )}
              <p>{t('print.printed', when(now))}</p>
              <p className="font-semibold wrap-anywhere">{t('print.replace', { url: ltr(url) })}</p>
              <p>
                {t('contact.office')}: <span className="clock">{site.phone}</span>
              </p>
              <p>
                {t('app.promise')} {t('app.ukTime')}
              </p>
            </footer>
          </>
        ) : (
          <p className="mt-4 text-xl">{t('print.empty')}</p>
        )}
      </article>
      <OldGuard check={check} zone={site.zone} />
    </main>
  );
}
