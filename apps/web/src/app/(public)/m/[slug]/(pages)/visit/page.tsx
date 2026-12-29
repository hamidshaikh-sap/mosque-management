import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { FacilityList } from '@/components/public/facilities';
import { ltr } from '@/lib/format';
import { loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('visit'))('title')}, ${site.name}` };
}
const PARTS = ['firstVisit', 'mainEntrance', 'womensEntrance', 'stepFreeRoute', 'parking'] as const;

export default async function VisitPage({ params }: Props) {
  const { site } = await loadSite((await params).slug);
  const t = await getTranslations('visit');
  const given = PARTS.flatMap((p) => (site.visit[p] ? [[p, site.visit[p]] as const] : []));
  return (
    <Sheet title={`${t('title')}: ${site.name}`}>
      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-6">
          <address className="not-italic">
            <bdi>{site.address}</bdi>
          </address>
          {given.map(([part, words]) => (
            <section key={part}>
              <h2 className="text-xl">{t(part)}</h2>
              {/* The mosque writes these in its own words, so the direction comes from the text. */}
              <p dir="auto" className="whitespace-pre-line">
                {words}
              </p>
            </section>
          ))}
          {!given.length && <p>{t('none', { phone: ltr(site.phone) })}</p>}
        </div>
        <section>
          <h2 className="mb-3 text-xl">{t('facilities')}</h2>
          <FacilityList facilities={site.facilities} />
          <p className="mt-3 text-sm text-quiet">{t('unknownHelp')}</p>
        </section>
      </div>
    </Sheet>
  );
}
