'use client';
import { useTranslations } from 'next-intl';
import { longDate, slotName, untilText } from '@/lib/format';
import type { DayView } from '@/lib/live-days';

/** The one answer this site exists for. It says why whenever it has none. */
export function NextPanel({ view, big = false }: { view: DayView; big?: boolean }) {
  const t = useTranslations();
  const { next } = view;
  if (!next) return null;
  const slot = next.next;
  if (!slot?.congregation) {
    const why =
      next.reason === 'nothing_scheduled'
        ? 'nothing'
        : view.tomorrowKnown
          ? 'tomorrowNotApproved'
          : 'tomorrowUnknown';
    return <p className="text-[1.25em]">{t(`next.${why}`)}</p>;
  }
  const until = untilText(t, slot.congregation.instant, view.now);
  const label = t(`time.${slot.congregationLabel}`);
  return (
    <div>
      <h2 className="font-body text-[1em] font-medium text-gold">{t('next.title')}</h2>
      <p className="font-head text-[1.6em] leading-tight font-semibold">{slotName(t, slot)}</p>
      {slot.date !== view.date && (
        <p>
          {t('next.tomorrow')}, {longDate(t, slot.date)}
        </p>
      )}
      <p className="mt-2 flex flex-wrap items-end gap-x-5 gap-y-1">
        <time
          dateTime={slot.congregation.instant}
          className={`clock clock-head font-semibold ${big ? 'text-[min(23vh,12vw)] portrait:text-[20vw]' : 'text-[4.25rem] sm:text-[6rem]'}`}
        >
          {slot.congregation.local}
        </time>
        <span className="pb-1">
          <span className="block font-semibold">{label}</span>
          {until && <span className="block">{until}</span>}
        </span>
      </p>
      <p className="mt-1">
        {slot.khutbah && (
          <>
            {t('time.khutbah')} <span className="clock font-semibold">{slot.khutbah.local}</span>
          </>
        )}
        {slot.khutbah && slot.venue && ' · '}
        {slot.venue && <bdi>{slot.venue}</bdi>}
      </p>
      {next.unconfirmedBefore.map((s) => (
        <p key={`${s.date}${s.kind}${s.seq}`} className="mt-2 border-s-4 border-gold ps-3">
          {t('next.unconfirmed', { prayer: slotName(t, s) })}
        </p>
      ))}
    </div>
  );
}

/** Tells a screen reader when the answer changes, and stays quiet at every other check. */
export function Announcer({ view }: { view: DayView }) {
  const t = useTranslations();
  const slot = view.next?.next;
  return (
    <p role="status" className="sr-only">
      {slot?.congregation
        ? `${t('next.title')}: ${slotName(t, slot)}, ${slot.congregation.local}`
        : view.doc
          ? ''
          : t(`status.${view.reason ?? 'waiting'}`)}
    </p>
  );
}
