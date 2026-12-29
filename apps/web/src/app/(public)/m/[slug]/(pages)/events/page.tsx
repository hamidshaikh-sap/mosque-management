import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { LiveNotices } from '@/components/public/live-notices';
import { loadNotices, loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('events'))('title')}, ${site.name}` };
}

export default async function EventsPage({ params }: Props) {
  const { site, now } = await loadSite((await params).slug);
  const items = await loadNotices(site.slug, await getLocale());
  return (
    <Sheet title={`${(await getTranslations('events'))('title')}: ${site.name}`}>
      <LiveNotices
        slug={site.slug}
        zone={site.zone}
        phone={site.phone}
        initial={items}
        drawnAt={now}
      />
    </Sheet>
  );
}
