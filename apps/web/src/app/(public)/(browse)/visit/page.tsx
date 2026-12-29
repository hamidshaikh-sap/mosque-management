import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { SavedChooser } from '@/components/public/saved-chooser';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('visit') };
}
export default async function Visit() {
  return (
    <Sheet title={(await getTranslations('nav'))('visit')}>
      <SavedChooser section="/visit" />
    </Sheet>
  );
}
