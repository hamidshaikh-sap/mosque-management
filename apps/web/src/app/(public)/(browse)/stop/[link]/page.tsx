import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { StopMessages } from '@/components/public/stop-messages';

export async function generateMetadata(): Promise<Metadata> {
  // The address holds a key that belongs to one person, so it must not travel or be listed.
  return {
    title: (await getTranslations('stop'))('title'),
    robots: { index: false },
    referrer: 'no-referrer',
  };
}

export default async function StopPage({ params }: { params: Promise<{ link: string }> }) {
  return (
    <Sheet title={(await getTranslations('stop'))('title')}>
      <StopMessages link={(await params).link} />
    </Sheet>
  );
}
