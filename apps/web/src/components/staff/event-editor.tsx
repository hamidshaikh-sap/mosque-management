'use client';
import { useState } from 'react';
import { EventInput } from '@mosque/contracts';
import { AUDIENCES, EVENT_KINDS } from '@mosque/domain';
import { directionOf, NAMES, type Language } from '@/i18n/names';
import { emptyEvent, eventForm, eventInput, plannedDates, type EventForm } from '@/lib/event-form';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { communityKey } from '@/lib/staff-queries';
import { shortDate } from '@/lib/staff-time';
import { ClockField } from './clock-field';
import {
  AreaField,
  CheckField,
  DateField,
  Panel,
  Refusal,
  SelectField,
  Submit,
  TextField,
} from './kit';
import { useSite } from './shell';

export const KIND_TEXT: Record<(typeof EVENT_KINDS)[number], string> = {
  class: 'Class',
  lecture: 'Lecture',
  iftar: 'Iftar',
  gathering: 'Gathering',
  food: 'Food distribution',
};
export const AUDIENCE_TEXT: Record<(typeof AUDIENCES)[number], string> = {
  everyone: 'Everyone',
  women: 'Women',
  men: 'Men',
  families: 'Families',
  young_people: 'Young people',
};
/** How long a free place can be held for the next person. */
const HOLDS = [
  ['30', '30 minutes'],
  ['60', '1 hour'],
  ['120', '2 hours'],
  ['240', '4 hours'],
  ['720', '12 hours'],
  ['1440', '1 day'],
] as const;

export function EventEditor({
  draft,
  onDone,
}: {
  draft: Shape<'StaffEvent'> | null;
  onDone: (saved: boolean) => void;
}) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  // The version this person started from. Someone else's later edit must not be overwritten.
  const [started] = useState(draft?.version ?? 0);
  const send = useWrite(
    (event: Shape<'EventInput'>) =>
      draft
        ? ask(
            api.PUT('/v1/mosques/{mosqueId}/events/{eventId}', {
              params: { path: { mosqueId, eventId: draft.id } },
              body: { from: started, event },
            }),
          )
        : ask(
            api.POST('/v1/mosques/{mosqueId}/events', {
              params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(event) } },
              body: event,
            }),
          ),
    { refresh: [communityKey(mosqueId)], done: () => onDone(true) },
  );
  const form = useStaffForm<EventForm, Shape<'EventInput'>>(
    EventInput,
    draft ? eventForm(draft.event) : emptyEvent,
    { shape: eventInput, refused: send.error },
  );
  const { errors } = form.formState;
  const typed = form.watch();
  const [languages, setLanguages] = useState<Language[]>(() =>
    (Object.keys(NAMES) as Language[]).filter((l) => l === 'en' || draft?.event.words[l]),
  );
  const missing = (Object.keys(NAMES) as Language[]).filter((l) => !languages.includes(l));
  const planned = plannedDates(typed);
  // A missing time is reported on the box, a wrong one on the part of it that is wrong.
  const time = errors.time as { message?: string; time?: { message?: string } } | undefined;
  return (
    <Panel title={draft ? 'Change this event' : 'Prepare an event'}>
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        {languages.map((l) => (
          <fieldset key={l} lang={l} dir={directionOf(l)}>
            <legend className="mb-2 font-head text-lg font-semibold">{NAMES[l]}</legend>
            <TextField
              label={<span lang="en">Title</span>}
              maxLength={120}
              {...form.register(`words.${l}.title`)}
              error={errors.words?.[l]?.title?.message}
            />
            <AreaField
              label={<span lang="en">What happens</span>}
              rows={4}
              maxLength={2000}
              {...form.register(`words.${l}.about`)}
              error={errors.words?.[l]?.about?.message}
            />
          </fieldset>
        ))}
        {missing.length > 0 && (
          <p className="mb-6 flex flex-wrap gap-3">
            {missing.map((l) => (
              <button
                key={l}
                type="button"
                className="button"
                onClick={() => setLanguages([...languages, l])}
              >
                Add <span lang={l}>{NAMES[l]}</span>
              </button>
            ))}
          </p>
        )}
        <div className="flex flex-wrap gap-x-6">
          <SelectField label="Kind" {...form.register('kind')} error={errors.kind?.message}>
            {EVENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_TEXT[k]}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Who it is for"
            {...form.register('audience')}
            error={errors.audience?.message}
          >
            {AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {AUDIENCE_TEXT[a]}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField
          label="Where"
          maxLength={120}
          {...form.register('venue')}
          error={errors.venue?.message}
        />
        <AreaField
          label="Getting in and taking part"
          hint="Steps, seating, hearing loop, interpreter. Say what is not available too."
          maxLength={400}
          {...form.register('access')}
          error={errors.access?.message}
        />
        <div className="flex flex-wrap gap-x-6">
          <DateField
            label={typed.weekly ? 'First date' : 'Date'}
            chosen={typed.startDate}
            {...form.register('startDate')}
            error={errors.startDate?.message}
          />
          <div>
            <ClockField
              form={form}
              name="time"
              date={typed.startDate}
              value={typed.time}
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
        </div>
        <CheckField
          label="Every week"
          hint="It keeps the same UK time when the clocks change."
          {...form.register('weekly')}
        />
        {typed.weekly && (
          <div className="flex">
            <DateField
              label="Last date"
              chosen={typed.weeklyUntil}
              {...form.register('weeklyUntil')}
              error={errors.weeklyUntil?.message}
            />
          </div>
        )}
        {planned.length > 0 && (
          <fieldset className="mb-4">
            <legend className="mb-1 font-semibold">
              {planned.length - typed.except.filter((d) => planned.includes(d)).length} dates. Clear
              a box to leave that date out.
            </legend>
            <ul className="grid max-h-64 grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] overflow-auto border-y border-line">
              {planned.map((d) => (
                <li key={d}>
                  <label className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-5 accent-leaf"
                      checked={!typed.except.includes(d)}
                      onChange={(e) =>
                        form.setValue(
                          'except',
                          e.target.checked
                            ? typed.except.filter((x) => x !== d)
                            : [...typed.except, d],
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
        <CheckField
          label="People need to book"
          hint="Online, at the counter and on the phone, by the same rules."
          {...form.register('books')}
        />
        {typed.books && (
          <div className="flex flex-wrap gap-x-6">
            <TextField
              label="Places"
              hint="In all."
              inputMode="numeric"
              {...form.register('booking.capacity')}
              error={errors.booking?.capacity?.message}
            />
            <TextField
              label="Most places in one booking"
              hint="For a family or a group."
              inputMode="numeric"
              {...form.register('booking.maxSeats')}
              error={errors.booking?.maxSeats?.message}
            />
            <SelectField
              label="Hold a free place for"
              hint="Then the next person gets it. Nights do not count."
              {...form.register('booking.offerMinutes')}
              error={errors.booking?.offerMinutes?.message}
            >
              {HOLDS.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </SelectField>
          </div>
        )}
        <Refusal error={send.error} />
        <div className="mt-3 flex flex-wrap gap-3">
          <Submit busy={send.isPending}>{draft ? 'Save for approval' : 'Send for approval'}</Submit>
          <button type="button" className="button" onClick={() => onDone(false)}>
            Cancel
          </button>
        </div>
      </form>
    </Panel>
  );
}
