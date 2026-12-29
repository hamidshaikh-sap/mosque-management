'use client';
import { useTranslations } from 'next-intl';
import { slotOrder } from '@mosque/domain';
import { offsetsFor } from '@/lib/day-form';
import { slotName } from '@/lib/format';
import type { Shape } from '@/lib/staff-api';
import { lastDateBefore, shortDate } from '@/lib/staff-time';

type Day = Shape<'ResolvedDay'>;
type Slot = Shape<'ResolvedSlot'>;
type Time = Shape<'ResolvedTime'> | null;

/** On the night the clocks go back, 01:30 alone does not say which one. */
function clockOn(date: string, time: Time): string | null {
  if (!time) return null;
  if (!offsetsFor(date, time.local)) return time.local;
  return `${time.local} ${time.offset === '+01:00' ? 'summer time' : 'winter time'}`;
}
const nightOf = (s: Slot) =>
  s.priorServiceDate ? `after midnight, for ${shortDate(s.priorServiceDate)}` : 'on this day';
const same = (a: Time, b: Time) => a?.instant === b?.instant;

/** The new value with the live one beside it, so a change is never shown by colour alone. */
function Cell({
  now,
  before,
  compared,
  none,
}: {
  now: string | null;
  before: string | null;
  compared: boolean;
  none: string;
}) {
  const time = /^\d\d:\d\d$/;
  const show = (v: string | null) =>
    v === null ? (
      <span className="text-quiet">{none}</span>
    ) : (
      <span className={time.test(v) ? 'clock' : ''}>{v}</span>
    );
  if (!compared || now === before) return show(now);
  return (
    <span className="inline-block border-s-4 border-gold ps-2">
      <strong className="block">{show(now)}</strong>
      <span className="block text-[0.88em] text-quiet">
        was {before === null ? none : show(before)}
      </span>
    </span>
  );
}

/**
 * One table for the proposal and the live day. A reviewer reads down one column and sees every
 * difference in place, including services that would disappear.
 */
export function DayCompare({
  day,
  live,
  compared,
}: {
  day: Day;
  live: Day | null;
  compared: boolean;
}) {
  const t = useTranslations();
  const clock = (time: Time) => clockOn(day.date, time);
  const key = (s: Slot) => `${s.kind}.${s.seq}`;
  const old = new Map((live?.slots ?? []).map((s) => [key(s), s]));
  const proposed = new Set(day.slots.map(key));
  const removed = compared ? (live?.slots ?? []).filter((s) => !proposed.has(key(s))) : [];
  const rows = [
    ...day.slots.map((slot) => ({ slot, was: old.get(key(slot)) ?? null, gone: false })),
    ...removed.map((slot) => ({ slot, was: slot, gone: true })),
  ].sort((a, b) => slotOrder(a.slot) - slotOrder(b.slot));
  const facts = [
    ['Sunrise', clock(day.sunrise), clock(live?.sunrise ?? null)],
    [
      'Occasion',
      day.occasion && t(`occasion.${day.occasion}`),
      live?.occasion ? t(`occasion.${live.occasion}`) : null,
    ],
    ['Hijri date', day.hijriLabel, live?.hijriLabel ?? null],
  ] as const;
  // Narrow enough that a phone shows the iqamah without scrolling sideways.
  const pad = 'px-1 py-2.5 sm:px-3';
  return (
    <div
      className="-mx-3 overflow-x-auto sm:mx-0"
      tabIndex={0}
      role="region"
      aria-label="Times for this day"
    >
      <table className="w-full border-collapse text-start text-[0.93em] sm:text-base">
        <caption className="sr-only">
          {compared ? 'Proposed times, with the live times where they differ' : 'Times'}
        </caption>
        <thead>
          <tr className="border-b-2 border-leaf text-[0.9em] text-quiet">
            {['Prayer', 'Adhan', 'Khutbah', 'Iqamah or start'].map((h) => (
              <th key={h} scope="col" className={`text-start font-medium ${pad}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ slot, was, gone }) => {
            const held = (s: Slot | null, v: string | null) => (s?.notHeld ? 'Not held' : v);
            const isNew = compared && live !== null && !was;
            const changed =
              compared && (gone || !was || !same(slot.congregation, was.congregation));
            return (
              <tr
                key={`${key(slot)}${gone ? 'x' : ''}`}
                className={`border-b border-line align-top ${gone ? 'bg-alert-paper' : changed && live ? 'bg-paper' : ''}`}
              >
                <th scope="row" className={`text-start font-semibold ${pad}`}>
                  {slotName(t, slot)}
                  {(slot.venue || (compared && was?.venue)) && (
                    <span className="block text-[0.93em] font-normal">
                      <Cell
                        now={slot.venue}
                        before={was?.venue ?? null}
                        compared={compared && was !== null && !gone}
                        none="No place given"
                      />
                    </span>
                  )}
                  {(slot.priorServiceDate ||
                    (compared && was && was.priorServiceDate !== slot.priorServiceDate)) && (
                    <span className="block text-[0.88em] font-normal text-quiet">
                      <Cell
                        now={nightOf(slot)}
                        before={was && nightOf(was)}
                        compared={compared && was !== null && !gone}
                        none="–"
                      />
                    </span>
                  )}
                  {gone && <span className="block text-alert">Will be removed</span>}
                  {isNew && <span className="block text-gold-ink">New</span>}
                </th>
                {(['adhan', 'khutbah'] as const).map((f) => (
                  <td key={f} className={pad}>
                    <Cell
                      now={clock(slot[f])}
                      before={clock(was?.[f] ?? null)}
                      compared={compared && was !== null && !gone}
                      none="–"
                    />
                  </td>
                ))}
                <td className={pad}>
                  <Cell
                    now={held(slot, clock(slot.congregation))}
                    before={held(was, clock(was?.congregation ?? null))}
                    compared={compared && was !== null && !gone}
                    none="Not confirmed"
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 px-2 sm:px-3">
        {facts.map(([name, now, before]) => (
          <div key={name}>
            <dt className="text-[0.9em] text-quiet">{name}</dt>
            <dd>
              <Cell
                now={now}
                before={before}
                compared={compared && live !== null}
                none="Not given"
              />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

type Change = Shape<'Draft'>['changes'][number];
/**
 * Where the times come from, and until when. A new source or an earlier end changes what visitors
 * get even when every time stays the same, so it is shown like any other change.
 */
export function SourceCompare({
  source,
  changes,
}: {
  source: NonNullable<Shape<'Draft'>['source']>;
  changes: readonly Change[];
}) {
  const change = (path: string) => changes.find((c) => c.path === path);
  const ends = (at: string | null) => at && shortDate(lastDateBefore(at));
  const [from, until] = [change('source.reference'), change('source.expiresAt')];
  return (
    <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 px-2 sm:px-3">
      <div>
        <dt className="text-[0.9em] text-quiet">Compare with</dt>
        <dd>
          <Cell
            now={source.reference}
            before={from ? from.before : source.reference}
            compared
            none="Not given"
          />
        </dd>
      </div>
      <div>
        <dt className="text-[0.9em] text-quiet">Last day this source covers</dt>
        <dd>
          <Cell
            now={ends(source.expiresAt)}
            before={ends(until ? until.before : source.expiresAt)}
            compared
            none="No end given"
          />
        </dd>
      </div>
    </dl>
  );
}
