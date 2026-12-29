'use client';
import { useEffect } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useForm,
  type DefaultValues,
  type FieldValues,
  type Path,
  type Resolver,
  type UseFormReturn,
} from 'react-hook-form';
import { z } from 'zod';
import { Refused } from './staff-api';

// The contract's rules are shared with the API. These are the words people read beside a field.
z.config({
  customError: (issue) => {
    if (issue.code === 'invalid_type' || issue.code === 'invalid_union')
      return issue.input === undefined ? 'Fill this in.' : 'This is not in the right form.';
    if (issue.origin === 'number' && issue.code === 'too_small')
      return `Enter ${String(issue.minimum)} or more.`;
    if (issue.origin === 'number' && issue.code === 'too_big')
      return `Enter ${String(issue.maximum)} or less.`;
    if (issue.code === 'too_small')
      return Number(issue.minimum) > 1
        ? `Write at least ${String(issue.minimum)} characters.`
        : 'Fill this in.';
    if (issue.code === 'too_big') return `Use at most ${String(issue.maximum)} characters.`;
    if (issue.code === 'invalid_format' && issue.format === 'email')
      return 'Enter an email address such as name@example.org.';
    if (issue.code === 'invalid_value') return 'Choose one of the options.';
    return undefined;
  },
});

/** An empty box means "not given", so the rule for a missing value applies to it. */
export function dropBlank(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropBlank);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => !(typeof v === 'string' && v.trim() === '') && v !== undefined)
      .map(([k, v]) => [k, dropBlank(v)]),
  );
}

/** Zod writes a field that may be missing as `undefined`. Sending drops it, so both mean the same. */
type Loose<T> = T extends readonly (infer Item)[]
  ? Loose<Item>[]
  : T extends object
    ? {
        [K in keyof T]:
          Loose<T[K]> | (Partial<Record<K, T[K]>> extends Pick<T, K> ? undefined : never);
      }
    : T;

/**
 * A form checked by the same rule as the API. `shape` turns what was typed into what is sent,
 * for example a date into the moment that day ends.
 */
export function useStaffForm<Typed extends FieldValues, Sent>(
  schema: z.ZodType<Loose<Sent>>,
  defaultValues: DefaultValues<Typed>,
  options: { shape?: (typed: Typed) => unknown; refused?: unknown } = {},
): UseFormReturn<Typed, unknown, Sent> {
  const { shape = (v: Typed): unknown => v, refused } = options;
  const check = zodResolver(schema as unknown as z.ZodType<Sent, FieldValues>);
  const resolver = ((typed, context, rest) =>
    check(dropBlank(shape(typed)) as FieldValues, context, rest as never)) as Resolver<
    Typed,
    unknown,
    Sent
  >;
  const form = useForm<Typed, unknown, Sent>({ defaultValues, resolver });
  const { setError } = form;
  useEffect(() => {
    if (!(refused instanceof Refused)) return;
    for (const { path, message } of refused.issues)
      if (path) setError(path as Path<Typed>, { type: 'server', message });
  }, [refused, setError]);
  return form;
}
