'use client';
import { useState } from 'react';
import Link from 'next/link';
import {
  AreaField,
  DateField,
  Note,
  PageHead,
  Panel,
  Refusal,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { timetableKey } from '@/lib/staff-queries';
import { endOfDate, shortDate } from '@/lib/staff-time';

type Result = Shape<'ImportResult'>;
type Body = Shape<'ImportInput'>;

export default function Import() {
  const site = useSite();
  const [csv, setCsv] = useState('');
  const [reference, setReference] = useState('');
  const [until, setUntil] = useState('');
  const [asked, setAsked] = useState(false);
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Body) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/imports', {
          params: {
            path: { mosqueId: site.mosqueId },
            header: { 'idempotency-key': keyFor(body) },
          },
          body,
        }),
      ),
    { refresh: [timetableKey(site.mosqueId)] },
  );
  const problems = {
    csv: csv.trim() ? undefined : 'Choose a file, or paste its lines.',
    reference: reference.trim() ? undefined : 'Say where these times come from.',
    until: until && !endOfDate(until) ? 'Choose a real date.' : undefined,
  };
  // A result belongs to exactly what was checked. Any edit makes it out of date.
  const edited =
    <A,>(set: (value: A) => void) =>
    (value: A) => {
      set(value);
      send.reset();
    };
  const run = (commit: boolean) => {
    setAsked(true);
    if (problems.csv || problems.reference || problems.until) return;
    const expiresAt = endOfDate(until);
    send.mutate({
      csv,
      source: { reference: reference.trim(), ...(expiresAt ? { expiresAt } : {}) },
      commit,
    });
  };
  const result = send.data;
  const clean = result && ready(result);
  if (!site.may('timetable:draft'))
    return (
      <PageHead title="You cannot import times">
        Your role checks times that others prepare.
      </PageHead>
    );
  if (result?.committed)
    return (
      <>
        <PageHead title="Sent for approval" />
        <Note tone="good">
          {result.results.length} {result.results.length === 1 ? 'day is' : 'days are'} waiting for
          a second person. Nothing has changed for visitors.
        </Note>
        <Link className="button mt-4" href={`${site.base}/timetable`}>
          See the timetable
        </Link>
      </>
    );
  return (
    <>
      <PageHead title="Import a timetable">
        One line for each day. The import fills in nothing and saves nothing until every line
        passes. <Link href={`${site.base}/timetable`}>Timetable</Link>
      </PageHead>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          run(false);
        }}
      >
        <Panel title="The file">
          <TextField
            type="file"
            accept=".csv,text/csv,text/plain"
            label="Choose a CSV file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void file.text().then(edited(setCsv));
            }}
          />
          <AreaField
            label="Or paste its lines"
            hint="The first line names the columns: date, sunrise, fajr_adhan, fajr_iqamah, jumuah_1_khutbah, jumuah_1_iqamah and so on."
            rows={8}
            spellCheck={false}
            wrap="off"
            value={csv}
            onChange={(e) => edited(setCsv)(e.target.value)}
            error={asked ? problems.csv : undefined}
          />
          <TextField
            label="Source"
            hint="Such as “Printed timetable, July 2027”. Your colleague compares each day with it."
            maxLength={300}
            value={reference}
            onChange={(e) => edited(setReference)(e.target.value)}
            error={asked ? problems.reference : undefined}
          />
          <DateField
            chosen={until}
            label="Last day this source covers"
            optional
            value={until}
            onChange={(e) => edited(setUntil)(e.target.value)}
            error={problems.until}
          />
          <Submit busy={send.isPending}>Check the file</Submit>
        </Panel>
      </form>
      <Refusal error={send.error} />
      {result && (
        <Panel title={clean ? 'Every line passed' : 'This file needs correcting'}>
          <Report result={result} />
          {clean && result.results.length > 0 && (
            <div className="mt-4">
              <Submit type="button" busy={send.isPending} onClick={() => run(true)}>
                Send {result.results.length} {result.results.length === 1 ? 'day' : 'days'} for
                approval
              </Submit>
            </div>
          )}
        </Panel>
      )}
    </>
  );
}

const ready = (r: Result) =>
  r.rowErrors.length === 0 && !r.results.some((d) => d.issues.some((i) => i.severity === 'error'));

function Report({ result }: { result: Result }) {
  const issues = result.results.flatMap((r) => r.issues.map((i) => ({ ...i, date: r.date })));
  const lists = [
    ['Correct these', issues.filter((i) => i.severity === 'error')],
    ['Check these', issues.filter((i) => i.severity === 'warning')],
  ] as const;
  return (
    <div role="status" className="grid gap-4">
      <p>
        {result.days} {result.days === 1 ? 'day' : 'days'} read. {result.results.length} would
        change
        {result.unchanged > 0 && `, and ${result.unchanged} already match the live times`}.
      </p>
      {result.rowErrors.length > 0 && (
        <div>
          <h3 className="font-semibold">Lines that cannot be read</h3>
          <ul className="list-disc ps-5">
            {result.rowErrors.slice(0, 100).map((e, n) => (
              <li key={n}>
                Line {e.line}: {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {lists.map(
        ([title, items]) =>
          items.length > 0 && (
            <div key={title}>
              <h3 className="font-semibold">{title}</h3>
              <ul className="list-disc ps-5">
                {items.slice(0, 100).map((i, n) => (
                  <li key={n}>
                    {shortDate(i.date)}: {i.message}
                  </li>
                ))}
              </ul>
              {items.length > 100 && <p>And {items.length - 100} more.</p>}
            </div>
          ),
      )}
      {result.missingDates.length > 0 && (
        <p>
          <strong>Dates with no line:</strong>{' '}
          {result.missingDates.slice(0, 40).map(shortDate).join(', ')}
          {result.missingDates.length > 40 && ` and ${result.missingDates.length - 40} more`}.
          Visitors would see no times on these days.
        </p>
      )}
    </div>
  );
}
