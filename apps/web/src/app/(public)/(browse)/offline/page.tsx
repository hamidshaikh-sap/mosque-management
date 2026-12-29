import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { SavedChooser } from '@/components/public/saved-chooser';

/** Shown by the offline worker when a page is not kept on the device. */
export default async function Offline() {
  const t = await getTranslations('offline');
  return (
    <Sheet title={t('title')}>
      <p className="mb-6">{t('help')}</p>
      <SavedChooser section="" open={false} />
    </Sheet>
  );
}
