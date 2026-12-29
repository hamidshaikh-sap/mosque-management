'use client';
import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { CURRENT_FOR_MS } from '@mosque/domain';

/** Paper cannot correct itself, so nothing older than a minute goes to the printer. */
export function PrintButton({ drawnAt }: { drawnAt: number }) {
  const t = useTranslations('print');
  useEffect(() => {
    const old = () => Math.abs(Date.now() - drawnAt) >= CURRENT_FOR_MS;
    const before = () => {
      if (old()) document.documentElement.setAttribute('data-old', '');
    };
    const after = () => {
      if (old()) location.reload();
    };
    addEventListener('beforeprint', before);
    addEventListener('afterprint', after);
    if (location.hash === '#print' && !old()) {
      history.replaceState(null, '', location.pathname + location.search);
      print();
    }
    return () => {
      removeEventListener('beforeprint', before);
      removeEventListener('afterprint', after);
    };
  }, [drawnAt]);
  return (
    <button
      type="button"
      className="button button-main"
      onClick={() => {
        if (Math.abs(Date.now() - drawnAt) < CURRENT_FOR_MS) return print();
        // Fetch the sheet again first; it prints itself when it opens.
        location.hash = 'print';
        location.reload();
      }}
    >
      {t('button')}
    </button>
  );
}
