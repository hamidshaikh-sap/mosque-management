import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { SavedChooser } from '@/components/public/saved-chooser';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('today') };
}
export default async function Today() {
  return (
    <Sheet title={(await getTranslations('nav'))('today')}>
      <SavedChooser section="" />
    </Sheet>
  );
}
