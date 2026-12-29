import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { Give } from '@/components/public/give';
import { PhoneLink } from '@/components/public/phone';
import { ltr } from '@/lib/format';
import { loadGiving, loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('give'))('title')}, ${site.name}` };
}

export default async function GivePage({ params }: Props) {
  const { site } = await loadSite((await params).slug);
  if (!site.services.includes('finance')) notFound();
  const { test, charity, campaigns } = await loadGiving(site.slug);
  const t = await getTranslations('give');
  return (
    <Sheet title={`${t('title')}: ${site.name}`}>
      {test && (
        <p className="mb-5 border-s-4 border-alert bg-alert-paper px-4 py-3 font-semibold">
          {t('test')}
        </p>
      )}
      {charity && campaigns.length > 0 ? (
        <>
          <p className="mb-2 max-w-2xl text-lg">
            {t('receives')}{' '}
            <strong>
              <bdi>{charity.name}</bdi>
            </strong>
            . {t(`register.${charity.register}`, { number: ltr(charity.registerNumber) })}
          </p>
          <p className="mb-6 max-w-2xl text-quiet">{t('intro')}</p>
          <Give
            slug={site.slug}
            mosque={site.name}
            zone={site.zone}
            charity={charity}
            campaigns={campaigns}
          />
        </>
      ) : (
        <>
          <p className="max-w-2xl text-lg">{t('closed')}</p>
          <PhoneLink number={site.phone} />
        </>
      )}
      <section className="mt-10 border-t border-line pt-5">
        <h2 className="text-xl">{t('before')}</h2>
        <p className="mb-3">{t('beforeHelp')}</p>
        <a className="button" href={`/m/${site.slug}/give/thanks`}>
          {t('look')}
        </a>
      </section>
    </Sheet>
  );
}
