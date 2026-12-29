'use client';
import type { ReactNode } from 'react';
import type { UseInfiniteQueryResult, InfiniteData } from '@tanstack/react-query';
import { useWrite, type Shape } from '@/lib/staff-api';
import { educationKey } from '@/lib/staff-education';
import { momentText } from '@/lib/staff-time';
import { Confirm, Empty, Loaded, More } from './kit';
import { useSite } from './shell';

type Note = Shape<'StaffNote'>;
type Pages = InfiniteData<{ items: Note[]; nextCursor: string | null }>;

/** The notes about one child, for the lead or for a teacher of the class. */
export function ChildNotes({
  query,
  empty,
  withdraw,
  may,
}: {
  query: UseInfiniteQueryResult<Pages>;
  empty: ReactNode;
  withdraw: (noteId: string) => Promise<unknown>;
  /** Who may take this one back. */
  may: (note: Note) => boolean;
}) {
  return (
    <Loaded query={query}>
      {({ pages }) => {
        const notes = pages.flatMap((p) => p.items);
        if (!notes.length) return <Empty>{empty}</Empty>;
        return (
          <>
            <ul className="divide-y divide-line border-y border-line">
              {notes.map((n) => (
                <OneNote key={n.id} note={n}>
                  {may(n) && <TakeBack note={n} withdraw={withdraw} />}
                </OneNote>
              ))}
            </ul>
            <More query={query} />
          </>
        );
      }}
    </Loaded>
  );
}

function OneNote({ note, children }: { note: Note; children: ReactNode }) {
  const shared = note.audience === 'guardians';
  return (
    <li className="py-3">
      <p className="text-[0.93em] text-quiet">
        <strong className={shared ? 'text-ink' : 'text-gold-ink'}>
          {shared ? 'Guardians can read this' : 'Staff only'}
        </strong>
        {' · '}
        {note.mine ? 'You' : note.by}, {note.className}, {momentText(note.writtenAt)}
      </p>
      <p className="my-1 max-w-2xl whitespace-pre-line">{note.body}</p>
      {note.withdrawnAt ? (
        <p className="text-[0.93em] font-semibold text-alert">
          Taken back {momentText(note.withdrawnAt)}
          {shared && '. Guardians no longer see it'}.
        </p>
      ) : (
        children
      )}
    </li>
  );
}

function TakeBack({
  note,
  withdraw,
}: {
  note: Note;
  withdraw: (noteId: string) => Promise<unknown>;
}) {
  const { mosqueId } = useSite();
  const take = useWrite(() => withdraw(note.id), { refresh: [educationKey(mosqueId)] });
  return (
    <Confirm
      open={
        <>
          Take back<span className="sr-only">: {note.body.slice(0, 60)}</span>
        </>
      }
      title="Take this note back?"
      act="Take it back now"
      busy={take.isPending}
      run={() => take.mutateAsync(undefined)}
    >
      <p>
        {note.audience === 'guardians'
          ? 'Guardians no longer see it. They may have read it already.'
          : 'It is marked as taken back.'}{' '}
        Staff who could read it still can, because one person cannot erase the record of a child.
      </p>
    </Confirm>
  );
}
