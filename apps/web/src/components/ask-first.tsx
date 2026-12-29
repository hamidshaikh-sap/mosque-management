'use client';
import { useId, useRef, useState, type ReactNode } from 'react';

/** Asks before something that cannot be undone, and says what will happen. */
export function AskFirst({
  open: label,
  title,
  children,
  act,
  back,
  working,
  busy = false,
  problem,
  run,
}: {
  open: ReactNode;
  title: string;
  children: ReactNode;
  /** The word on the button that does it. */
  act: string;
  back: string;
  working: string;
  busy?: boolean;
  problem: (error: unknown) => ReactNode;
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
        {problem(error)}
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" autoFocus className="button" onClick={() => box.current?.close()}>
            {back}
          </button>
          <button
            type="button"
            aria-disabled={busy}
            className="button button-danger"
            onClick={() => {
              if (!busy) run().then(() => box.current?.close(), setError);
            }}
          >
            {busy ? working : act}
          </button>
        </div>
      </dialog>
    </>
  );
}
