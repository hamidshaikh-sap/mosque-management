'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ClosureInput, RoomBookingInput, RoomUpdate } from '@mosque/contracts';
import { WhenFields } from '@/components/staff/clock-field';
import {
  AreaField,
  Buttons,
  CheckField,
  Confirm,
  Empty,
  Loaded,
  More,
  PageHead,
  Panel,
  Refusal,
  SelectField,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { timeInput } from '@/lib/day-form';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { operationsKey, roomBookingsQuery, roomsQuery } from '@/lib/staff-queries';
import { momentText, spanText } from '@/lib/staff-time';

type Room = Shape<'StaffRoom'>;
type Booking = Shape<'RoomBooking'>;

export default function Rooms() {
  const site = useSite();
  const manage = site.may('facilities:manage');
  const rooms = useInfiniteQuery(roomsQuery(site.mosqueId));
  const bookings = useInfiniteQuery(roomBookingsQuery(site.mosqueId, false));
  const clashes = useInfiniteQuery(roomBookingsQuery(site.mosqueId, true));
  const [writing, setWriting] = useState<'ask' | 'add' | null>(null);
  const all = rooms.data?.pages.flatMap((p) => p.items) ?? [];
  const affected = clashes.data?.pages.flatMap((p) => p.items) ?? [];
  const usable = all.filter((r) => r.inUse);
  const done = () => setWriting(null);
  return (
    <>
      <PageHead
        title="Rooms"
        action={
          !writing && (
            <div className="flex flex-wrap gap-3">
              {usable.length > 0 && (
                <button
                  type="button"
                  className="button button-main"
                  onClick={() => setWriting('ask')}
                >
                  Ask for a room
                </button>
              )}
              {manage && (
                <button type="button" className="button" onClick={() => setWriting('add')}>
                  Add a room
                </button>
              )}
            </div>
          )
        }
      >
        A request holds the room at once. The caretaker then approves or declines it.
      </PageHead>
      {writing === 'ask' && <AskForRoom rooms={usable} onDone={done} />}
      {writing === 'add' && <RoomForm title="Add a room" onDone={done} />}
      {affected.length > 0 && (
        <Panel tone="alert" title="These bookings need another room or time">
          <p>
            The room is closed then. Tell whoever asked, and cancel the booking once it is moved.
          </p>
          <ul className="mt-3 divide-y divide-line border-t border-line">
            {affected.map((b) => (
              <OneBooking key={b.id} booking={b} manage={manage} />
            ))}
          </ul>
          <More query={clashes} />
        </Panel>
      )}
      <Panel title="Coming bookings">
        <Loaded query={bookings}>
          {({ pages }) => {
            const items = pages.flatMap((p) => p.items);
            if (!items.length) return <Empty>No room is booked.</Empty>;
            return (
              <>
                <ul className="divide-y divide-line border-y border-line">
                  {items.map((b) => (
                    <OneBooking key={b.id} booking={b} manage={manage} />
                  ))}
                </ul>
                <More query={bookings} />
              </>
            );
          }}
        </Loaded>
      </Panel>
      <h2 className="mb-3 text-xl">Every room</h2>
      <Loaded query={rooms}>
        {() =>
          all.length ? (
            <>
              {all.map((r) => (
                <OneRoom key={r.id} room={r} manage={manage} />
              ))}
              <More query={rooms} />
            </>
          ) : (
            <Empty>
              {manage
                ? 'No rooms are listed. Add the first one.'
                : 'No rooms are listed. Ask the caretaker to add them.'}
            </Empty>
          )
        }
      </Loaded>
    </>
  );
}

const STATUS: Record<Booking['status'], string> = {
  asked: 'Waiting for the caretaker',
  approved: 'Approved',
  declined: 'Declined',
  cancelled: 'Cancelled',
};
function OneBooking({ booking, manage }: { booking: Booking; manage: boolean }) {
  const { mosqueId } = useSite();
  const params = { path: { mosqueId, bookingId: booking.id } };
  const refresh = [operationsKey(mosqueId)];
  const decide = useWrite(
    (decision: Shape<'RoomDecision'>['decision']) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/room-bookings/{bookingId}/decision', {
          params,
          body: { decision },
        }),
      ),
    { refresh },
  );
  const giveUp = useWrite(
    () =>
      ask(api.POST('/v1/mosques/{mosqueId}/room-bookings/{bookingId}/cancellation', { params })),
    { refresh },
  );
  const { room, purpose, startsAt, endsAt, status, askedBy, mine, closed } = booking;
  const named = <span className="sr-only"> {purpose}</span>;
  const asked = status === 'asked';
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <p className="me-auto">
          <strong>{room.name}</strong>: {purpose}
          <span className="block text-quiet">
            {spanText(startsAt, endsAt)}. {STATUS[status]}. Asked by {mine ? 'you' : askedBy}.
          </span>
          {closed && <span className="block font-semibold text-alert">Room closed: {closed}</span>}
        </p>
        {manage && asked && (
          <>
            <Submit type="button" busy={decide.isPending} onClick={() => decide.mutate('approve')}>
              Approve{named}
            </Submit>
            <button
              type="button"
              className="button"
              aria-disabled={decide.isPending}
              onClick={() => {
                if (!decide.isPending) decide.mutate('decline');
              }}
            >
              Decline{named}
            </button>
          </>
        )}
        {(mine || (manage && status === 'approved')) && (
          <Confirm
            open={<>Cancel{named}</>}
            title={`Cancel “${purpose}”?`}
            act="Cancel it now"
            busy={giveUp.isPending || decide.isPending}
            run={() => (mine ? giveUp.mutateAsync(undefined) : decide.mutateAsync('cancel'))}
          >
            <p>Someone else can book this time at once. Tell the people who expect to use it.</p>
          </Confirm>
        )}
      </div>
      <Refusal error={decide.error} />
    </li>
  );
}

