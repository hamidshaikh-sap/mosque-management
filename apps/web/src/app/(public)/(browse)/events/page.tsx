import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { SavedChooser } from '@/components/public/saved-chooser';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('events') };
}
export default async function Events() {
  return (
    <Sheet title={(await getTranslations('nav'))('events')}>
      <SavedChooser section="/events" />
    </Sheet>
  );
}
