'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useFieldArray, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { useQueryClient } from '@tanstack/react-query';
import {
  checkDay,
  congregationLabel,
  DAILY_PRAYERS,
  isFriday,
  isLocalDate,
  slotOrder,
  addDays,
  type DayIssue,
  type SlotKind,
} from '@mosque/domain';
import { slotName } from '@/lib/format';
import {
  copyForm,
  dayInput,
  emptyRow,
  offsetsFor,
  rowPaths,
  tidyTime,
  type DayForm,
  type SlotRow,
} from '@/lib/day-form';
import type { Shape } from '@/lib/staff-api';
import { dayQuery } from '@/lib/staff-queries';
import { endOfDate, shortDate } from '@/lib/staff-time';
import {
  AreaField,
  CheckField,
  DateField,
  Note,
  Panel,
  Refusal,
  SelectField,
  Submit,
  TextField,
} from './kit';

export type DraftBody = Extract<Shape<'DraftInput'>, { action: 'publish' }>;
type Fields = DayForm & { reference: string; validUntil: string; note: string };
type Form = UseFormReturn<Fields>;
const isDaily = (kind: SlotKind) => (DAILY_PRAYERS as readonly string[]).includes(kind);

export function DayEditor({
  date,
  start,
  liveSource,
  mosqueId,
  busy,
  refused,
  onSend,
}: {
  date: string;
  start: DayForm;
  liveSource: string | null;
  mosqueId: string;
  busy: boolean;
  refused: unknown;
  onSend: (body: DraftBody) => void;
}) {
  const t = useTranslations();
  const form = useForm<Fields>({
    defaultValues: { ...start, reference: '', validUntil: '', note: '' },
  });
  const { control, register, setValue, getValues, formState } = form;
  const { fields, append, remove } = useFieldArray({ control, name: 'slots' });
  const typed = useWatch({ control }) as Fields;
  const [sent, setSent] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  // The same rules as the API, run as the author types.
  const issues = useMemo(() => checkDay(dayInput(date, typed)).issues, [date, typed]);
  const paths = rowPaths(typed);
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const validUntil = endOfDate(typed.validUntil);
  const sourceProblem = !typed.reference.trim() ? 'Say where these times come from.' : undefined;
  const untilProblem = !typed.validUntil
    ? undefined
    : !validUntil
      ? 'Choose a real date.'
      : typed.validUntil < date
        ? 'The source ends before this day. Check both dates.'
        : undefined;
  const blocked = errors.length > 0 || !!sourceProblem || !!untilProblem;
  useStaySignedIn(typed);
  useEffect(() => {
    if (!formState.isDirty || busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [formState.isDirty, busy]);

  const addable: { kind: SlotKind; carried: boolean; name: string }[] = [
    ...(isFriday(date)
      ? [{ kind: 'jumuah' as const, carried: false, name: 'Jumu’ah session' }]
      : []),
    ...(typed.occasion.startsWith('eid')
      ? [{ kind: 'eid' as const, carried: false, name: 'Eid session' }]
      : []),
    ...(typed.occasion === 'ramadan'
      ? [
          { kind: 'taraweeh' as const, carried: false, name: 'Taraweeh' },
          {
            kind: 'taraweeh' as const,
            carried: true,
            name: 'Last night’s Taraweeh, after midnight',
          },
        ]
      : []),
    { kind: 'isha', carried: true, name: 'Last night’s Isha, after midnight' },
    ...DAILY_PRAYERS.map((kind) => ({
      kind,
      carried: false,
      name: `Another ${t(`prayer.${kind}`)} congregation`,
    })),
  ];
  const replace = (next: DayForm) => {
    for (const name of ['sunrise', 'occasion', 'hijriLabel', 'slots'] as const)
      setValue(name, next[name] as never, { shouldDirty: true });
  };
  // Rows stay where they are in the list. They are shown in the order of the day.
  const order = fields
    .map((_, i) => i)
    .filter((i) => typed.slots[i])
    .sort((a, b) => place(typed.slots, paths, a) - place(typed.slots, paths, b));

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setSent(true);
        if (blocked) return top.current?.focus();
        const values = getValues();
        const note = values.note.trim();
        onSend({
          action: 'publish',
          day: dayInput(date, values) as DraftBody['day'],
          source: {
            reference: values.reference.trim(),
            ...(validUntil ? { expiresAt: validUntil } : {}),
          },
          ...(note ? { note } : {}),
        });
      }}
    >
      <div ref={top} tabIndex={-1} className="mb-6 grid gap-3 outline-offset-4 empty:hidden">
        <Refusal error={refused} />
        {sent && blocked && (
          <Note tone="alert">
            <p className="font-semibold">Correct these before you send the day:</p>
            <ul className="list-disc ps-5">
              {errors.map((e) => (
                <li key={e.path + e.code}>{e.message}</li>
              ))}
              {sourceProblem && <li>{sourceProblem}</li>}
              {untilProblem && <li>{untilProblem}</li>}
            </ul>
          </Note>
        )}
      </div>
      <CopyDay mosqueId={mosqueId} date={date} onCopy={(day) => replace(copyForm(day, date))} />
      <Panel title="Times">
        <p className="mb-4 text-quiet">
          Use the 24-hour clock, such as 13:15. Leave a box empty if the mosque has not confirmed
          the time.
        </p>
        <div className="grid border-t border-line">
          {order.map((i) => {
            const row = typed.slots[i];
            const path = paths[i];
            if (!row || !path) return null;
            return (
              <Service
                key={fields[i]?.id}
                form={form}
                date={date}
                index={i}
                row={row}
                name={slotName(t, { kind: row.kind, seq: Number(path.split('.')[1]) })}
                issues={errors.filter((e) => e.path === path || e.path.startsWith(`${path}.`))}
                sent={sent}
                {...(isDaily(row.kind) && !row.carried && path.endsWith('.1')
                  ? {}
                  : { onRemove: () => remove(i) })}
              />
            );
          })}
        </div>
        <SelectField
          label="Add a service"
          value=""
          onChange={(e) => {
            const chosen = addable[Number(e.target.value)];
            if (chosen) append(emptyRow(chosen.kind, chosen.carried));
          }}
        >
          <option value="">Choose…</option>
          {addable.map((a, n) => (
            <option key={a.name} value={n}>
              {a.name}
            </option>
          ))}
        </SelectField>
      </Panel>
      <Panel title="About this day">
        <TimeField
          form={form}
          date={date}
          name="sunrise"
          value={typed.sunrise}
          label="Sunrise"
          hint="Shown apart from the five prayers."
          error={shown(errors, 'sunrise', typed.sunrise, sent)}
        />
        <SelectField
          label="Occasion"
          hint="Choose one only when your mosque has confirmed it."
          {...register('occasion')}
        >
          <option value="">None</option>
          <option value="ramadan">{t('occasion.ramadan')}</option>
          <option value="eid_al_fitr">{t('occasion.eid_al_fitr')}</option>
          <option value="eid_al_adha">{t('occasion.eid_al_adha')}</option>
        </SelectField>
        <TextField
          label="Hijri date"
          optional
          hint="As your mosque confirmed it. The system never works it out."
          maxLength={60}
          {...register('hijriLabel')}
        />
      </Panel>
      <Panel title="Where these times come from">
        <TextField
          label="Source"
          hint={
            liveSource
              ? `Such as “Printed timetable, July 2027, page 3”. The live day used: ${liveSource}`
              : 'Such as “Printed timetable, July 2027, page 3”. Your colleague compares the day with it.'
          }
          maxLength={300}
          {...register('reference')}
          error={sent ? sourceProblem : undefined}
        />
        <DateField
          chosen={typed.validUntil}
          label="Last day this source covers"
          optional
          hint="After that day, visitors no longer see times from it."
          {...register('validUntil')}
          error={untilProblem}
        />
        <AreaField label="Note for your colleague" optional maxLength={500} {...register('note')} />
      </Panel>
      {warnings.length > 0 && (
        <div className="mb-6">
          <Note>
            <p className="font-semibold">You can send this, but check:</p>
            <ul className="list-disc ps-5">
              {warnings.map((w) => (
                <li key={w.path + w.code}>{w.message}</li>
              ))}
            </ul>
          </Note>
        </div>
      )}
      <Submit busy={busy}>Send for approval</Submit>
      <p className="mt-2 text-quiet">
        Nothing changes for visitors until a second person approves.
      </p>
    </form>
  );
}