function OneRoom({ room, manage }: { room: Room; manage: boolean }) {
  const [open, setOpen] = useState<'change' | 'close' | null>(null);
  const done = () => setOpen(null);
  const { name, holds, notes, inUse, closures, clashes } = room;
  if (open === 'change') return <RoomForm title={`Change ${name}`} room={room} onDone={done} />;
  if (open === 'close') return <CloseRoom room={room} onDone={done} />;
  return (
    <article className="mb-4 rounded-md border border-line bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="me-auto">
          <h3 className="text-lg">{name}</h3>
          <p className="text-quiet">
            {inUse ? '' : 'Not in use. '}
            {holds === null ? 'Nobody has checked how many people it holds.' : `Holds ${holds}.`}
            {notes && ` ${notes}`}
          </p>
        </div>
        {manage && (
          <>
            <button type="button" className="button" onClick={() => setOpen('change')}>
              Change<span className="sr-only"> {name}</span>
            </button>
            <button type="button" className="button" onClick={() => setOpen('close')}>
              Close for a time<span className="sr-only">: {name}</span>
            </button>
          </>
        )}
      </div>
      {closures.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-t border-line">
          {closures.map((c) => (
            <Closure key={c.id} room={room} closure={c} manage={manage} />
          ))}
        </ul>
      )}
      {clashes > 0 && (
        <p className="mt-2 font-semibold text-alert">
          {clashes === 1 ? '1 booking falls' : `${clashes} bookings fall`} in a closure.
        </p>
      )}
    </article>
  );
}

function Closure({
  room,
  closure,
  manage,
}: {
  room: Room;
  closure: Room['closures'][number];
  manage: boolean;
}) {
  const { mosqueId } = useSite();
  const { id, from, until, reason, by } = closure;
  const end = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/rooms/{roomId}/closures/{closureId}/end', {
          params: { path: { mosqueId, roomId: room.id, closureId: id } },
        }),
      ),
    { refresh: [operationsKey(mosqueId)] },
  );
  const begun = Date.parse(from) <= Date.now();
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
      <p className="me-auto">
        <strong>{begun ? 'Closed now' : `Closes ${momentText(from)}`}</strong>,{' '}
        {until ? `until ${momentText(until)}` : 'until somebody opens it'}. {reason}{' '}
        <span className="text-quiet">({by})</span>
      </p>
      {manage && (
        <Confirm
          open={
            <>
              {begun ? 'Open it again' : 'Drop this closure'}
              <span className="sr-only">: {room.name}</span>
            </>
          }
          title={begun ? `Open ${room.name} now?` : `Keep ${room.name} open?`}
          act={begun ? 'Open it now' : 'Drop the closure'}
          busy={end.isPending}
          run={() => end.mutateAsync(undefined)}
        >
          <p>People can book it from then on. Check first that it is safe to use.</p>
        </Confirm>
      )}
    </li>
  );
}

