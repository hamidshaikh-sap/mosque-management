import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { FindGift } from '@/components/public/gift';
import { PhoneLink } from '@/components/public/phone';
import { loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('give'))('yours')}, ${site.name}` };
}

/** It stays when giving is switched off, because somebody may still be on the payment page. */
export default async function GiftPage({ params }: Props) {
  const { site } = await loadSite((await params).slug);
  const t = await getTranslations('give');
  return (
    <Sheet title={`${t('yours')}: ${site.name}`}>
      <FindGift slug={site.slug} mosque={site.name} zone={site.zone} />
      <section className="no-print mt-10 border-t border-line pt-5">
        <h2 className="text-xl">{t('wrongGift')}</h2>
        <p className="max-w-2xl">{t('wrongGiftHelp')}</p>
        <PhoneLink number={site.phone} />
      </section>
    </Sheet>
  );
}
