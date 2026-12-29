'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { forget, save, useSaved } from '@/lib/saved';

export function SaveButton({ slug, name }: { slug: string; name: string }) {
  const t = useTranslations('saved');
  const saved = useSaved();
  const [state, setState] = useState<'idle' | 'working' | 'offline' | 'listOnly'>('idle');
  const isSaved = saved?.some((s) => s.slug === slug) ?? false;
  const press = async () => {
    setState('working');
    if (isSaved) {
      await forget(slug);
      setState('idle');
    } else setState((await save({ slug, name })) ? 'offline' : 'listOnly');
  };
  return (
    <section aria-label={t('title')}>
      <button
        type="button"
        className="button"
        disabled={saved === null || state === 'working'}
        onClick={() => void press()}
      >
        {isSaved ? t('remove') : t('save')}
      </button>
      <p role="status" className="mt-2">
        {isSaved && state === 'offline' && t('saved')}
        {isSaved && state === 'listOnly' && t('listOnly')}
      </p>
      <p className="mt-2 text-sm text-quiet">{t('private')}</p>
    </section>
  );
}
