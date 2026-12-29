import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { ShiftBoard } from '@/components/public/shift-board';
import { loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('shifts'))('title')}, ${site.name}` };
}

export default async function VolunteerPage({ params }: Props) {
  const { site } = await loadSite((await params).slug);
  if (!site.services.includes('community')) notFound();
  const t = await getTranslations('shifts');
  return (
    <Sheet title={`${t('title')}: ${site.name}`}>
      <p className="mb-6 max-w-2xl">{t('intro')}</p>
      <ShiftBoard slug={site.slug} zone={site.zone} />
    </Sheet>
  );
}
