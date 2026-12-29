'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { AUDIENCE_TEXT, EventEditor, KIND_TEXT } from '@/components/staff/event-editor';
import {
  Confirm,
  Empty,
  Loaded,
  More,
  Note,
  PageHead,
  Refusal,
  Submit,
} from '@/components/staff/kit';
import { Seal } from '@/components/staff/seal';
import { useSite } from '@/components/staff/shell';
import { directionOf, NAMES, type Language } from '@/i18n/names';
import { api, ask, useWrite, type Shape } from '@/lib/staff-api';
import { communityKey, staffEventsQuery } from '@/lib/staff-queries';
import { momentText } from '@/lib/staff-time';

type StaffEvent = Shape<'StaffEvent'>;

export default function Events() {
  const site = useSite();
  const events = useInfiniteQuery(staffEventsQuery(site.mosqueId));
  /** The id of the draft that is open, or 'new'. */
  const [writing, setWriting] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const open = (what: string) => {
    setWriting(what);
    setSent(false);
  };
  const done = (saved: boolean) => {
    setWriting(null);
    setSent(saved);
  };
  return (
    <>
      <PageHead
        title="Events"
        action={
          site.may('content:draft') &&
          !writing && (
            <button type="button" className="button button-main" onClick={() => open('new')}>
              Prepare an event
            </button>
          )
        }
      >
        A second person approves each event before visitors see it. An approved event cannot be
        changed. Cancel its dates and prepare a new one.
      </PageHead>
      {sent && (
        <div className="mb-6">
          <Note tone="good">
            Sent for approval. Visitors see nothing until a second person approves it.
          </Note>
        </div>
      )}
      {writing === 'new' && <EventEditor draft={null} onDone={done} />}
      <Loaded query={events}>
        {({ pages }) => {
          const items = pages.flatMap((p) => p.items).filter((e) => e.status !== 'dropped');
          if (!items.length) return <Empty>No events yet.</Empty>;
          return (
            <>
              {items.map((e) =>
                writing === e.id ? (
                  <EventEditor key={e.id} draft={e} onDone={done} />
                ) : (
                  <OneEvent key={e.id} item={e} onEdit={() => open(e.id)} />
                ),
              )}
              <More query={events} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function OneEvent({ item, onEdit }: { item: StaffEvent; onEdit: () => void }) {
  const site = useSite();
  const [now] = useState(Date.now);
  const { event, dates, id, version } = item;
  const path = { mosqueId: site.mosqueId, eventId: id };
  const options = { refresh: [communityKey(site.mosqueId)] };
  const approve = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/events/{eventId}/approval', {
          params: { path },
          body: { version },
        }),
      ),
    options,
  );
  const drop = useWrite(
    () => ask(api.DELETE('/v1/mosques/{mosqueId}/events/{eventId}', { params: { path } })),
    options,
  );
  const waiting = item.status === 'draft';
  const coming = dates.filter((d) => Date.parse(d.endsAt) > now);
  const live = coming.some((d) => !d.cancelled);
  const words = (Object.keys(NAMES) as Language[]).flatMap((l) =>
    event.words[l] ? [[l, event.words[l]] as const] : [],
  );
  const state = waiting
    ? 'Waiting for approval'
    : live
      ? 'Showing'
      : coming.length
        ? 'Cancelled'
        : 'Ended';
  return (
    <article className="mb-6 rounded-md border border-line bg-white p-4 sm:p-5">
      <header className="mb-3 flex flex-wrap items-start gap-x-4 gap-y-1">
        <h2 className="me-auto text-xl">{event.words.en.title}</h2>
        <p className="flex items-center gap-2">
          <Seal
            state={waiting ? 'half' : live ? 'full' : 'gone'}
            className={`size-4 ${waiting || live ? 'text-gold-ink' : 'text-quiet'}`}
          />
          {state}
        </p>
      </header>
      <p className="mb-3 text-[0.93em] text-quiet">
        {KIND_TEXT[event.kind]} · {AUDIENCE_TEXT[event.audience]} · {event.venue}. First written by{' '}
        {item.mine ? 'you' : item.author}.
      </p>
      {words.map(([l, w]) => (
        <div key={l} lang={l} dir={directionOf(l)} className="mb-3">
          {l !== 'en' && <p className="font-semibold">{w.title}</p>}
          <p className="whitespace-pre-line">{w.about}</p>
        </div>
      ))}
      <p className="mb-3">
        <strong>Getting in and taking part:</strong> {event.access}
      </p>
      <p className="mb-3">
        {event.booking
          ? `${event.booking.capacity} places, at most ${event.booking.maxSeats} in one booking. A free place is held for ${holdText(event.booking.offerMinutes)}.`
          : 'Nobody needs to book.'}
      </p>
      <Dates item={item} coming={coming} />
      <Refusal error={approve.error} />
      {waiting && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {site.may('content:approve') && !item.mine && (
            <Submit
              type="button"
              busy={approve.isPending}
              onClick={() => approve.mutate(undefined)}
            >
              Approve this event
            </Submit>
          )}
          {item.mine && (
            <p className="text-quiet">You wrote this, so another person approves it.</p>
          )}
          {site.may('content:draft') && (
            <>
              <button type="button" className="button" onClick={onEdit}>
                Edit
              </button>
              <Confirm
                open="Give it up"
                title="Give this draft up?"
                act="Give it up"
                busy={drop.isPending}
                run={() => drop.mutateAsync(undefined)}
              >
                <p>Visitors never saw it. You would write a new one.</p>
              </Confirm>
            </>
          )}
        </div>
      )}
    </article>
  );
}
const holdText = (minutes: number) =>
  minutes % 60 ? `${minutes} minutes` : `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}`;

