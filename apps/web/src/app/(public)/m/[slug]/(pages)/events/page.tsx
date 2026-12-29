import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { EventList } from '@/components/public/event-list';
import { LiveNotices } from '@/components/public/live-notices';
import { Fresh } from '@/components/public/member';
import { loadEvents, loadNotices, loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('events'))('title')}, ${site.name}` };
}

export default async function EventsPage({ params }: Props) {
  const { site, now } = await loadSite((await params).slug);
  const t = await getTranslations();
  const locale = await getLocale();
  const [items, events] = await Promise.all([
    loadNotices(site.slug, locale),
    loadEvents(site, locale),
  ]);
  const notices = (
    <LiveNotices
      slug={site.slug}
      zone={site.zone}
      phone={site.phone}
      initial={items}
      drawnAt={now}
    />
  );
  return (
    <Sheet title={`${t('events.title')}: ${site.name}`}>
      {events ? (
        <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
          <section>
            <h2 className="mb-3 text-2xl">{t('events.coming')}</h2>
            <Fresh>
              <EventList slug={site.slug} zone={site.zone} first={events} drawnAt={now} />
            </Fresh>
            <ul className="mt-6 flex flex-wrap gap-3">
              <li>
                <a className="button" href={`/account?at=${site.slug}`}>
                  {t('events.account')}
                </a>
              </li>
              <li>
                <a className="button" href={`/m/${site.slug}/volunteer`}>
                  {t('events.help')}
                </a>
              </li>
            </ul>
          </section>
          <section>
            <h2 className="mb-3 text-2xl">{t('today.notices')}</h2>
            {notices}
          </section>
        </div>
      ) : (
        notices
      )}
    </Sheet>
  );
}
