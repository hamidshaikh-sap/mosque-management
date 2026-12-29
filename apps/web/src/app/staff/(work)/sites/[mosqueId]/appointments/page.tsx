'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { AppointmentTimesInput, CounterAppointment } from '@mosque/contracts';
import { APPOINTMENT_KINDS } from '@mosque/domain';
import { WhenFields } from '@/components/staff/clock-field';
import {
  Buttons,
  Confirm,
  Empty,
  Loaded,
  More,
  PageHead,
  Panel,
  SelectField,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { timeInput } from '@/lib/day-form';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { operationsKey, timesQuery } from '@/lib/staff-queries';
import { spanText } from '@/lib/staff-time';

type Time = Shape<'StaffTime'>;
const KIND: Record<Time['kind'], string> = {
  nikah: 'Planning a nikah',
  imam: 'Speaking with the imam',
  visit: 'Visiting the mosque',
};

export default function Appointments() {
  const site = useSite();
  const times = useInfiniteQuery(timesQuery(site.mosqueId));
  const [writing, setWriting] = useState(false);
  return (
    <>
      <PageHead
        title="Appointments"
        action={
          !writing && (
            <button type="button" className="button button-main" onClick={() => setWriting(true)}>
              Offer times
            </button>
          )
        }
      >
        Nobody is asked why they come. Funerals are never booked here: families call the urgent
        number
        {site.may('site:profile') && (
          <>
            {' '}
            in the <Link href={`${site.base}/details`}>mosque details</Link>
          </>
        )}
        .
      </PageHead>
      {writing && <Offer onDone={() => setWriting(false)} />}
      <Loaded query={times}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return <Empty>No times are offered. Offer some, and members can choose one.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line rounded-md border border-line bg-white">
                {all.map((time) => (
                  <OneTime key={time.id} time={time} />
                ))}
              </ul>
              <More query={times} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function OneTime({ time }: { time: Time }) {
  const { mosqueId } = useSite();
  const [giving, setGiving] = useState(false);
  const refresh = [operationsKey(mosqueId)];
  const when = spanText(time.startsAt, time.endsAt);
  const withdraw = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/appointment-times/{timeId}/withdrawal', {
          params: { path: { mosqueId, timeId: time.id } },
        }),
      ),
    { refresh },
  );
  const cancel = useWrite(
    (appointmentId: string) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/appointments/{appointmentId}/cancellation', {
          params: { path: { mosqueId, appointmentId } },
        }),
      ),
    { refresh },
  );
  const free = !time.withdrawn && !time.visitors.length;
  const named = <span className="sr-only">: {when}</span>;
  return (
    <li className="p-4 sm:px-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="me-auto">
          <h2 className="text-lg">{when}</h2>
          <p className="text-quiet">
            {KIND[time.kind]} · {time.place}
          </p>
          {free && <p>Free</p>}
          {time.withdrawn && (
            <p className="font-semibold text-alert">
              Withdrawn. Call whoever had it, unless they answered a message.
            </p>
          )}
          {time.visitors.map((v) => (
            <p key={v.id}>
              <strong>{v.name}</strong>, {v.people === 1 ? '1 person' : `${v.people} people`}
              {v.phone ? (
                <>
                  {' · '}
                  <a href={`tel:${v.phone.replace(/[^\d+]/g, '')}`} className="whitespace-nowrap">
                    {v.phone}
                  </a>
                </>
              ) : (
                <span className="text-quiet"> · no phone number</span>
              )}
            </p>
          ))}
        </div>
        {free && !giving && (
          <button type="button" className="button" onClick={() => setGiving(true)}>
            Give it to someone{named}
          </button>
        )}
        {!time.withdrawn &&
          time.visitors.map((v) => (
            <Confirm
              key={v.id}
              open={
                <>
                  They cancelled<span className="sr-only">: {v.name}</span>
                </>
              }
              title={`Cancel for ${v.name}?`}
              act="Cancel it now"
              busy={cancel.isPending}
              run={() => cancel.mutateAsync(v.id)}
            >
              <p>Use this when they asked you to. The time is free again at once.</p>
            </Confirm>
          ))}
        {!time.withdrawn && (
          <Confirm
            open={<>Withdraw{named}</>}
            title="Withdraw this time?"
            act="Withdraw it now"
            busy={withdraw.isPending}
            run={() => withdraw.mutateAsync(undefined)}
          >
            <p>
              {free
                ? 'Nobody can choose it any more.'
                : 'Whoever has it loses it. They get a message only if they chose messages, so call them too.'}
            </p>
          </Confirm>
        )}
      </div>
      {giving && (
        <div className="mt-4">
          <Give time={time} when={when} onDone={() => setGiving(false)} />
        </div>
      )}
    </li>
  );
}

const count = (typed: string) => (typed.trim() ? Number(typed) : undefined);

function Give({ time, when, onDone }: { time: Time; when: string; onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'CounterAppointment'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/appointment-times/{timeId}/appointments', {
          params: {
            path: { mosqueId, timeId: time.id },
            header: { 'idempotency-key': keyFor(body) },
          },
          body,
        }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<
    { name: string; phone: string; people: string },
    Shape<'CounterAppointment'>
  >(
    CounterAppointment,
    { name: '', phone: '', people: '1' },
    {
      refused: send.error,
      shape: ({ name, phone, people }) => ({
        name,
        phone: phone.trim() || null,
        people: count(people),
      }),
    },
  );
  const { errors } = form.formState;
  return (
    <Panel title={`Give away ${when}`}>
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="Name"
          hint="Only the name. Do not write why they come."
          maxLength={120}
          {...form.register('name')}
          error={errors.name?.message}
        />
        <TextField
          type="tel"
          label="Phone"
          optional
          hint="Without it you cannot tell them about a change."
          {...form.register('phone')}
          error={errors.phone?.message}
        />
        <TextField
          label="How many people come"
          inputMode="numeric"
          {...form.register('people')}
          error={errors.people?.message}
        />
        <Buttons act="Give the time" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}

interface Typed {
  kind: string;
  place: string;
  date: string;
  time: string;
  minutes: string;
  count: string;
}
function Offer({ onDone }: { onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'AppointmentTimesInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/appointment-times', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Typed, Shape<'AppointmentTimesInput'>>(
    AppointmentTimesInput,
    { kind: '', place: '', date: '', time: '', minutes: '20', count: '1' },
    {
      refused: send.error,
      shape: ({ time, minutes, count: many, ...rest }) => ({
        ...rest,
        time: timeInput(time),
        minutes: count(minutes),
        count: count(many),
      }),
    },
  );
  const { errors } = form.formState;
  return (
    <Panel title="Offer times">
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <SelectField label="What for" {...form.register('kind')} error={errors.kind?.message}>
          <option value="">Choose…</option>
          {APPOINTMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND[k]}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Where"
          hint="Visitors see this. Say which door if it is not the main one."
          maxLength={120}
          {...form.register('place')}
          error={errors.place?.message}
        />
        <div className="flex flex-wrap gap-x-6">
          <WhenFields form={form} timeLabel="First one starts at (UK time)" />
          <TextField
            label="Minutes for each"
            inputMode="numeric"
            {...form.register('minutes')}
            error={errors.minutes?.message}
          />
          <TextField
            label="How many, one after the other"
            inputMode="numeric"
            {...form.register('count')}
            error={errors.count?.message}
          />
        </div>
        <Buttons act="Offer the times" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}