function Dates({ item, coming }: { item: StaffEvent; coming: StaffEvent['dates'] }) {
  const site = useSite();
  const may = site.may('content:withdraw') && item.status === 'approved';
  const cancel = useWrite(
    ({ dateId, andLater }: { dateId: string; andLater: boolean }) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/event-dates/{dateId}/cancellation', {
          params: { path: { mosqueId: site.mosqueId, dateId } },
          body: { andLater },
        }),
      ),
    { refresh: [communityKey(site.mosqueId)] },
  );
  if (!coming.length) return null;
  const list = (
    <ul className="divide-y divide-line border-y border-line">
      {coming.map((d, n) => (
        <li key={d.date} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
          <span className={`me-auto ${d.cancelled ? 'line-through' : ''}`}>
            {momentText(d.startsAt)}
          </span>
          {d.cancelled && <span className="font-semibold text-alert">Cancelled</span>}
          {may && d.id && !d.cancelled && (
            <>
              <CancelDate
                label="Cancel this date"
                busy={cancel.isPending}
                run={() => cancel.mutateAsync({ dateId: d.id ?? '', andLater: false })}
              />
              {n < coming.length - 1 && (
                <CancelDate
                  label="Cancel this and later dates"
                  busy={cancel.isPending}
                  run={() => cancel.mutateAsync({ dateId: d.id ?? '', andLater: true })}
                />
              )}
            </>
          )}
        </li>
      ))}
    </ul>
  );
  if (coming.length <= 3) return list;
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">
        {coming.length} coming dates, the next at {momentText(coming[0]?.startsAt ?? '')}
      </summary>
      {list}
    </details>
  );
}
const CancelDate = ({
  label,
  busy,
  run,
}: {
  label: string;
  busy: boolean;
  run: () => Promise<unknown>;
}) => (
  <Confirm open={label} title={`${label}?`} act="Cancel it now" busy={busy} run={run}>
    <p>
      Visitors see at once that it is cancelled. People with a booking who chose messages are told
      between 08:00 and 21:00. Call the others if it is soon. It cannot be undone.
    </p>
  </Confirm>
);
