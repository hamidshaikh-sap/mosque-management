'use client';
import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { forgetAll, useSaved } from '@/lib/saved';

/** Today, Visit, Events and Contact with no mosque chosen. One saved mosque opens at once. */
export function SavedChooser({ section, open = true }: { section: string; open?: boolean }) {
  const t = useTranslations();
  const saved = useSaved();
  const only = open && saved?.length === 1 ? saved[0] : undefined;
  useEffect(() => {
    if (only) location.replace(`/m/${only.slug}${section}`);
  }, [only, section]);
  if (!saved || only) return null;
  if (!saved.length)
    return (
      <>
        <p>{t('saved.none')}</p>
        <p className="mt-4">
          <a className="button button-main" href="/">
            {t('nav.find')}
          </a>
        </p>
      </>
    );
  return (
    <>
      <p>{t('saved.choose')}</p>
      <ul className="mt-3 divide-y divide-line border-y border-line">
        {saved.map((s) => (
          <li key={s.slug}>
            <a className="block py-3 text-lg font-semibold" href={`/m/${s.slug}${section}`}>
              <bdi>{s.name}</bdi>
            </a>
          </li>
        ))}
      </ul>
      <button type="button" className="button mt-6" onClick={() => void forgetAll()}>
        {t('saved.clear')}
      </button>
      <p className="mt-2 text-sm text-quiet">{t('saved.private')}</p>
    </>
  );
}
