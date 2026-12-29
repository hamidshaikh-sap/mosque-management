'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ShiftInput } from '@mosque/contracts';
import { ClockField } from '@/components/staff/clock-field';
import {
  AreaField,
  Confirm,
  DateField,
  Empty,
  Loaded,
  More,
  PageHead,
  Panel,
  Refusal,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { timeInput } from '@/lib/day-form';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { communityKey, shiftsQuery } from '@/lib/staff-queries';
import { momentText, spanText } from '@/lib/staff-time';

type StaffShift = Shape<'StaffShift'>;
const STATUS: Record<StaffShift['helpers'][number]['status'], string> = {
  asked: 'Offers to help',
  confirmed: 'Confirmed',
  declined: 'Declined',
  released: 'Freed',
};

export default function Shifts() {
  const site = useSite();
  const shifts = useInfiniteQuery(shiftsQuery(site.mosqueId));
  const [writing, setWriting] = useState(false);
  return (
    <>
      <PageHead
        title="Shifts"
        action={
          !writing && (
            <button type="button" className="button button-main" onClick={() => setWriting(true)}>
              Ask for help
            </button>
          )
        }
      >
        Members offer to help and you confirm them. You see names, never phone numbers.
      </PageHead>
      {writing && <NewShift onDone={() => setWriting(false)} />}
      <Loaded query={shifts}>
        {({ pages }) => {
          const items = pages.flatMap((p) => p.items);
          if (!items.length) return <Empty>No shifts are planned.</Empty>;
          return (
            <>
              {items.map((s) => (
                <OneShift key={s.id} shift={s} />
              ))}
              <More query={shifts} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function OneShift({ shift }: { shift: StaffShift }) {
  const site = useSite();
  const { mosqueId } = site;
  const options = { refresh: [communityKey(mosqueId)] };
  const params = { path: { mosqueId, shiftId: shift.id } };
  const call = useWrite(
    () => ask(api.POST('/v1/mosques/{mosqueId}/shifts/{shiftId}/calls', { params })),
    options,
  );
  const cancel = useWrite(
    () => ask(api.POST('/v1/mosques/{mosqueId}/shifts/{shiftId}/cancellation', { params })),
    options,
  );
  const decide = useWrite(
    ({ helperId, decision }: { helperId: string } & Shape<'HelperDecision'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/shifts/{shiftId}/helpers/{helperId}', {
          params: { path: { ...params.path, helperId } },
          body: { decision },
        }),
      ),
    options,
  );
  const open = !shift.cancelled && Date.parse(shift.startsAt) > Date.now();
  const missing = shift.people - shift.confirmed;
  return (
    <article className="mb-6 rounded-md border border-line bg-white p-4 sm:p-5">
      <header className="mb-2 flex flex-wrap items-start gap-x-4 gap-y-1">
        <h2 className="me-auto text-xl">{shift.role}</h2>
        <p className={missing > 0 && open ? 'font-semibold text-alert' : ''}>
          {shift.cancelled
            ? 'Cancelled'
            : missing > 0
              ? `${missing} more needed`
              : 'Everyone is there'}
        </p>
      </header>
      <p className="mb-3 text-quiet">
        {spanText(shift.startsAt, shift.endsAt)}. Meet: {shift.meet}.
        {shift.needs && ` ${shift.needs}`}
      </p>
      {shift.helpers.length > 0 && (
        <ul className="divide-y divide-line border-y border-line">
          {shift.helpers.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
              <span className="me-auto">
                <strong>{h.name}</strong> <span className="text-quiet">{STATUS[h.status]}</span>
              </span>
              {open && h.status === 'asked' && (
                <>
                  <Submit
                    type="button"
                    busy={decide.isPending}
                    onClick={() => decide.mutate({ helperId: h.id, decision: 'confirm' })}
                  >
                    Confirm<span className="sr-only"> {h.name}</span>
                  </Submit>
                  <button
                    type="button"
                    className="button"
                    aria-disabled={decide.isPending}
                    onClick={() => {
                      if (!decide.isPending) decide.mutate({ helperId: h.id, decision: 'decline' });
                    }}
                  >
                    Decline<span className="sr-only"> {h.name}</span>
                  </button>
                </>
              )}
              {open && h.status === 'confirmed' && (
                <Confirm
                  open={
                    <>
                      Free<span className="sr-only"> {h.name}</span>
                    </>
                  }
                  title={`Free ${h.name} from this shift?`}
                  act="Free them"
                  busy={decide.isPending}
                  run={() => decide.mutateAsync({ helperId: h.id, decision: 'release' })}
                >
                  <p>They no longer have this shift. They are told if they chose messages.</p>
                </Confirm>
              )}
            </li>
          ))}
        </ul>
      )}
      <Refusal error={decide.error ?? call.error} />
      {open && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {missing > 0 && (
            <button
              type="button"
              className="button"
              aria-disabled={call.isPending}
              onClick={() => {
                if (!call.isPending) call.mutate(undefined);
              }}
            >
              Tell people about the gap
            </button>
          )}
          <Confirm
            open="Cancel the shift"
            title="Cancel this shift?"
            act="Cancel it now"
            busy={cancel.isPending}
            run={() => cancel.mutateAsync(undefined)}
          >
            <p>Everyone on it is freed. It cannot be undone.</p>
          </Confirm>
          {shift.calledAt && (
            <p className="text-quiet">People were told at {momentText(shift.calledAt)}.</p>
          )}
        </div>
      )}
    </article>
  );
}

interface Typed {
  role: string;
  needs: string;
  meet: string;
  date: string;
  time: string;
  minutes: string;
  people: string;
}
function NewShift({ onDone }: { onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'ShiftInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/shifts', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [communityKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Typed, Shape<'ShiftInput'>>(
    ShiftInput,
    { role: '', needs: '', meet: '', date: '', time: '', minutes: '120', people: '1' },
    {
      refused: send.error,
      shape: ({ needs, time, minutes, people, ...rest }) => ({
        ...rest,
        needs: needs.trim() || null,
        time: timeInput(time),
        minutes: minutes.trim() ? Number(minutes) : undefined,
        people: people.trim() ? Number(people) : undefined,
      }),
    },
  );
  const { errors } = form.formState;
  const [date, clock] = form.watch(['date', 'time']);
  // A missing time is reported on the box, a wrong one on the part of it that is wrong.
  const time = errors.time as { message?: string; time?: { message?: string } } | undefined;
  return (
    <Panel title="Ask for help">
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="What the helper does"
          maxLength={80}
          {...form.register('role')}
          error={errors.role?.message}
        />
        <AreaField
          label="What they need"
          hint="For example a check, a skill, or being able to lift."
          optional
          maxLength={400}
          {...form.register('needs')}
          error={errors.needs?.message}
        />
        <TextField
          label="Where to meet"
          maxLength={120}
          {...form.register('meet')}
          error={errors.meet?.message}
        />
        <div className="flex flex-wrap gap-x-6">
          <DateField
            label="Date"
            chosen={date}
            {...form.register('date')}
            error={errors.date?.message}
          />
          <div>
            <ClockField
              form={form}
              name="time"
              date={date}
              value={clock}
              label="Starts at (UK time)"
              error={time?.message ?? time?.time?.message}
            />
          </div>
          <TextField
            label="Length in minutes"
            inputMode="numeric"
            {...form.register('minutes')}
            error={errors.minutes?.message}
          />
          <TextField
            label="How many people"
            inputMode="numeric"
            {...form.register('people')}
            error={errors.people?.message}
          />
        </div>
        <Refusal error={send.error} />
        <div className="mt-3 flex flex-wrap gap-3">
          <Submit busy={send.isPending}>Ask for help</Submit>
          <button type="button" className="button" onClick={onDone}>
            Cancel
          </button>
        </div>
      </form>
    </Panel>
  );
}
