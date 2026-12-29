import { getTranslations } from 'next-intl/server';
import { Chrome, Sheet } from '@/components/public/chrome';

export default async function NotFound() {
  const t = await getTranslations();
  return (
    <Chrome>
      <Sheet title={t('app.notFound')}>
        <a className="button button-main" href="/">
          {t('nav.find')}
        </a>
      </Sheet>
    </Chrome>
  );
}
