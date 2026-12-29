import type { Metadata } from 'next';
import { Fragment } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import { localClockAt, QUIET } from '@mosque/domain';
import { BookingPanel } from '@/components/public/booking-panel';
import { Sheet } from '@/components/public/chrome';
import { directionOf } from '@/i18n/languages';
import { longDate, ltr } from '@/lib/format';
import { loadEventDate, loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string; dateId: string }> };
async function load({ params }: Props) {
  const { slug, dateId } = await params;
  const { site, now } = await loadSite(slug);
  return { site, now, date: await loadEventDate(site.slug, dateId, await getLocale()) };
}
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { site, date } = await load(props);
  return { title: `${date.title}, ${site.name}` };
}

export default async function EventPage(props: Props) {
  const { site, now, date } = await load(props);
  const t = await getTranslations();
  const locale = await getLocale();
  const phone = ltr(site.phone);
  const clock = (instant: string) => ltr(localClockAt(Date.parse(instant), site.zone));
  const written = { lang: date.language, dir: directionOf(date.language) };
  const facts = [
    [
      'when',
      <Fragment key="w">
        {longDate(t, date.date)}
        <br />
        {t('event.between', { from: clock(date.startsAt), until: clock(date.endsAt) })}
      </Fragment>,
    ],
    ['where', <bdi key="v">{date.venue}</bdi>],
    ['who', t(`event.audience.${date.audience}`)],
    ['access', <bdi key="a">{date.access}</bdi>],
  ] as const;
  return (
    <Sheet title={<span {...written}>{date.title}</span>}>
      <p className="-mt-3 mb-6 text-quiet">
        {t(`event.kind.${date.kind}`)} · <bdi>{site.name}</bdi>
      </p>
      {date.cancelled && (
        <p className="mb-6 border-s-4 border-alert bg-alert-paper px-4 py-3 font-semibold">
          {t('event.cancelledHelp', { phone })}
        </p>
      )}
      {Date.parse(date.endsAt) <= now && <p className="mb-6 font-semibold">{t('event.ended')}</p>}
      <div className="grid items-start gap-10 lg:grid-cols-[3fr_2fr]">
        <div>
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[10rem_1fr]">
            {facts.map(([name, value]) => (
              <div key={name} className="contents">
                <dt className="font-semibold">{t(`event.${name}`)}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p {...written} className="mt-6 whitespace-pre-line border-t border-line pt-6">
            {date.about}
          </p>
          {date.language !== locale && (
            <p className="mt-1 text-sm text-quiet">{t('today.englishOnly')}</p>
          )}
          <p className="mt-6">
            <a href={`/m/${site.slug}/events`}>{t('events.all')}</a>
          </p>
        </div>
        <div className="grid gap-6">
          {date.booking ? (
            <>
              <BookingPanel
                slug={site.slug}
                phone={site.phone}
                zone={site.zone}
                first={date}
                drawnAt={now}
              />
              <section>
                <h2 className="text-lg">{t('booking.rules')}</h2>
                <ul className="mt-2 list-disc space-y-1 ps-5">
                  <li>{t('booking.ruleCancel')}</li>
                  <li>{t('booking.ruleQueue')}</li>
                  <li>
                    {t('booking.ruleHold', {
                      hours: Math.floor(date.booking.offerMinutes / 60),
                      minutes: date.booking.offerMinutes % 60,
                      from: ltr(QUIET.from),
                      until: ltr(QUIET.to),
                    })}
                  </li>
                  <li>{t('booking.ruleOffice')}</li>
                </ul>
              </section>
            </>
          ) : (
            <p className="text-lg">{t('events.noBooking')}</p>
          )}
        </div>
      </div>
    </Sheet>
  );
}
