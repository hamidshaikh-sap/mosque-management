'use client';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SMALLEST_GROUP } from '@mosque/domain';
import { Loaded, Note, PageHead, SelectField } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import type { Shape } from '@/lib/staff-api';
import { reportQuery } from '@/lib/staff-queries';
import { endedMonths, monthText } from '@/lib/staff-time';

type Report = Shape<'MonthlyReport'>;

export default function MonthlyReview() {
  const site = useSite();
  const [months] = useState(endedMonths);
  const [month, setMonth] = useState(months[0] ?? '');
  const report = useQuery(reportQuery(site.mosqueId, month));
  return (
    <>
      <PageHead
        title="Monthly review"
        action={
          <button type="button" className="button no-print" onClick={() => window.print()}>
            Print
          </button>
        }
      >
        Totals for the committee. It names nobody, ranks nobody and says nothing about worship.
      </PageHead>
      <div className="no-print">
        <SelectField label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthText(m)}
            </option>
          ))}
        </SelectField>
      </div>
      <Loaded query={report}>{(r) => <Totals report={r} name={site.name} />}</Loaded>
    </>
  );
}

const few = `fewer than ${SMALLEST_GROUP}`;
/** One group. Null means a small one. */
const people = (n: number | null | undefined) => (n === undefined ? 'not given' : (n ?? few));
/** Null means that one of the groups is hidden. It says nothing about how large the total is. */
const together = (n: number | null) => n ?? 'not given';
const AUDIENCE: Record<keyof Report['events']['places']['groups'], string> = {
  everyone: 'Events for everyone',
  women: 'Events for women',
  men: 'Events for men',
  families: 'Events for families',
  young_people: 'Events for young people',
};
const KIND: Record<keyof Report['appointments']['taken']['groups'], string> = {
  nikah: 'Planning a nikah',
  imam: 'Speaking with the imam',
  visit: 'Visiting the mosque',
};
const lines = <K extends string>(
  words: Record<K, string>,
  groups: Partial<Record<K, number | null>>,
): Line[] => (Object.keys(words) as K[]).map((k) => [words[k], people(groups[k])] as const);

function Totals({ report, name }: { report: Report; name: string }) {
  const { events, shifts, rooms, appointments, repairs, access } = report;
  return (
    <div className="grid gap-6">
      <h2 className="text-xl">
        {name}, {monthText(report.month)}
      </h2>
      <Note>
        Read it with a second person before you share it. A group of {few} is not given, because its
        members could be recognised. The total next to it is not given either, because it would show
        the missing number.
      </Note>
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        <Table title="Unanswered requests">
          {[
            ['Rooms asked for, with no answer in time', rooms.unanswered],
            ['Shifts that went ahead short of helpers', shifts.short],
          ]}
        </Table>
        <Table title="Getting in and taking part">
          {[['Barriers still open at the end of the month', repairs.barriers]]}
        </Table>
        <Table title="Repairs">
          {[
            ['Reported', repairs.reported],
            ['Closed', repairs.closed],
            ['Still open at the end of the month', repairs.open],
            ['Of those, somebody could be hurt', repairs.dangers],
          ]}
        </Table>
        <Table
          title="Faults that come back"
          empty="No room or item had two faults in three months."
        >
          {repairs.recurring.map((r) => [r.name, `${r.times} in three months`] as const)}
        </Table>
        <Table title="Places booked at events">
          {[
            ...lines(AUDIENCE, events.places.groups),
            ['All together', together(events.places.total)],
          ]}
        </Table>
        <Table title="Appointments taken">
          {[
            ...lines(KIND, appointments.taken.groups),
            ['All together', together(appointments.taken.total)],
            ['Times offered', appointments.offered],
          ]}
        </Table>
        <Table title="What took place">
          {[
            ['Events held', events.held],
            ['Events cancelled', events.cancelled],
            ['Shifts held', shifts.held],
            ['Shifts cancelled', shifts.cancelled],
            ['Room bookings used', rooms.used],
          ]}
        </Table>
        <Table title="Who can do what">
          {[
            ['Given access', access.given],
            ['Access ended early', access.ended],
          ]}
        </Table>
      </div>
      <section>
        <h3 className="text-lg">What this page cannot tell you</h3>
        <p>
          Comments and complaints are not collected here. Add what people told the office, and what
          the committee decided.
        </p>
      </section>
    </div>
  );
}

type Line = readonly [string, ReactNode];
function Table({ title, empty, children }: { title: string; empty?: string; children: Line[] }) {
  return (
    <section className="break-inside-avoid">
      <h3 className="mb-1 text-lg">{title}</h3>
      {children.length ? (
        <dl className="border-t border-line">
          {children.map(([name, value]) => (
            <div key={name} className="flex justify-between gap-4 border-b border-line py-2">
              <dt>{name}</dt>
              <dd className="shrink-0 font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="border-y border-line py-2 text-quiet">{empty}</p>
      )}
    </section>
  );
}
