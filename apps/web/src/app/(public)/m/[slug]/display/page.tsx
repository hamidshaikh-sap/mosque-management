import type { Metadata } from 'next';
import { getLocale } from 'next-intl/server';
import { HallScreen } from '@/components/public/hall-screen';
import { OldGuard } from '@/components/public/old-guard';
import { loadLive, loadNotices } from '@/lib/server-api';

export const metadata: Metadata = { robots: { index: false } };

export default async function DisplayPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { site, now, checks } = await loadLive(slug);
  const notices = await loadNotices(slug, await getLocale());
  return (
    <>
      <HallScreen
        site={site}
        live={{ slug, zone: site.zone, initial: checks, drawnAt: now }}
        notices={notices}
      />
      <OldGuard check={checks[0]} zone={site.zone} />
      <noscript>
        <meta httpEquiv="refresh" content="30" />
      </noscript>
    </>
  );
}
