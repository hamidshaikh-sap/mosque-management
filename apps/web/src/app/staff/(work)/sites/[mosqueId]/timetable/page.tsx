'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { addDays, daysBetween } from '@mosque/domain';
import { Empty, Loaded, More, PageHead } from '@/components/staff/kit';
import { Seal, type SealState } from '@/components/staff/seal';
import { useSite } from '@/components/staff/shell';
import type { Shape } from '@/lib/staff-api';
import { daysQuery, draftsQuery } from '@/lib/staff-queries';
import { dateText, momentText, shortDate, today } from '@/lib/staff-time';

type Summary = Shape<'StaffDaySummary'>;
const NAMES = { live: 'Live', withdrawn: 'Withdrawn', empty: 'Nothing approved' } as const;
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const sealOf = (d: Summary): SealState =>
  d.status === 'live' ? 'full' : d.status === 'withdrawn' ? 'gone' : d.waiting ? 'half' : 'empty';

/** 2024-01-01 was a Monday. */
const weekday = (date: string) => ((daysBetween('2024-01-01', date) % 7) + 7) % 7;
const firstOf = (month: string) => `${month}-01`;
const shift = (month: string, by: number) => {
  const [y = 0, m = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const monthName = (month: string) => dateText(firstOf(month)).split(' ').slice(2).join(' ');

export default function Timetable() {
  const site = useSite();
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const start = addDays(firstOf(month), -weekday(firstOf(month)));
  const weeks = Math.ceil((daysBetween(start, firstOf(shift(month, 1))) || 1) / 7);
  const days = useQuery(daysQuery(site.mosqueId, start, weeks * 7));
  const drafts = useInfiniteQuery(draftsQuery(site.mosqueId, 'submitted'));
  const mayDraft = site.may('timetable:draft');
  return (
    <>
      <PageHead
        title="Timetable"
        action={
          mayDraft && (
            <Link className="button" href={`${site.base}/timetable/import`}>
              Import a file
            </Link>
          )
        }
      >
        Choose a day to see its times, {mayDraft ? 'change them' : 'check them'} or take them down.
      </PageHead>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="month">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 id="month" className="me-auto text-xl" aria-live="polite">
              {monthName(month)}
            </h2>
            {(
              [
                [-1, 'Earlier'],
                [1, 'Later'],
              ] as const
            ).map(([by, name]) => (
              <button
                key={by}
                type="button"
                className="button"
                onClick={() => setMonth(shift(month, by))}
              >
                {name}
                <span className="sr-only"> month</span>
              </button>
            ))}
          </div>
          <Loaded query={days}>
            {({ items }) => (
              <>
                <table className="w-full table-fixed border-collapse">
                  <caption className="sr-only">Approved days in {monthName(month)}</caption>
                  <thead>
                    <tr className="text-[0.9em] text-quiet">
                      {WEEK.map((w) => (
                        <th key={w} scope="col" className="pb-1 font-medium">
                          {w}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: weeks }, (_, w) => (
                      <tr key={w}>
                        {items.slice(w * 7, w * 7 + 7).map((d) => (
                          <td key={d.date} className="border border-line bg-white p-0 align-top">
                            <DayCell d={d} month={month} base={site.base} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Key />
              </>
            )}
          </Loaded>
        </section>
        <section aria-labelledby="waiting">
          <h2 id="waiting" className="mb-3 text-xl">
            Waiting for a second person
          </h2>
          <Loaded query={drafts}>
            {({ pages }) => {
              const items = pages.flatMap((p) => p.items);
              if (!items.length) return <Empty>No drafts are waiting.</Empty>;
              return (
                <>
                  <ul className="border-t border-line">
                    {items.map((d) => (
                      <li key={d.id} className="border-b border-line py-3">
                        <Link className="font-semibold" href={`${site.base}/drafts/${d.id}`}>
                          {shortDate(d.date)}
                        </Link>
                        {d.action === 'withdraw' && <span> · take down</span>}
                        <span className="block text-[0.93em] text-quiet">
                          {d.mine ? 'By you' : `By ${d.author}`}, {momentText(d.createdAt)}
                          {d.warnings > 0 &&
                            ` · ${d.warnings} ${d.warnings === 1 ? 'warning' : 'warnings'}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <More query={drafts} />
                </>
              );
            }}
          </Loaded>
        </section>
      </div>
    </>
  );
}

function DayCell({ d, month, base }: { d: Summary; month: string; base: string }) {
  const now = today();
  const outside = !d.date.startsWith(month);
  const missing = d.status === 'empty' && d.date >= now;
  const label = [
    dateText(d.date),
    d.date === now && 'today',
    NAMES[d.status].toLowerCase(),
    d.waiting > 0 && `${d.waiting} waiting for approval`,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <Link
      href={`${base}/timetable/${d.date}`}
      aria-label={label}
      className={`flex min-h-16 flex-col gap-1 p-1.5 text-ink no-underline hover:bg-paper sm:min-h-20 sm:p-2 ${outside || d.date < now ? 'opacity-70' : ''}`}
    >
      <span
        className={`clock self-start px-1 ${d.date === now ? 'rounded bg-pine font-semibold text-cream' : ''}`}
      >
        {Number(d.date.slice(8))}
      </span>
      <span className="mt-auto flex items-center gap-1.5 text-[0.8em]">
        <Seal
          state={sealOf(d)}
          className={`size-4 ${d.status === 'live' ? 'text-gold-ink' : d.status === 'withdrawn' || (missing && !d.waiting) ? 'text-alert' : 'text-quiet'}`}
        />
        {d.waiting > 0 && (
          <span className="font-semibold">
            {d.waiting}
            <span className="hidden sm:inline"> waiting</span>
          </span>
        )}
      </span>
    </Link>
  );
}

function Key() {
  const items: [SealState, string, string][] = [
    ['full', 'text-gold-ink', 'Live: one person prepared it, another approved it'],
    ['half', 'text-quiet', 'Prepared, waiting for approval'],
    ['empty', 'text-alert', 'Nothing approved: visitors see no times'],
    ['gone', 'text-alert', 'Withdrawn'],
  ];
  return (
    <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[0.93em]">
      {items.map(([state, colour, text]) => (
        <li key={state} className="flex items-center gap-2">
          <Seal state={state} className={`size-4 ${colour}`} />
          {text}
        </li>
      ))}
    </ul>
  );
}
