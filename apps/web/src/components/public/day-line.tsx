import type { ResolvedDay, SlotOnDate } from '@mosque/domain';
import { dayFraction } from '@/lib/format';
import { Star } from './star';

const HOURS = ['00:00', '06:00', '12:00', '18:00'] as const;

/**
 * The mosque's day from midnight to midnight, with each approved congregation at its true place.
 * It repeats what the table says, so screen readers skip it. It turns round in Arabic and Urdu.
 */
export function DayLine({
  day,
  now,
  next,
  tall = false,
}: {
  day: ResolvedDay;
  now: number;
  next: SlotOnDate | null;
  tall?: boolean;
}) {
  const place = (instant: string | number) =>
    `${dayFraction(typeof instant === 'string' ? Date.parse(instant) : instant, day.date, day.zone) * 100}%`;
  const marks = day.slots.flatMap((s) => (s.congregation && !s.notHeld ? [s] : []));
  return (
    <div aria-hidden="true" className={tall ? 'px-[2.2em]' : 'px-3'}>
      <div className={`relative ${tall ? 'h-[2.6em]' : 'h-9'}`}>
        <div className="absolute inset-x-0 top-1/2 h-px bg-cream/45" />
        <div
          className={`absolute start-0 top-1/2 -translate-y-1/2 rounded-full bg-gold ${tall ? 'h-[0.2em]' : 'h-0.75'}`}
          style={{ width: place(now) }}
        />
        {marks.map((s) => {
          const isNext = next?.date === day.date && next.kind === s.kind && next.seq === s.seq;
          return (
            <span
              key={`${s.kind}${s.seq}`}
              className={`absolute top-1/2 -translate-y-1/2 rounded-full ${
                isNext
                  ? `${tall ? '-ms-[0.6em] h-[2em] w-[1.2em]' : '-ms-2 h-7 w-4'} border-2 border-gold bg-cream`
                  : `${tall ? '-ms-[0.2em] h-[1.1em] w-[0.4em]' : '-ms-1 h-4 w-2'} bg-cream`
              }`}
              style={{ insetInlineStart: place(s.congregation?.instant ?? '') }}
            />
          );
        })}
        <span
          className={`absolute top-1/2 -translate-y-1/2 text-gold ${tall ? '-ms-[0.7em]' : '-ms-2.5'}`}
          style={{ insetInlineStart: place(now) }}
        >
          <Star className={`${tall ? 'size-[1.4em]' : 'size-5'} rounded-full bg-pine p-px`} />
        </span>
      </div>
      <div className={`relative ${tall ? 'h-[1.7em]' : 'h-5 text-xs'} text-cream/85`}>
        {HOURS.map((h, i) => (
          // The place follows the page's direction; the digits inside always read left to right.
          <span key={h} className="absolute" style={{ insetInlineStart: `${i * 25}%` }}>
            <span className="clock">{h}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
