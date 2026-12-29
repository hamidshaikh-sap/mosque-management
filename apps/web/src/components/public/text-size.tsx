'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';

export function TextSize({ large }: { large: boolean }) {
  const t = useTranslations('app');
  const [on, setOn] = useState(large);
  return (
    <button
      type="button"
      aria-pressed={on}
      className="min-h-11 rounded border border-cream/60 px-3 aria-pressed:bg-cream aria-pressed:text-pine"
      onClick={() => {
        const next = !on;
        setOn(next);
        document.documentElement.dataset.text = next ? 'large' : 'normal';
        document.cookie = `text=${next ? 'large' : 'normal'}; path=/; max-age=31536000; samesite=lax`;
      }}
    >
      {t('largeText')}
    </button>
  );
}
