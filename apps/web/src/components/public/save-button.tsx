'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { install, useInstallWay } from '@/lib/install';
import { forget, save, useSaved } from '@/lib/saved';

/**
 * Keeps one mosque on this device, so it opens without a connection, and puts its icon on the
 * home screen. A browser that can install shows its own window; Safari is told the two steps.
 */
export function SaveButton({ slug, name }: { slug: string; name: string }) {
  const t = useTranslations('saved');
  const saved = useSaved();
  const way = useInstallWay();
  const [state, setState] = useState<'idle' | 'working' | 'offline' | 'listOnly'>('idle');
  const [added, setAdded] = useState(false);
  const isSaved = saved?.some((s) => s.slug === slug) ?? false;
  const addIcon = async () => setAdded(await install());
  const press = async () => {
    setState('working');
    if (isSaved) {
      await forget(slug);
      setState('idle');
      return;
    }
    // The install window must open from the press itself, before the slower offline copy.
    const asking = way === 'prompt' ? addIcon() : Promise.resolve();
    const kept = await save({ slug, name });
    setState(kept ? 'offline' : 'listOnly');
    await asking;
  };
  return (
    <section aria-label={t('title')}>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={isSaved ? 'button' : 'button button-main'}
          disabled={saved === null || state === 'working'}
          onClick={() => void press()}
        >
          {isSaved ? t('remove') : t('save')}
        </button>
        {isSaved && way === 'prompt' && (
          <button type="button" className="button" onClick={() => void addIcon()}>
            {t('addIcon')}
          </button>
        )}
      </div>
      <p role="status" className="mt-2">
        {isSaved && state === 'offline' && t('saved')}
        {isSaved && state === 'listOnly' && t('listOnly')}
        {added && <span className="block">{t('iconAdded')}</span>}
      </p>
      {isSaved && !added && way === 'ios' && <p className="mt-2">{t('iosSteps')}</p>}
      {isSaved && !added && way === 'menu' && <p className="mt-2">{t('menuSteps')}</p>}
      {!isSaved && <p className="mt-2">{t('what')}</p>}
      <p className="mt-2 text-sm text-quiet">{t('private')}</p>
    </section>
  );
}
