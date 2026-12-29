'use client';
import { useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import { longDate, ltr } from '@/lib/format';
import type { DayView } from '@/lib/live-days';

/** How fresh the times are, in words. Shown wherever times are shown or withheld. */
export function StatusLine({
  view,
  zone,
  phone,
  missed,
}: {
  view: DayView;
  zone: string;
  phone: string;
  /** The last check did not reach the server. */
  missed: boolean;
}) {
  const t = useTranslations();
  const at = view.checkedAt;
  const time = at === null ? '' : ltr(localClockAt(at, zone));
  const offline = missed && (
    <strong className="me-2 inline-block rounded-sm bg-gold px-2 text-ink">
      {t('status.offline')}
    </strong>
  );
  if (view.status === 'current')
    return (
      <p>
        {offline}
        {t('status.current', { time })}
      </p>
    );
  if (view.status === 'stale' && at !== null)
    return (
      <p>
        {offline}
        {t('status.stale', { time, date: longDate(t, localDateAt(at, zone)) })}
      </p>
    );
  return (
    <div>
      <p className="font-semibold">
        {offline}
        {t(`status.${view.reason ?? 'waiting'}`)}
      </p>
      <p>
        <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>
          {t('status.help', { phone: ltr(phone) })}
        </a>
      </p>
    </div>
  );
}
