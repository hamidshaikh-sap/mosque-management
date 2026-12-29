import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Danger } from '@/components/public/danger';
import { LeavePage } from '@/components/public/leave-page';
import { PhoneLink } from '@/components/public/phone';
import { AskForCall, FollowRequest } from '@/components/public/private-help';
import { loadHelp, loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  // This title stays in the browser's history, so it says no more than it must.
  return { title: `${(await getTranslations('help'))('tab')}, ${site.name}` };
}

export default async function HelpPage({ params }: Props) {
  const { site } = await loadSite((await params).slug);
  if (!site.services.includes('care')) notFound();
  const service = await loadHelp(site.slug);
  const t = await getTranslations();
  const phone = service?.phone ?? site.phone;
  return (
    <div className="mx-auto max-w-5xl px-4 pb-8 sm:px-6">
      <LeavePage>{t('help.leave')}</LeavePage>
      <h1 className="mb-2 mt-6 text-3xl">
        {t('help.title')}: {site.name}
      </h1>
      <p className="mb-6 max-w-2xl text-quiet">{t('help.history')}</p>
      <div className="mb-8">
        <Danger />
      </div>
      <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[2fr_3fr]">
        <div className="grid gap-8">
          <section>
            <h2 className="text-xl">{t('help.call')}</h2>
            <PhoneLink number={phone} />
            {service && (
              <ul className="mt-1">
                {service.weekdays.map((day) => (
                  <li key={day}>
                    {t(`date.days.${day}` as 'date.days.1')}:{' '}
                    <bdi className="clock">
                      {service.opens}–{service.closes}
                    </bdi>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2">{t('help.callHelp')}</p>
          </section>
          <section>
            <h2 className="text-xl">{t('help.who')}</h2>
            <p>{t('help.whoHelp')}</p>
            <p className="mt-2">{t('help.kept')}</p>
          </section>
        </div>
        <div className="grid gap-8">
          <section aria-labelledby="ask">
            <h2 id="ask" className="mb-2 text-xl">
              {t('help.ask')}
            </h2>
            {service?.accepting ? (
              <AskForCall slug={site.slug} zone={site.zone} service={service} />
            ) : (
              <p>{t('help.closed')}</p>
            )}
          </section>
          <section aria-labelledby="follow" className="border-t border-line pt-6">
            <h2 id="follow" className="mb-2 text-xl">
              {t('help.follow')}
            </h2>
            <FollowRequest slug={site.slug} zone={site.zone} phone={phone} />
          </section>
        </div>
      </div>
    </div>
  );
}
