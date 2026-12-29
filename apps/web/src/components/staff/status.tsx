'use client';
import { useState } from 'react';
import type { Shape } from '@/lib/staff-api';
import { useWrite } from '@/lib/staff-api';
import { AreaField, Refusal, Submit } from './kit';

type Operator = Shape<'Operator'>;
export const SITE_STATUS: Record<Operator['sites'][number]['status'], string> = {
  pending: 'Not public yet',
  listed: 'Public',
  suspended: 'Suspended, hidden from visitors',
};
export const OPERATOR_STATUS: Record<Operator['status'], string> = {
  pending: 'Waiting for checks',
  verified: 'Checked',
  suspended: 'Suspended',
};

/** A change of standing always carries its reason, because it is read again months later. */
export function StatusChange({
  act,
  hint,
  danger = false,
  refresh,
  run,
}: {
  act: string;
  hint: string;
  danger?: boolean;
  refresh: unknown[][];
  run: (note: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [asked, setAsked] = useState(false);
  const change = useWrite(run, {
    refresh,
    done: () => {
      setOpen(false);
      setNote('');
      setAsked(false);
    },
  });
  if (!open)
    return (
      <button
        type="button"
        className={`button ${danger ? 'button-danger' : ''}`}
        onClick={() => setOpen(true)}
      >
        {act}
      </button>
    );
  const short = note.trim().length < 10;
  return (
    <form
      noValidate
      className="w-full"
      onSubmit={(e) => {
        e.preventDefault();
        setAsked(true);
        if (!short) change.mutate(note.trim());
      }}
    >
      <AreaField
        label={`${act}: what was checked, or why`}
        hint={hint}
        maxLength={1000}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        error={asked && short ? 'Write at least 10 characters.' : undefined}
      />
      <Refusal error={change.error} />
      <div className="mt-3 flex flex-wrap gap-3">
        <Submit busy={change.isPending}>{act}</Submit>
        <button type="button" className="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
