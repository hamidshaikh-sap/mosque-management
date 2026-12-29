'use client';
import { useTranslations } from 'next-intl';

export default function Failed() {
  const t = useTranslations('app');
  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <h1 className="mb-3 text-3xl">{t('failed')}</h1>
      <p className="mb-6">{t('failedHelp')}</p>
      <button type="button" className="button button-main" onClick={() => location.reload()}>
        {t('retry')}
      </button>
    </main>
  );
}
