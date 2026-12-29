import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AppointmentBoard } from '@/components/public/appointment-board';
import { Sheet } from '@/components/public/chrome';
import { PhoneLink } from '@/components/public/phone';
import { loadSite } from '@/lib/server-api';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site } = await loadSite((await params).slug);
  return { title: `${(await getTranslations('appointments'))('title')}, ${site.name}` };
}

export default async function AppointmentsPage({ params }: Props) {
  const { site } = await loadSite((await params).slug);
  if (!site.services.includes('operations')) notFound();
  const t = await getTranslations();
  const { urgentContact, officeHours } = site.visit;
  return (
    <Sheet title={`${t('appointments.title')}: ${site.name}`}>
      {/* First on the page, for every visitor, before any sign-in or form. */}
      <section className="mb-6 border-s-4 border-alert bg-alert-paper px-4 py-3">
        <h2 className="text-xl">{t('appointments.funeral')}</h2>
        <PhoneLink number={urgentContact ?? site.phone} />
        <p>{t('appointments.funeralHelp')}</p>
      </section>
      <p className="mb-6 max-w-2xl text-lg">{t('appointments.intro')}</p>
      <AppointmentBoard slug={site.slug} zone={site.zone} />
      <section className="mt-10 border-t border-line pt-5">
        <h2 className="text-xl">{t('appointments.call')}</h2>
        <PhoneLink number={site.phone} />
        {officeHours && (
          <p className="mt-1 whitespace-pre-line">
            <span className="font-semibold">{t('contact.hours')}:</span> <bdi>{officeHours}</bdi>
          </p>
        )}
      </section>
    </Sheet>
  );
}