function place(slots: readonly SlotRow[], paths: string[], i: number): number {
  const row = slots[i];
  if (!row) return 0;
  const seq = Number(paths[i]?.split('.')[1] ?? 1);
  return slotOrder({ kind: row.kind, seq, priorServiceDate: row.carried ? 'before' : null });
}

/** An empty box is not an error while someone is still typing. A wrong time is. */
const shown = (errors: DayIssue[], path: string, value: string, sent: boolean) =>
  value || sent ? errors.find((e) => e.path === path)?.message : undefined;

function Service({
  form,
  date,
  index,
  row,
  name,
  issues,
  sent,
  onRemove,
}: {
  form: Form;
  date: string;
  index: number;
  row: SlotRow;
  name: string;
  issues: DayIssue[];
  sent: boolean;
  onRemove?: () => void;
}) {
  const starts = congregationLabel(row.kind) === 'prayer_start';
  const sermon = row.kind === 'jumuah' || row.kind === 'eid';
  const times = [
    ...(starts ? [] : [['adhan', 'Adhan'] as const]),
    ...(sermon && !starts ? [['khutbah', 'Khutbah'] as const] : []),
    ['congregation', starts ? 'Prayer starts' : 'Iqamah'] as const,
    ...(sermon && starts ? [['khutbah', 'Khutbah'] as const] : []),
  ];
  const whole = issues.filter((i) => i.path.split('.').length === 2);
  const typedAny = !!(row.adhan || row.khutbah || row.congregation);
  return (
    <fieldset className="grid gap-x-4 border-b border-line pt-4 md:grid-cols-[11rem_minmax(0,1fr)]">
      <legend className="sr-only">{name}</legend>
      <div className="mb-2" aria-hidden="true">
        <span className="font-head text-lg font-semibold">{name}</span>
        {row.carried && (
          <span className="block text-[0.93em] text-quiet">
            after midnight, for {shortDate(addDays(date, -1))}
          </span>
        )}
      </div>
      <div>
        <div className="flex flex-wrap items-start gap-x-4">
          {!row.notHeld &&
            times.map(([field, label]) => (
              <div key={field} className="w-32">
                <TimeField
                  form={form}
                  date={date}
                  name={`slots.${index}.${field}`}
                  value={row[field]}
                  label={label}
                  error={
                    row[field] || sent
                      ? issues.find((i) => i.path.endsWith(`.${field}`))?.message
                      : undefined
                  }
                />
              </div>
            ))}
          <div className="min-w-40 flex-1">
            <TextField
              label="Place"
              optional
              maxLength={80}
              {...form.register(`slots.${index}.venue`)}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-x-6">
          <CheckField label="Not held on this day" {...form.register(`slots.${index}.notHeld`)} />
          {onRemove && (
            <button
              type="button"
              className="mb-4 flex min-h-11 items-start pt-1 text-alert underline underline-offset-4"
              onClick={onRemove}
            >
              Remove<span className="sr-only"> {name}</span>
            </button>
          )}
        </div>
        {(typedAny || sent) &&
          whole.map((i) => (
            <p key={i.code} className="mb-4 font-medium text-alert">
              {i.message}
            </p>
          ))}
      </div>
    </fieldset>
  );
}

