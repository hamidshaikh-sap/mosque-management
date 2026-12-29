'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { addDays, isLocalDate } from '@mosque/domain';
import {
  AreaField,
  Empty,
  Loaded,
  Note,
  PageHead,
  Panel,
  Refusal,
  Submit,
} from '@/components/staff/kit';
import { DayCompare } from '@/components/staff/day-compare';
import { Seal } from '@/components/staff/seal';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite } from '@/lib/staff-api';
import { dayQuery, draftsQuery, timetableKey } from '@/lib/staff-queries';
import { dateText, lastDateBefore, momentText, shortDate, today } from '@/lib/staff-time';

export default function Day() {
  const { date } = useParams<{ date: string }>();
  if (!isLocalDate(date))
    return (
      <PageHead title="This is not a date">
        Choose a day from the timetable. An address uses the form 2027-07-09.
      </PageHead>
    );
  return <OneDay key={date} date={date} />;
}

function OneDay({ date }: { date: string }) {
  const site = useSite();
  const day = useQuery(dayQuery(site.mosqueId, date));
  const drafts = useInfiniteQuery(draftsQuery(site.mosqueId, 'submitted'));
  const waiting = (drafts.data?.pages ?? []).flatMap((p) => p.items).filter((d) => d.date === date);
  const past = date < today();
  const mayDraft = site.may('timetable:draft') && !past;
  return (
    <>
      <PageHead
        title={dateText(date)}
        action={
          <nav aria-label="Days" className="flex gap-2">
            {(
              [
                [-1, 'Day before'],
                [1, 'Day after'],
              ] as const
            ).map(([by, name]) => (
              <Link
                key={by}
                className="button"
                href={`${site.base}/timetable/${addDays(date, by)}`}
              >
                {name}
              </Link>
            ))}
          </nav>
        }
      >
        <Link href={`${site.base}/timetable`}>Timetable</Link>
      </PageHead>
      {waiting.length > 0 && (
        <div className="mb-6">
          <Note>
            <ul className="grid gap-1">
              {waiting.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <Seal state="half" className="size-4 text-gold-ink" />
                  <Link href={`${site.base}/drafts/${d.id}`}>
                    {d.action === 'withdraw' ? 'A request to take this day down' : 'A change'}
                    {d.mine ? ' by you' : ` by ${d.author}`} waits for approval
                  </Link>
                </li>
              ))}
            </ul>
          </Note>
        </div>
      )}
      <Loaded query={day}>
        {(d) => (
          <>
            <Panel
              title={
                { live: 'Live now', withdrawn: 'Withdrawn', empty: 'Nothing approved' }[d.status]
              }
            >
              {d.day ? (
                <DayCompare day={d.day} live={null} compared={false} />
              ) : (
                <p>
                  {d.status === 'withdrawn'
                    ? 'Visitors see that the times were taken down, and the office number.'
                    : 'Visitors see that no times are approved for this day, and the office number.'}
                </p>
              )}
              {d.source && (
                <p className="mt-4 text-quiet">
                  Source: {d.source.reference}.{' '}
                  {d.source.expiresAt &&
                    `Valid until ${shortDate(lastDateBefore(d.source.expiresAt))}. `}
                  Approved by {d.approvedBy}
                  {d.publishedAt && ` at ${momentText(d.publishedAt)}`}.
                </p>
              )}
              {mayDraft && (
                <Link
                  className="button button-main mt-4"
                  href={`${site.base}/timetable/${date}/edit`}
                >
                  {d.day ? 'Prepare a change' : 'Prepare this day'}
                </Link>
              )}
              {past && (
                <p className="mt-4 text-quiet">This day has passed, so it stays as it is.</p>
              )}
            </Panel>
            {mayDraft && d.status === 'live' && <TakeDown date={date} />}
            <Panel title="History">
              {d.history.length === 0 ? (
                <Empty>Nothing was ever approved for this day.</Empty>
              ) : (
                <ol className="grid gap-3">
                  {d.history.map((h) => (
                    <li key={h.revision} className="flex gap-3">
                      <Seal
                        state={h.action === 'publish' ? 'full' : 'gone'}
                        className={`mt-1 size-4 ${h.action === 'publish' ? 'text-gold-ink' : 'text-alert'}`}
                      />
                      <div>
                        Revision {h.revision}
                        {h.action === 'withdraw' && ', taken down'}. Prepared by {h.author},
                        approved by {h.approver}, {momentText(h.publishedAt)}.
                        {h.note && <span className="block text-quiet">{h.note}</span>}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          </>
        )}
      </Loaded>
    </>
  );
}

function TakeDown({ date }: { date: string }) {
  const site = useSite();
  const router = useRouter();
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(false);
  const keyFor = useDecisionKey();
  const send = useWrite(
    (reason: string) => {
      const body = { action: 'withdraw' as const, date, note: reason };
      return ask(
        api.POST('/v1/mosques/{mosqueId}/drafts', {
          params: {
            path: { mosqueId: site.mosqueId },
            header: { 'idempotency-key': keyFor(body) },
          },
          body,
        }),
      );
    },
    {
      refresh: [timetableKey(site.mosqueId)],
      done: (draft) => router.push(`${site.base}/drafts/${draft.id}`),
    },
  );
  return (
    <Panel title="Take this day down">
      <p className="mb-3">
        Use this when the live times are wrong and the right ones are not known yet. A second person
        must approve it. Until then, change the paper board and the office message.
      </p>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setMissing(!note.trim());
          if (note.trim()) send.mutate(note.trim());
        }}
      >
        <AreaField
          label="Reason"
          hint="Your colleague reads this before approving."
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          error={missing ? 'Say why these times should come down.' : undefined}
        />
        <Refusal error={send.error} />
        <Submit busy={send.isPending}>Ask to take it down</Submit>
      </form>
    </Panel>
  );
}
