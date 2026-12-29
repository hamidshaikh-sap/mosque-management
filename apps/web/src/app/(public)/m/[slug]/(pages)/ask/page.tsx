import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Assistant } from '@/components/public/assistant';
import { Sheet } from '@/components/public/chrome';
import { loadSite } from '@/lib/server-api';
import { settings } from '@/lib/settings';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('assistant'))('title')}, ${site.name}` };
}

export default async function AskPage({ params }: Props) {
  if (settings().ASSISTANT !== 'on') notFound();
  const { site } = await loadSite((await params).slug);
  const t = await getTranslations('assistant');
  return (
    <Sheet title={`${t('title')}: ${site.name}`}>
      <p className="mb-6 max-w-2xl">{t('intro')}</p>
      <Assistant slug={site.slug} zone={site.zone} phone={site.phone} />
    </Sheet>
  );
}
