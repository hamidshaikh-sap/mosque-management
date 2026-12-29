'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DayCompare, SourceCompare } from '@/components/staff/day-compare';
import {
  AreaField,
  Confirm,
  Loaded,
  Note,
  PageHead,
  Panel,
  Refusal,
  Submit,
} from '@/components/staff/kit';
import { Seal } from '@/components/staff/seal';
import { useSite } from '@/components/staff/shell';
import { api, ask, Refused, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { dayQuery, draftQuery, draftsQuery, timetableKey } from '@/lib/staff-queries';
import { dateText, momentText } from '@/lib/staff-time';

type Draft = Shape<'Draft'>;
type Live = Shape<'StaffDay'> & { etag: string };

export default function Review() {
  const { draftId } = useParams<{ draftId: string }>();
  const site = useSite();
  const draft = useQuery(draftQuery(site.mosqueId, draftId));
  const live = useQuery({
    ...dayQuery(site.mosqueId, draft.data?.date ?? ''),
    enabled: draft.data !== undefined,
  });
  return (
    <Loaded query={draft}>
      {(d) => (
        <>
          <PageHead title={dateText(d.date)}>
            <Link href={`${site.base}/timetable/${d.date}`}>See this day</Link>
          </PageHead>
          <Loaded query={live}>{(now) => <Decision key={draftId} draft={d} live={now} />}</Loaded>
        </>
      )}
    </Loaded>
  );
}

function Decision({ draft, live }: { draft: Draft; live: Live }) {
  const site = useSite();
  const open = draft.status === 'submitted';
  const taking = draft.action === 'withdraw';
  const changes = draft.changes.length;
  return (
    <>
      <Steps draft={draft} />
      {open && !draft.upToDate && (
        <div className="mb-6">
          <Note tone="alert">
            The live times changed after this draft was written, so it cannot be approved. Ask{' '}
            {draft.mine
              ? 'yourself for a new one: start again from this day'
              : `${draft.author} for a new one`}
            .
          </Note>
        </div>
      )}
      <Panel
        title={
          taking
            ? 'Take this day down'
            : !open
              ? 'Times in this draft'
              : live.day
                ? `${changes} ${changes === 1 ? 'change' : 'changes'} to the live times`
                : 'First times for this day'
        }
      >
        {taking ? (
          <>
            <p className="mb-4">
              Visitors and hall screens will stop showing these times. They will see the office
              number instead.
            </p>
            {live.day && open && <DayCompare day={live.day} live={null} compared={false} />}
          </>
        ) : (
          draft.day && (
            <DayCompare day={draft.day} live={live.day} compared={open && live.day !== null} />
          )
        )}
        {draft.source && (
          <SourceCompare source={draft.source} changes={open ? draft.changes : []} />
        )}
        {draft.note && (
          <p className="mt-2">
            <strong>Note from {draft.mine ? 'you' : draft.author}:</strong> {draft.note}
          </p>
        )}
      </Panel>
      {draft.issues.length > 0 && (
        <div className="mb-6">
          <Note>
            <p className="font-semibold">Check these points:</p>
            <ul className="list-disc ps-5">
              {draft.issues.map((i) => (
                <li key={i.path + i.code}>{i.message}</li>
              ))}
            </ul>
          </Note>
        </div>
      )}
      {open && draft.mine && <Mine draft={draft} />}
      {open && !draft.mine && site.may('timetable:approve') && <Decide draft={draft} live={live} />}
      {open && !draft.mine && !site.may('timetable:approve') && (
        <p className="text-quiet">Someone who may approve times will decide.</p>
      )}
      {draft.status === 'rejected' && draft.mine && site.may('timetable:draft') && !taking && (
        <Link
          className="button button-main"
          href={`${site.base}/timetable/${draft.date}/edit?from=${draft.id}`}
        >
          Correct it and send again
        </Link>
      )}
    </>
  );
}

/** Two people, two squares, one star. */
function Steps({ draft }: { draft: Draft }) {
  const second = {
    submitted: 'Waiting for a second person',
    published: 'Approved, and live',
    rejected: 'Sent back',
    superseded: 'Replaced or taken back',
  }[draft.status];
  return (
    <ol className="mb-6 flex flex-wrap gap-x-8 gap-y-2">
      <li className="flex items-center gap-3">
        <Seal state="half" className="size-6 text-gold-ink" />
        <span>
          Prepared by {draft.mine ? 'you' : draft.author}
          <span className="block text-[0.93em] text-quiet">{momentText(draft.createdAt)}</span>
        </span>
      </li>
      <li className="flex items-center gap-3">
        <Seal
          state={
            draft.status === 'published' ? 'full' : draft.status === 'submitted' ? 'empty' : 'gone'
          }
          className={`size-6 ${draft.status === 'published' ? 'text-gold-ink' : draft.status === 'submitted' ? 'text-quiet' : 'text-alert'}`}
        />
        <span>
          {second}
          {draft.rejection && <span className="block text-quiet">{draft.rejection}</span>}
        </span>
      </li>
    </ol>
  );
}

function Mine({ draft }: { draft: Draft }) {
  const site = useSite();
  const router = useRouter();
  const back = useWrite(
    () =>
      ask(
        api.DELETE('/v1/mosques/{mosqueId}/drafts/{draftId}', {
          params: { path: { mosqueId: site.mosqueId, draftId: draft.id } },
        }),
      ),
    {
      refresh: [timetableKey(site.mosqueId)],
      done: () => router.push(`${site.base}/timetable/${draft.date}`),
    },
  );
  return (
    <Panel title="You prepared this">
      <p className="mb-3">
        A different person must approve it. Ask a colleague to open the timetable. You can take it
        back until then.
      </p>
      <Confirm
        open="Take it back"
        title="Take this draft back?"
        act="Take it back"
        busy={back.isPending}
        run={() => back.mutateAsync(undefined)}
      >
        <p>Your colleague will no longer see it. The live times stay as they are.</p>
      </Confirm>
    </Panel>
  );
}

function Decide({ draft, live }: { draft: Draft; live: Live }) {
  const site = useSite();
  const router = useRouter();
  const client = useQueryClient();
  const keyFor = useDecisionKey();
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const refresh = [timetableKey(site.mosqueId)];

  /** The next draft that this person may decide, so a month can be reviewed without searching. */
  const goOn = async () => {
    const list = await client.fetchInfiniteQuery({
      ...draftsQuery(site.mosqueId, 'submitted'),
      staleTime: 0,
    });
    const next = list.pages
      .flatMap((p) => p.items)
      .filter((d) => !d.mine && d.id !== draft.id)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    router.push(next ? `${site.base}/drafts/${next.id}` : `${site.base}/timetable/${draft.date}`);
  };
  const approve = useWrite(
    () => {
      const body = { draftId: draft.id };
      return ask(
        api.PUT('/v1/mosques/{mosqueId}/days/{date}', {
          params: {
            path: { mosqueId: site.mosqueId, date: draft.date },
            header: { 'idempotency-key': keyFor([body, live.etag]), 'if-match': live.etag },
          },
          body,
        }),
      );
    },
    { refresh, done: () => void goOn() },
  );
  const reject = useWrite(
    (text: string) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/drafts/{draftId}/rejection', {
          params: { path: { mosqueId: site.mosqueId, draftId: draft.id } },
          body: { reason: text },
        }),
      ),
    { refresh, done: () => void goOn() },
  );
  const stale = approve.error instanceof Refused && approve.error.code === 'stale';
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel title={draft.action === 'withdraw' ? 'Approve taking it down' : 'Approve'}>
        <p className="mb-3">
          {draft.action === 'withdraw'
            ? 'Phones and hall screens clear within a minute.'
            : 'You compared every time with the source. Phones and hall screens change within a minute.'}
        </p>
        <Refusal error={approve.error} />
        <div className="mt-3">
          {stale ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                approve.reset();
                void client.invalidateQueries({ queryKey: timetableKey(site.mosqueId) });
              }}
            >
              Show the current times
            </button>
          ) : (
            <Submit
              type="button"
              busy={approve.isPending || approve.isSuccess}
              disabled={!draft.upToDate}
              onClick={() => approve.mutate(undefined)}
            >
              {draft.action === 'withdraw' ? 'Take this day down' : 'Approve and make it live'}
            </Submit>
          )}
        </div>
      </Panel>
      <Panel title="Send it back">
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setMissing(!reason.trim());
            if (reason.trim()) reject.mutate(reason.trim());
          }}
        >
          <AreaField
            label="What needs correcting"
            hint={`${draft.author} reads this.`}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            error={missing ? 'Say what needs correcting.' : undefined}
          />
          <Refusal error={reject.error} />
          <button type="submit" className="button button-danger" aria-disabled={reject.isPending}>
            {reject.isPending ? 'Working…' : 'Send it back'}
          </button>
        </form>
      </Panel>
    </div>
  );
}
