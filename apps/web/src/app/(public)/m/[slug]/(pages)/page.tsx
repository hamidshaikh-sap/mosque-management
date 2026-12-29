import type { Metadata } from 'next';
import { getLocale } from 'next-intl/server';
import { OldGuard } from '@/components/public/old-guard';
import { Today } from '@/components/public/today';
import { loadLive, loadNotices, loadSite } from '@/lib/server-api';
import { settings } from '@/lib/settings';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: site.name, description: `${site.name}, ${site.locality}` };
}

export default async function TodayPage({ params }: Props) {
  const { slug } = await params;
  const { site, now, checks } = await loadLive(slug);
  const notices = await loadNotices(slug, await getLocale());
  return (
    <>
      <Today
        site={site}
        live={{ slug, zone: site.zone, initial: checks, drawnAt: now }}
        notices={notices}
        ask={settings().ASSISTANT === 'on'}
      />
      <OldGuard check={checks[0]} zone={site.zone} />
      <noscript>
        <meta httpEquiv="refresh" content="60" />
      </noscript>
    </>
  );
}
