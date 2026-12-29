'use client';
import type { FieldValues, Path, PathValue, UseFormReturn } from 'react-hook-form';
import { offsetsFor, tidyTime } from '@/lib/day-form';
import { SelectField, TextField } from './kit';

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
