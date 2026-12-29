import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { SavedChooser } from '@/components/public/saved-chooser';

export async function generateMetadata() {
  return { title: (await getTranslations('nav'))('contact') };
}
export default async function Contact() {
  return (
    <Sheet title={(await getTranslations('nav'))('contact')}>
      <SavedChooser section="/contact" />
    </Sheet>
  );
}
