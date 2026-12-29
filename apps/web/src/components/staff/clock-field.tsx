'use client';
import {
  get,
  type FieldValues,
  type Path,
  type PathValue,
  type UseFormReturn,
} from 'react-hook-form';
import { offsetsFor, tidyTime } from '@/lib/day-form';
import { DateField, SelectField, TextField } from './kit';

/** A time as people write it. Where the clocks go back it asks which of the two is meant. */
export function ClockField<Typed extends FieldValues, Sent>({
  form,
  date,
  name,
  value,
  label,
  hint,
  error,
}: {
  form: Pick<UseFormReturn<Typed, unknown, Sent>, 'register' | 'getValues' | 'setValue'>;
  date: string;
  name: Path<Typed>;
  value: string;
  label: string;
  hint?: string;
  error?: string | undefined;
}) {
  const offsets = offsetsFor(date, value);
  const clock = tidyTime(value).slice(0, 5);
  const set = (text: string) =>
    form.setValue(name, text as PathValue<Typed, Path<Typed>>, { shouldDirty: true });
  return (
    <>
      <TextField
        label={label}
        hint={hint}
        inputMode="numeric"
        maxLength={11}
        {...form.register(name, { onBlur: () => set(tidyTime(form.getValues(name))) })}
        error={offsets ? undefined : error}
      />
      {offsets && (
        <SelectField
          label={`Which ${clock}?`}
          hint="The clocks go back, so it happens twice."
          value={value.slice(5)}
          onChange={(e) => set(`${clock}${e.target.value}`)}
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

/** A date and a time that belong together: the fields `date` and `time`, or `from.date` and so on. */
export function WhenFields<Typed extends FieldValues, Sent>({
  form,
  at = '',
  dateLabel = 'Date',
  timeLabel = 'Starts at (UK time)',
  optional = false,
}: {
  form: UseFormReturn<Typed, unknown, Sent>;
  at?: '' | 'from.' | 'until.' | 'opens.' | 'closes.';
  dateLabel?: string;
  timeLabel?: string;
  optional?: boolean;
}) {
  const [dateName, timeName] = [`${at}date` as Path<Typed>, `${at}time` as Path<Typed>];
  const [date, time] = form.watch([dateName, timeName]) as [string, string];
  const { errors } = form.formState;
  // A missing time is reported on the box, a wrong one on the part of it that is wrong.
  const wrong: { message?: string; time?: { message?: string } } | undefined = get(
    errors,
    timeName,
  );
  const wrongDate: { message?: string } | undefined = get(errors, dateName);
  return (
    <>
      <DateField
        label={dateLabel}
        chosen={date}
        optional={optional}
        {...form.register(dateName)}
        error={wrongDate?.message}
      />
      <div>
        <ClockField
          form={form}
          name={timeName}
          date={date}
          value={time}
          label={timeLabel}
          error={wrong?.message ?? wrong?.time?.message}
        />
      </div>
    </>
  );
}
