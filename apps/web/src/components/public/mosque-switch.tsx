'use client';
import { useTranslations } from 'next-intl';
import { choose, useChosen } from '@/lib/chosen';

/**
 * Says which mosque the site opens on, on every page, with the way to pick another. On a mosque
 * that is not the chosen one, it offers to make it the one instead.
 */
export function MosqueSwitch({ here }: { here?: { slug: string; name: string } }) {
  const t = useTranslations('chosen');
  const chosen = useChosen();
  // Unknown until the browser answers. A mosque page keeps the room, so nothing jumps.
  if (chosen === undefined) return here ? <div className="min-h-11" aria-hidden="true" /> : null;
  if (!chosen && !here) return null;
  const isHere = here && chosen?.slug === here.slug;
  return (
    <div className="flex min-h-11 grow flex-wrap items-center justify-end gap-x-3 gap-y-2">
      {chosen && !isHere && (
        <a
          href={`/m/${chosen.slug}`}
          className="me-auto flex min-h-11 flex-col justify-center leading-tight no-underline hover:underline"
        >
          <span className="text-sm text-cream/75">{t('yours')}</span>
          <bdi className="font-semibold">{chosen.name}</bdi>
        </a>
      )}
      {isHere && (
        <p className="inline-flex min-h-11 items-center text-sm text-cream/75">{t('yours')}</p>
      )}
      {here && !isHere && (
        <button type="button" className="chip chip-gold" onClick={() => choose(here)}>
          {t('make')}
        </button>
      )}
      {(chosen || here) && (
        <a href="/?choose=1" className="chip">
          {chosen ? t('change') : t('find')}
        </a>
      )}
    </div>
  );
}
