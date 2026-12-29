'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ClassInput } from '@mosque/contracts';
import { isLocalDate, lessonDates } from '@mosque/domain';
import { ClockField } from '@/components/staff/clock-field';
import {
  Buttons,
  DateField,
  Empty,
  Loaded,
  More,
  PageHead,
  Panel,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import {
  classesQuery,
  DAY_NAMES,
  educationKey,
  termText,
  timesText,
  type StaffClass,
} from '@/lib/staff-education';
import { useStaffForm } from '@/lib/staff-form';
import { shortDate, today } from '@/lib/staff-time';

export default function Classes() {
  const site = useSite();
  const classes = useInfiniteQuery(classesQuery(site.mosqueId));
  const [starting, setStarting] = useState(false);
  return (
    <>
      <PageHead
        title="Classes"
        action={
          !starting && (
            <button type="button" className="button button-main" onClick={() => setStarting(true)}>
              Start a class
            </button>
          )
        }
      >
        Only safeguarding leads can open this page. Open a class to find its children: there is no
        list of every child here.
      </PageHead>
      {starting && <Start onDone={() => setStarting(false)} />}
      <Loaded query={classes}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return <Empty>No class exists. Start one, then give it to a teacher.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line rounded-md border border-line bg-white">
                {all.map((c) => (
                  <OneClass key={c.id} klass={c} href={`${site.base}/classes/${c.id}`} />
                ))}
              </ul>
              <More query={classes} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function OneClass({ klass: c, href }: { klass: StaffClass; href: string }) {
  const over = c.lastDate < today();
  return (
    <li className="p-4 sm:px-5">
      <h2 className="text-lg">
        <Link href={href}>{c.name}</Link>
      </h2>
      <p className="text-quiet">
        {timesText(c)}. {over ? 'Ended' : termText(c)}
        {over && ` ${shortDate(c.lastDate)}`}.
      </p>
      <p>
        {c.children === 1 ? '1 child' : `${c.children} children`}
        {' · '}
        {c.teachers.length > 0
          ? c.teachers.map((t) => t.name).join(', ')
          : !over && <strong className="text-alert">No teacher</strong>}
      </p>
    </li>
  );
}

interface Typed {
  name: string;
  place: string;
  firstDate: string;
  lastDate: string;
  weekdays: string[];
  time: string;
  minutes: string;
  except: string[];
}
/** The lessons this plan gives before any holiday is left out. */
function planned({ firstDate, lastDate, weekdays }: Typed): string[] {
  if (!isLocalDate(firstDate) || !isLocalDate(lastDate) || !weekdays.length) return [];
  // The hour does not matter here: noon exists on every day.
  const rule = { firstDate, lastDate, weekdays: weekdays.map(Number), time: { time: '12:00' } };
  const found = lessonDates({ ...rule, minutes: 60 });
  return found.ok ? found.dates.map((d) => d.date) : [];
}

function Start({ onDone }: { onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'ClassInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/classes', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [educationKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Typed, Shape<'ClassInput'>>(
    ClassInput,
    {
      name: '',
      place: '',
      firstDate: '',
      lastDate: '',
      weekdays: [],
      time: '',
      minutes: '60',
      except: [],
    },
    {
      refused: send.error,
      shape: ({ weekdays, minutes, except, ...rest }) => {
        const days = planned({ ...rest, weekdays, minutes, except });
        return {
          ...rest,
          weekdays: weekdays.map(Number),
          minutes: minutes.trim() ? Number(minutes) : undefined,
          // A holiday chosen before the dates changed may no longer be a lesson.
          except: except.filter((d) => days.includes(d)),
        };
      },
    },
  );
  const { errors } = form.formState;
  const typed = form.watch();
  const days = planned(typed);
  const holidays = typed.except.filter((d) => days.includes(d));
  return (
    <Panel title="Start a class">
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="Name"
          hint="Guardians see it."
          maxLength={80}
          {...form.register('name')}
          error={errors.name?.message}
        />
        <TextField
          label="Where it meets"
          maxLength={80}
          {...form.register('place')}
          error={errors.place?.message}
        />
        <div className="flex flex-wrap gap-x-6">
          <DateField
            label="First day"
            chosen={typed.firstDate}
            {...form.register('firstDate')}
            error={errors.firstDate?.message}
          />
          <DateField
            label="Last day"
            chosen={typed.lastDate}
            {...form.register('lastDate')}
            error={errors.lastDate?.message}
          />
        </div>
        <fieldset
          className="mb-4"
          aria-describedby={errors.weekdays ? 'weekdays-error' : undefined}
        >
          <legend className="mb-1 font-semibold">Days</legend>
          <div className="flex flex-wrap gap-x-5">
            {DAY_NAMES.map((name, i) => (
              <label key={name} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  value={String(i + 1)}
                  className="size-5 accent-leaf"
                  {...form.register('weekdays')}
                />
                {name}
              </label>
            ))}
          </div>
          {errors.weekdays && (
            <p id="weekdays-error" className="font-medium text-alert">
              {errors.weekdays.message ?? 'Choose at least one day.'}
            </p>
          )}
        </fieldset>
        <div className="flex flex-wrap gap-x-6">
          <ClockField
            form={form}
            name="time"
            date=""
            value={typed.time}
            label="Starts at (UK time)"
            error={errors.time?.message}
          />
          <TextField
            label="Length in minutes"
            inputMode="numeric"
            {...form.register('minutes')}
            error={errors.minutes?.message}
          />
        </div>
        {days.length > 0 && (
          <fieldset className="mb-4">
            <legend className="mb-1 font-semibold">
              {days.length - holidays.length} lessons. Clear a box when nobody meets.
            </legend>
            <ul className="grid max-h-64 grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] overflow-auto border-y border-line">
              {days.map((d) => (
                <li key={d}>
                  <label className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-5 accent-leaf"
                      checked={!holidays.includes(d)}
                      onChange={(e) =>
                        form.setValue(
                          'except',
                          e.target.checked ? holidays.filter((x) => x !== d) : [...holidays, d],
                        )
                      }
                    />
                    {shortDate(d)}
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <Buttons act="Start the class" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}
