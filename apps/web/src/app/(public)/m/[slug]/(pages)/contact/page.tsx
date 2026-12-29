import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { PhoneLink } from '@/components/public/phone';
import { loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('contact'))('title')}, ${site.name}` };
}

export default async function ContactPage({ params }: Props) {
  const { site } = await loadSite((await params).slug);
  const t = await getTranslations('contact');
  const map = `https://www.openstreetmap.org/search?${new URLSearchParams({ query: site.address }).toString()}`;
  return (
    <Sheet title={`${t('title')}: ${site.name}`}>
      <div className="space-y-7">
        {site.visit.urgentContact && (
          <section className="border-s-4 border-alert bg-alert-paper px-4 py-3">
            <h2 className="text-xl">{t('urgent')}</h2>
            <PhoneLink number={site.visit.urgentContact} />
          </section>
        )}
        <section>
          <h2 className="text-xl">{t('office')}</h2>
          <PhoneLink number={site.phone} />
          {site.visit.officeHours && (
            <p className="mt-1 whitespace-pre-line">
              <span className="font-semibold">{t('hours')}:</span>{' '}
              <bdi>{site.visit.officeHours}</bdi>
            </p>
          )}
          <p className="mt-3 flex flex-wrap gap-3 empty:hidden">
            {site.services.includes('operations') && (
              <a className="button" href={`/m/${site.slug}/appointments`}>
                {t('appointments')}
              </a>
            )}
            {site.services.includes('education') && (
              <a className="button" href={`/m/${site.slug}/classes`}>
                {t('classes')}
              </a>
            )}
            {site.services.includes('care') && (
              <a className="button" href={`/m/${site.slug}/help`}>
                {t('help')}
              </a>
            )}
            {site.services.includes('finance') && (
              <a className="button" href={`/m/${site.slug}/give`}>
                {t('give')}
              </a>
            )}
          </p>
        </section>
        <section>
          <h2 className="text-xl">{t('address')}</h2>
          <address className="not-italic">
            <bdi>{site.address}</bdi>
          </address>
          <a href={map} rel="noreferrer noopener" className="inline-block py-2">
            {t('map')}
          </a>
        </section>
        <p className="text-quiet">{t('operator', { name: site.operatorName })}</p>
      </div>
    </Sheet>
  );
}