type TimeName = 'sunrise' | `slots.${number}.${'adhan' | 'khutbah' | 'congregation'}`;
function TimeField({
  form,
  date,
  name,
  value,
  label,
  hint,
  error,
}: {
  form: Form;
  date: string;
  name: TimeName;
  value: string;
  label: string;
  hint?: string;
  error?: string | undefined;
}) {
  const offsets = offsetsFor(date, value);
  const clock = tidyTime(value).slice(0, 5);
  return (
    <>
      <TextField
        label={label}
        hint={hint}
        inputMode="numeric"
        maxLength={11}
        {...form.register(name, {
          onBlur: () => form.setValue(name, tidyTime(form.getValues(name)), { shouldDirty: true }),
        })}
        error={offsets ? undefined : error}
      />
      {offsets && (
        <SelectField
          label={`Which ${clock}?`}
          hint="The clocks go back, so it happens twice."
          value={value.slice(5)}
          onChange={(e) => form.setValue(name, `${clock}${e.target.value}`, { shouldDirty: true })}
          error={value.length > 5 ? undefined : 'Choose one.'}
        >
          <option value="">Choose…</option>
          <option value={offsets[0]}>First, summer time (+01:00)</option>
          <option value={offsets[1]}>Second, winter time (+00:00)</option>
        </SelectField>
      )}
    </>
  );
}

function CopyDay({
  mosqueId,
  date,
  onCopy,
}: {
  mosqueId: string;
  date: string;
  onCopy: (day: Shape<'ResolvedDay'>) => void;
}) {
  const client = useQueryClient();
  const [from, setFrom] = useState(() => addDays(date, -7));
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const copy = async () => {
    setError(null);
    setSaid(null);
    if (!isLocalDate(from)) return setSaid('Choose a real date.');
    try {
      const { day } = await client.fetchQuery(dayQuery(mosqueId, from));
      if (!day) return setSaid(`${shortDate(from)} has no approved times to copy.`);
      onCopy(day);
      setSaid(`The boxes now hold the times from ${shortDate(from)}. Check each one.`);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Panel title="Start from another day">
      <div className="flex flex-wrap items-start gap-3">
        <DateField
          chosen={from}
          label="Copy times from"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <button type="button" className="button mb-4 sm:mt-7" onClick={() => void copy()}>
          Copy
        </button>
      </div>
      <p role="status">{said}</p>
      <Refusal error={error} />
    </Panel>
  );
}

/** Typing a long day is use, but the service cannot see it. This tells it, at most every 5 minutes. */
function useStaySignedIn(typed: unknown) {
  const client = useQueryClient();
  const last = useRef(0);
  useEffect(() => {
    const now = Date.now();
    if (last.current === 0) last.current = now;
    if (now - last.current < 5 * 60_000) return;
    last.current = now;
    void client.invalidateQueries({ queryKey: ['me'] });
  }, [client, typed]);
}