interface RoomTyped {
  name: string;
  holds: string;
  notes: string;
  inUse: boolean;
}
function RoomForm({ title, room, onDone }: { title: string; room?: Room; onDone: () => void }) {
  const { mosqueId } = useSite();
  const send = useWrite(
    ({ inUse, ...body }: Shape<'RoomUpdate'>) =>
      ask(
        room
          ? api.PUT('/v1/mosques/{mosqueId}/rooms/{roomId}', {
              params: { path: { mosqueId, roomId: room.id } },
              body: { ...body, inUse },
            })
          : api.POST('/v1/mosques/{mosqueId}/rooms', { params: { path: { mosqueId } }, body }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<RoomTyped, Shape<'RoomUpdate'>>(
    RoomUpdate,
    {
      name: room?.name ?? '',
      holds: room?.holds?.toString() ?? '',
      notes: room?.notes ?? '',
      inUse: room?.inUse ?? true,
    },
    {
      refused: send.error,
      shape: ({ holds, notes, ...rest }) => ({
        ...rest,
        holds: holds.trim() ? Number(holds) : null,
        notes: notes.trim() || null,
      }),
    },
  );
  const { errors } = form.formState;
  return (
    <Panel title={title}>
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="Name"
          maxLength={80}
          {...form.register('name')}
          error={errors.name?.message}
        />
        <TextField
          label="How many people it holds"
          hint="Leave it empty if nobody has checked the safe number."
          optional
          inputMode="numeric"
          {...form.register('holds')}
          error={errors.holds?.message}
        />
        <AreaField
          label="What people should know"
          hint="For example step-free access, a key, or no shoes."
          optional
          maxLength={400}
          {...form.register('notes')}
          error={errors.notes?.message}
        />
        {room && (
          <CheckField
            label="In use"
            hint="Untick this when nobody may book the room any more. Its old bookings stay."
            {...form.register('inUse')}
          />
        )}
        <Buttons act={room ? 'Save' : 'Add the room'} send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}

interface ClosureTyped {
  from: { date: string; time: string };
  until: { date: string; time: string };
  reason: string;
}
const moment = ({ date, time }: ClosureTyped['from']) => ({ date, time: timeInput(time) });
function CloseRoom({ room, onDone }: { room: Room; onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'ClosureInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/rooms/{roomId}/closures', {
          params: {
            path: { mosqueId, roomId: room.id },
            header: { 'idempotency-key': keyFor(body) },
          },
          body,
        }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<ClosureTyped, Shape<'ClosureInput'>>(
    ClosureInput,
    { from: { date: '', time: '' }, until: { date: '', time: '' }, reason: '' },
    {
      refused: send.error,
      shape: ({ from, until, reason }) => ({
        from: moment(from),
        until: until.date || until.time.trim() ? moment(until) : null,
        reason,
      }),
    },
  );
  return (
    <Panel title={`Close ${room.name} for a time`}>
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <p className="mb-4">
          Bookings already there stay, and this page marks each one so that you can move it.
        </p>
        <div className="flex flex-wrap gap-x-6">
          <WhenFields form={form} at="from." dateLabel="Closed from" timeLabel="Time (UK)" />
        </div>
        <div className="flex flex-wrap gap-x-6">
          <WhenFields
            form={form}
            at="until."
            dateLabel="Open again on"
            timeLabel="Time (UK)"
            optional
          />
        </div>
        <p className="-mt-2 mb-4 text-[0.93em] text-quiet">
          Leave both empty if nobody knows yet when it opens.
        </p>
        <TextField
          label="Reason"
          hint="Everyone who books rooms sees this."
          maxLength={200}
          {...form.register('reason')}
          error={form.formState.errors.reason?.message}
        />
        <Buttons act="Close the room" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}

interface AskTyped {
  roomId: string;
  purpose: string;
  date: string;
  time: string;
  minutes: string;
}
function AskForRoom({ rooms, onDone }: { rooms: Room[]; onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'RoomBookingInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/room-bookings', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<AskTyped, Shape<'RoomBookingInput'>>(
    RoomBookingInput,
    { roomId: '', purpose: '', date: '', time: '', minutes: '60' },
    {
      refused: send.error,
      shape: ({ time, minutes, ...rest }) => ({
        ...rest,
        time: timeInput(time),
        minutes: minutes.trim() ? Number(minutes) : undefined,
      }),
    },
  );
  const { errors } = form.formState;
  return (
    <Panel title="Ask for a room">
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <SelectField label="Room" {...form.register('roomId')} error={errors.roomId?.message}>
          <option value="">Choose…</option>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
              {r.holds !== null && ` (holds ${r.holds})`}
            </option>
          ))}
        </SelectField>
        <TextField
          label="What it is for"
          hint="Other staff see this. Do not write anything private."
          maxLength={120}
          {...form.register('purpose')}
          error={errors.purpose?.message}
        />
        <div className="flex flex-wrap gap-x-6">
          <WhenFields form={form} />
          <TextField
            label="Length in minutes"
            hint="Include the time to prepare and tidy up."
            inputMode="numeric"
            {...form.register('minutes')}
            error={errors.minutes?.message}
          />
        </div>
        <Buttons act="Ask for the room" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}
