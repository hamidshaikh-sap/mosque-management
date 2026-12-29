'use client';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ltr } from '@/lib/format';
import type { PublicNotice } from '@/lib/server-api';
import { useNotices } from '@/lib/use-live';
import { NoticeList } from './notices';

export function LiveNotices({
  slug,
  zone,
  phone,
  initial,
  drawnAt,
}: {
  slug: string;
  zone: string;
  phone: string;
  initial: PublicNotice[];
  drawnAt: number;
}) {
  const t = useTranslations('events');
  const [now, setNow] = useState(drawnAt);
  useEffect(() => {
    const look = () => setNow(Date.now());
    look();
    const timer = setInterval(look, 10_000);
    return () => clearInterval(timer);
  }, []);
  const shown = useNotices(slug, useLocale(), initial, now, drawnAt);
  return shown.length ? (
    <NoticeList notices={shown} zone={zone} withEnd heading="h2" />
  ) : (
    <p>{t('none', { phone: ltr(phone) })}</p>
  );
}
