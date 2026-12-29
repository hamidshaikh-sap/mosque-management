'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { communityRoutes } from '@mosque/contracts';
import {
  CheckField,
  Confirm,
  Empty,
  Loaded,
  More,
  Note,
  PageHead,
  Panel,
  Refusal,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, Refused, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { bookingsQuery, communityKey } from '@/lib/staff-queries';
import { momentText, spanText } from '@/lib/staff-time';

type StaffBooking = Shape<'StaffBooking'>;
type EventDate = Shape<'EventDate'>;
const STATUS: Record<StaffBooking['status'], string> = {
  booked: 'Has a place',
  offered: 'Place held',
  waiting: 'Waiting',
  cancelled: 'Cancelled',
  lapsed: 'Did not take the place',
};

export default function DateBookings() {
  const site = useSite();
  const { dateId } = useParams<{ dateId: string }>();
  const list = useInfiniteQuery(bookingsQuery(site.mosqueId, dateId));
  return (
    <Loaded query={list}>
      {({ pages }) => {
        const [first] = pages;
        if (!first) return null;
        const { date } = first;
        const items = pages.flatMap((p) => p.items);
        const active = items.filter((b) => b.status !== 'cancelled' && b.status !== 'lapsed');
        const open = !date.cancelled && Date.parse(date.startsAt) > Date.now();
        return (
          <>
            <PageHead title={date.title}>
              {spanText(date.startsAt, date.endsAt)}, {date.venue}.{' '}
              {date.cancelled
                ? 'Cancelled.'
                : date.booking &&
                  `${date.booking.left} of ${date.booking.capacity} places left, ${date.booking.waiting} waiting.`}{' '}
              <Link href={`${site.base}/bookings`}>All dates</Link>
            </PageHead>
            {open && date.booking && <CounterForm date={date} />}
            <Panel title="Who is coming">
              {!active.length && <Empty>Nobody has booked yet.</Empty>}
              <ol className="divide-y divide-line">
                {active.map((b) => (
                  <OneBooking key={b.id} booking={b} open={open} />
                ))}
              </ol>
              <More query={list} />
            </Panel>
            {items.length > active.length && (
              <details className="mb-6">
                <summary className="min-h-11 cursor-pointer py-2">
                  {items.length - active.length} cancelled or not taken
                </summary>
                <ul className="divide-y divide-line border-y border-line">
                  {items
                    .filter((b) => !active.includes(b))
                    .map((b) => (
                      <li key={b.id} className="py-2">
                        {b.name}, {STATUS[b.status].toLowerCase()}
                      </li>
                    ))}
                </ul>
              </details>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

function OneBooking({ booking, open }: { booking: StaffBooking; open: boolean }) {
  const site = useSite();
  const params = { path: { mosqueId: site.mosqueId, bookingId: booking.id } };
  const options = { refresh: [communityKey(site.mosqueId)] };
  const accept = useWrite(
    () => ask(api.POST('/v1/mosques/{mosqueId}/bookings/{bookingId}/acceptance', { params })),
    options,
  );
  const cancel = useWrite(
    () => ask(api.POST('/v1/mosques/{mosqueId}/bookings/{bookingId}/cancellation', { params })),
    options,
  );
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="me-auto">
          <strong>{booking.name}</strong>, {booking.seats}{' '}
          {booking.seats === 1 ? 'place' : 'places'}
          <span className="block text-[0.93em] text-quiet">
            {STATUS[booking.status]}
            {booking.offerEndsAt && ` until ${momentText(booking.offerEndsAt)}`}
            {booking.atCounter && ', booked by the office'}
            {booking.phone && `, ${booking.phone}`}
          </span>
        </p>
        {open && booking.status === 'offered' && (
          <Submit type="button" busy={accept.isPending} onClick={() => accept.mutate(undefined)}>
            They take it
          </Submit>
        )}
        {open && (
          <Confirm
            open={
              <>
                Cancel<span className="sr-only"> the booking of {booking.name}</span>
              </>
            }
            title={`Cancel for ${booking.name}?`}
            act="Cancel the booking"
            busy={cancel.isPending}
            run={() => cancel.mutateAsync(undefined)}
          >
            <p>Do this only when the person asked for it. The place goes to the next person.</p>
          </Confirm>
        )}
      </div>
      <Refusal error={accept.error} />
    </li>
  );
}

const CounterBooking = communityRoutes.bookAtCounter.body;
interface Typed {
  name: string;
  phone: string;
  seats: string;
  queue: boolean;
}
const EMPTY: Typed = { name: '', phone: '', seats: '1', queue: false };
function CounterForm({ date }: { date: EventDate }) {
  const site = useSite();
  const keyFor = useDecisionKey();
  const [made, setMade] = useState<StaffBooking | null>(null);
  // Two people can share a name and a number of places, so each success starts a new decision.
  const [count, setCount] = useState(0);
  const book = useWrite(
    (body: Shape<'CounterBooking'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/event-dates/{dateId}/bookings', {
          params: {
            path: { mosqueId: site.mosqueId, dateId: date.id },
            header: { 'idempotency-key': keyFor([count, body]) },
          },
          body,
        }),
      ),
    {
      refresh: [communityKey(site.mosqueId)],
      done: (b) => {
        setMade(b);
        setCount(count + 1);
        form.reset(EMPTY);
      },
    },
  );
  const form = useStaffForm<Typed, Shape<'CounterBooking'>>(CounterBooking, EMPTY, {
    refused: book.error,
    shape: ({ seats, phone, ...rest }) => ({
      ...rest,
      phone: phone.trim() || null,
      seats: seats.trim() ? Number(seats) : undefined,
    }),
  });
  const { errors } = form.formState;
  const full = book.error instanceof Refused && book.error.code === 'full';
  const none = date.booking?.left === 0;
  return (
    <Panel title="Book for someone">
      <form
        noValidate
        onSubmit={(e) => {
          setMade(null);
          void form.handleSubmit((b) => book.mutate(b))(e);
        }}
      >
        <div className="flex flex-wrap gap-x-6">
          <TextField
            label="Name to call out"
            hint="A first name is enough."
            maxLength={120}
            {...form.register('name')}
            error={errors.name?.message}
          />
          <TextField
            label="Phone"
            hint="Only to tell them about a free place or a change."
            type="tel"
            optional
            {...form.register('phone')}
            error={errors.phone?.message}
          />
          <TextField
            label="Places"
            hint={`At most ${date.booking?.maxSeats ?? 1}.`}
            inputMode="numeric"
            {...form.register('seats')}
            error={errors.seats?.message}
          />
        </div>
        {(none || full) && (
          <CheckField
            label="Put them on the waiting list"
            hint="There is not enough room now. The office calls them when a place is free."
            {...form.register('queue')}
          />
        )}
        <Refusal error={book.error} />
        {made && (
          <Note tone="good">
            {made.name}: {STATUS[made.status].toLowerCase()}.
          </Note>
        )}
        <div className="mt-3">
          <Submit busy={book.isPending}>Book</Submit>
        </div>
      </form>
    </Panel>
  );
}
