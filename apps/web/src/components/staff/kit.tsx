'use client';
import { useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { isLocalDate } from '@mosque/domain';
import { Refused, signInLink } from '@/lib/staff-api';
import { dateText } from '@/lib/staff-time';

/** Every page names itself in the browser tab and in one heading. */
export function PageHead({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <title>{`${title} · Staff workspace`}</title>
      <div className="max-w-2xl">
        <h1 className="text-2xl leading-tight sm:text-3xl">{title}</h1>
        {children && <div className="mt-1 text-quiet">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function Panel({
  title,
  children,
  tone = 'plain',
}: {
  title?: string;
  children: ReactNode;
  tone?: 'plain' | 'alert';
}) {
  return (
    <section
      className={`mb-6 rounded-md border p-4 sm:p-5 ${tone === 'alert' ? 'border-alert bg-alert-paper' : 'border-line bg-white'}`}
    >
      {title && <h2 className="mb-3 text-xl">{title}</h2>}
      {children}
    </section>
  );
}

export function Note({
  tone = 'plain',
  children,
}: {
  tone?: 'plain' | 'alert' | 'good';
  children: ReactNode;
}) {
  const look = {
    plain: 'border-gold bg-paper',
    good: 'border-leaf bg-paper',
    alert: 'border-alert bg-alert-paper',
  }[tone];
  return (
    <div role={tone === 'alert' ? 'alert' : 'status'} className={`border-s-4 px-4 py-3 ${look}`}>
      {children}
    </div>
  );
}

/** What went wrong and what to do next. The words come from the service. */
export function Refusal({ error }: { error: unknown }) {
  if (!error) return null;
  if (!(error instanceof Refused))
    return <Note tone="alert">This page failed. Reload it and try again.</Note>;
  const { code, detail, issues, requestId, status } = error;
  return (
    <Note tone="alert">
      {code === 'step_up_required' ? (
        <>
          <p>
            Sign in again to continue. This page changes who can do what, so it needs a sign-in from
            the last ten minutes. Copy anything you have typed first.
          </p>
          <a className="button button-main mt-3" href={signInLink({ stepUp: '1' })}>
            Sign in again
          </a>
        </>
      ) : code === 'csrf' ? (
        <p>This page was open for a long time. Nothing was changed. Try once more.</p>
      ) : (
        <p>{detail}</p>
      )}
      {issues.length > 0 && (
        <ul className="mt-2 list-disc ps-5">
          {issues.map((i, n) => (
            <li key={n}>{i.message}</li>
          ))}
        </ul>
      )}
      {status >= 500 && requestId && <p className="mt-2 text-sm">Reference: {requestId}</p>}
    </Note>
  );
}

/** Loading, refused or ready. Old content stays on screen while it is checked again. */
export function Loaded<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  if (query.data !== undefined)
    return (
      <>
        {query.isError && (
          <div className="mb-4">
            <Refusal error={query.error} />
          </div>
        )}
        {children(query.data)}
      </>
    );
  if (query.isError)
    return (
      <div className="grid justify-items-start gap-3">
        <Refusal error={query.error} />
        <button type="button" className="button" onClick={() => void query.refetch()}>
          Try again
        </button>
      </div>
    );
  return (
    <p role="status" className="min-h-40 text-quiet">
      Loading…
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="border-y border-line py-6 text-quiet">{children}</p>;
}

interface Named {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | undefined;
  optional?: boolean;
}
function Frame({
  id,
  label,
  hint,
  error,
  optional,
  children,
}: Named & { id: string; children: ReactNode }) {
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1 block font-semibold">
        {label}
        {optional && <span className="font-normal text-quiet"> (optional)</span>}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="mb-1 text-[0.93em] text-quiet">
          {hint}
        </p>
      )}
      {children}
      {error && (
        <p id={`${id}-error`} className="mt-1 font-medium text-alert">
          {error}
        </p>
      )}
    </div>
  );
}
const describe = (id: string, { hint, error }: Named) => ({
  id,
  'aria-invalid': error ? true : undefined,
  'aria-describedby':
    [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
});

export function TextField({
  label,
  hint,
  error,
  optional,
  ...rest
}: Named & ComponentProps<'input'>) {
  const id = useId();
  const named = { label, hint, error, ...(optional ? { optional } : {}) };
  return (
    <Frame id={id} {...named}>
      <input autoComplete="off" {...rest} {...describe(id, named)} className="field max-w-xl" />
    </Frame>
  );
}
/**
 * A browser may show 9 July as 07/09 or 09/07, whatever this page asks for. The words below the
 * picker leave no doubt.
 */
export function DateField({
  chosen,
  ...rest
}: Named & ComponentProps<'input'> & { chosen: string }) {
  return (
    <div>
      <TextField type="date" {...rest} />
      <p aria-live="polite" className="-mt-3 mb-4 text-[0.93em] empty:hidden">
        {isLocalDate(chosen) ? dateText(chosen) : null}
      </p>
    </div>
  );
}
export function AreaField({
  label,
  hint,
  error,
  optional,
  ...rest
}: Named & ComponentProps<'textarea'>) {
  const id = useId();
  const named = { label, hint, error, ...(optional ? { optional } : {}) };
  return (
    <Frame id={id} {...named}>
      <textarea rows={3} {...rest} {...describe(id, named)} className="field max-w-2xl" />
    </Frame>
  );
}
export function SelectField({
  label,
  hint,
  error,
  optional,
  ...rest
}: Named & ComponentProps<'select'>) {
  const id = useId();
  const named = { label, hint, error, ...(optional ? { optional } : {}) };
  return (
    <Frame id={id} {...named}>
      <select {...rest} {...describe(id, named)} className="field max-w-xl" />
    </Frame>
  );
}
export function CheckField({ label, hint, error, ...rest }: Named & ComponentProps<'input'>) {
  const id = useId();
  return (
    <div className="mb-4">
      <div className="flex min-h-11 items-start gap-3">
        <input
          type="checkbox"
          {...rest}
          {...describe(id, { label, hint, error })}
          className="mt-1 size-5 shrink-0 accent-leaf"
        />
        <label htmlFor={id} className="font-semibold">
          {label}
          {hint && (
            <span id={`${id}-hint`} className="block text-[0.93em] font-normal text-quiet">
              {hint}
            </span>
          )}
        </label>
      </div>
      {error && (
        <p id={`${id}-error`} className="font-medium text-alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function Submit({ busy, children, ...rest }: { busy: boolean } & ComponentProps<'button'>) {
  return (
    // Still focusable while it works, so a keyboard user does not lose their place.
    <button
      type="submit"
      {...rest}
      aria-disabled={busy}
      onClick={(e) => (busy ? e.preventDefault() : rest.onClick?.(e))}
      className={`button button-main ${busy ? 'opacity-70' : ''}`}
    >
      {busy ? 'Working…' : children}
    </button>
  );
}

/** Asks before something that cannot be undone, and says what will happen. */
export function Confirm({
  open: label,
  title,
  children,
  act,
  busy = false,
  run,
}: {
  open: ReactNode;
  title: string;
  children: ReactNode;
  /** The word on the button that does it. */
  act: string;
  busy?: boolean;
  run: () => Promise<unknown>;
}) {
  const id = useId();
  const box = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<unknown>(null);
  // The browser's own dialog keeps the focus inside, closes on Escape and returns the focus.
  return (
    <>
      <button
        type="button"
        className="button button-danger"
        onClick={() => {
          setError(null);
          box.current?.showModal();
        }}
      >
        {label}
      </button>
      <dialog
        ref={box}
        role="alertdialog"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        className="m-auto max-h-[80vh] w-[min(32rem,calc(100vw-2rem))] overflow-auto rounded-md bg-cream p-5 text-start text-ink backdrop:bg-ink/60 sm:p-6"
      >
        <h2 id={`${id}-title`} className="text-xl">
          {title}
        </h2>
        <div id={`${id}-text`} className="my-3 grid gap-3">
          {children}
        </div>
        <Refusal error={error} />
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" autoFocus className="button" onClick={() => box.current?.close()}>
            Go back
          </button>
          <button
            type="button"
            aria-disabled={busy}
            className="button button-danger"
            onClick={() => {
              if (!busy) run().then(() => box.current?.close(), setError);
            }}
          >
            {busy ? 'Working…' : act}
          </button>
        </div>
      </dialog>
    </>
  );
}

export function More({
  query,
}: {
  query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown };
}) {
  if (!query.hasNextPage) return null;
  return (
    <button type="button" className="button mt-4" onClick={() => void query.fetchNextPage()}>
      {query.isFetchingNextPage ? 'Loading…' : 'Show more'}
    </button>
  );
}
