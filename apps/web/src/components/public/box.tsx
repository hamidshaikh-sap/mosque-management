import type { ReactNode } from 'react';

/** A label, what it means and what was wrong, tied to one field. */
export function Box({
  id,
  label,
  help,
  error,
  children,
}: {
  id: string;
  label: string;
  help?: string | undefined;
  error?: string | false | undefined;
  children: (described: {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': true | undefined;
  }) => ReactNode;
}) {
  return (
    <div className="mb-5">
      <label htmlFor={id} className="mb-1 block font-semibold">
        {label}
      </label>
      {help && (
        <p id={`${id}-help`} className="mb-1 text-[0.93em] text-quiet">
          {help}
        </p>
      )}
      {children({
        id,
        'aria-describedby':
          [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1 font-medium text-alert">
          {error}
        </p>
      )}
    </div>
  );
}
