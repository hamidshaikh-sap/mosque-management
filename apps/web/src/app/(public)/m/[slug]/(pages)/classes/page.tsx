import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { ClassCode } from '@/components/public/class-code';
import { PhoneLink } from '@/components/public/phone';
import { loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('classes'))('title')}, ${site.name}` };
}

/** How a parent is linked to a child. It names no class, no teacher and no child. */
export default async function ClassesPage({ params }: Props) {
  const { site } = await loadSite((await params).slug);
  if (!site.services.includes('education')) notFound();
  const t = await getTranslations('classes');
  return (
    <Sheet title={`${t('title')}: ${site.name}`}>
      <p className="mb-6 max-w-2xl text-lg">{t('intro')}</p>
      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <section>
          <h2 className="mb-2 text-2xl">{t('how')}</h2>
          <ol className="mb-5 grid max-w-2xl list-decimal gap-2 ps-6">
            <li>{t('step1')}</li>
            <li>{t('step2')}</li>
            <li>{t('step3')}</li>
          </ol>
          <ClassCode slug={site.slug} zone={site.zone} />
          <p className="mt-5">
            <a className="button" href={`/account?at=${site.slug}`}>
              {t('yours')}
            </a>
          </p>
        </section>
        <div className="grid content-start gap-8">
          <section className="border-s-4 border-gold bg-paper px-4 py-3">
            <h2 className="text-xl">{t('private')}</h2>
            <p>{t('privateText')}</p>
          </section>
          <section>
            <h2 className="text-xl">{t('call')}</h2>
            <PhoneLink number={site.phone} />
          </section>
        </div>
      </div>
    </Sheet>
  );
}
