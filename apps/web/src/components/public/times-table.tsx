'use client';
import { useTranslations } from 'next-intl';
import { slotOrder, type ResolvedDay, type ResolvedSlot, type ResolvedTime } from '@mosque/domain';
import { longDate, slotName, type T } from '@/lib/format';
import { Star } from './star';

function Clock({ time, label }: { time: ResolvedTime; label?: string }) {
  return (
    <span className="block">
      {label && <span className="text-[0.85em]">{label}</span>}{' '}
      <time dateTime={time.instant} className="clock font-semibold">
        {time.local}
      </time>
    </span>
  );
}

/** Adhan and iqamah have a column each. Any other time says in words what it is. */
function cells(t: T, s: ResolvedSlot) {
  const starts = s.congregationLabel === 'prayer_start';
  const before = [
    s.adhan && <Clock key="a" time={s.adhan} {...(starts ? { label: t('time.adhan') } : {})} />,
    s.khutbah && <Clock key="k" time={s.khutbah} label={t('time.khutbah')} />,
  ].filter(Boolean);
  const main = s.notHeld ? (
    t('time.notHeld')
  ) : s.congregation ? (
    <Clock time={s.congregation} {...(starts ? { label: t('time.prayer_start') } : {})} />
  ) : (
    t('time.notConfirmed')
  );
  return { before, main };
}

export function TimesTable({
  day,
  siteName,
  next = null,
  now = null,
  big = false,
}: {
  day: ResolvedDay;
  siteName: string;
  next?: { date: string; kind: string; seq: number } | null;
  /** Null on paper, where nothing is "past" or "next". */
  now?: number | null;
  big?: boolean;
}) {
  const t = useTranslations();
  const pad = big ? 'py-[0.35em] px-[0.6em]' : 'py-2.5 px-1 sm:px-3';
  return (
    <table className="w-full border-collapse text-start">
      <caption className="sr-only">
        {t('today.caption', { name: siteName })}, {longDate(t, day.date)}
      </caption>
      <thead>
        <tr className="border-b-2 border-leaf text-[0.9em] text-quiet">
          {(['prayer', 'adhan', 'iqamah'] as const).map((k) => (
            <th key={k} scope="col" className={`text-start font-medium ${pad}`}>
              {t(`time.${k}`)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {[...day.slots]
          .sort((a, b) => slotOrder(a) - slotOrder(b))
          .map((s) => {
            const { before, main } = cells(t, s);
            const isNext = next?.date === day.date && next.kind === s.kind && next.seq === s.seq;
            const past =
              now !== null && s.congregation !== null && Date.parse(s.congregation.instant) < now;
            return (
              <tr
                key={`${s.kind}${s.seq}${s.priorServiceDate ?? ''}`}
                {...(isNext ? { 'aria-current': 'true' as const } : {})}
                className={`border-b border-line align-baseline ${isNext ? 'bg-paper font-semibold' : ''} ${past ? 'text-quiet' : ''}`}
              >
                <th
                  scope="row"
                  className={`text-start ${pad} ${isNext ? 'font-bold' : 'font-medium'}`}
                >
                  {isNext && (
                    <Star className="me-2 inline-block size-[0.8em] align-baseline text-gold-ink" />
                  )}{' '}
                  {slotName(t, s)}
                  {s.priorServiceDate && (
                    <span className="block text-[0.85em] font-normal text-quiet">
                      {t('time.afterMidnight', { date: longDate(t, s.priorServiceDate) })}
                    </span>
                  )}
                  {s.venue && (
                    <span className="block text-[0.85em] font-normal text-quiet">
                      <bdi>{s.venue}</bdi>
                    </span>
                  )}
                </th>
                <td className={pad}>
                  {before.length ? before : <span className="text-quiet">{t('time.none')}</span>}
                </td>
                <td className={pad}>{main}</td>
              </tr>
            );
          })}
      </tbody>
    </table>
  );
}
