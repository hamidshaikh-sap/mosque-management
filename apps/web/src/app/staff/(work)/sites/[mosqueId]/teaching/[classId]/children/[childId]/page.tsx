'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { NoteInput } from '@mosque/contracts';
import { ChildNotes } from '@/components/staff/child-notes';
import { AreaField, Buttons, Empty, Loaded, Note, PageHead, Panel } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import {
  dayOf,
  educationKey,
  MARK,
  RELATION,
  taughtChildQuery,
  taughtNotesQuery,
} from '@/lib/staff-education';
import { useStaffForm } from '@/lib/staff-form';

export default function TaughtChildPage() {
  const { classId, childId } = useParams<{ classId: string; childId: string }>();
  const { mosqueId, base } = useSite();
  const query = useQuery(taughtChildQuery(mosqueId, classId, childId));
  const [writing, setWriting] = useState(false);
  const notes = useInfiniteQuery(taughtNotesQuery(mosqueId, classId, childId));
  return (
    <Loaded query={query}>
      {(c) => (
        <>
          <PageHead title={c.name}>
            <Link href={`${base}/teaching/${classId}`}>Back to the class</Link>
          </PageHead>
          <div className="grid gap-x-8 lg:grid-cols-2">
            <Panel title="Going home">
              <p className="whitespace-pre-line">
                May be collected by: <strong>{c.pickup}</strong>
              </p>
              <p className="mt-2 text-[0.93em] text-quiet">
                Anyone else? Keep the child with you and call the safeguarding lead.
              </p>
              <h3 className="mt-4 mb-1 text-lg">Who to call</h3>
              {c.guardians.length === 0 ? (
                <Note tone="alert">
                  No guardian is linked. Call the safeguarding lead if something happens.
                </Note>
              ) : (
                <ul>
                  {c.guardians.map((g, i) => (
                    <li key={i} className="py-1">
                      {g.name}, {RELATION[g.relation].toLowerCase()}
                      {g.phone ? (
                        <>
                          {' · '}
                          <a
                            href={`tel:${g.phone.replace(/[^\d+]/g, '')}`}
                            className="whitespace-nowrap"
                          >
                            {g.phone}
                          </a>
                        </>
                      ) : (
                        <span className="text-quiet"> · no phone number</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Attendance in this class">
              {c.marks.length === 0 ? (
                <Empty>Nothing is marked yet.</Empty>
              ) : (
                <ul className="divide-y divide-line border-y border-line">
                  {c.marks.map((m) => (
                    <li key={m.startsAt} className="flex justify-between gap-4 py-1.5">
                      <span>{dayOf(m.startsAt)}</span>
                      <span>{MARK[m.mark]}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          <Panel title="Notes">
            {writing ? (
              <Write classId={classId} childId={childId} onDone={() => setWriting(false)} />
            ) : (
              <button
                type="button"
                className="button button-main mb-4"
                onClick={() => setWriting(true)}
              >
                Write a note
              </button>
            )}
            <ChildNotes
              query={notes}
              empty="No note is written in this class."
              may={(n) => n.mine}
              withdraw={(noteId) =>
                ask(
                  api.POST('/v1/mosques/{mosqueId}/teaching/notes/{noteId}/withdrawal', {
                    params: { path: { mosqueId, noteId } },
                  }),
                )
              }
            />
          </Panel>
        </>
      )}
    </Loaded>
  );
}

/** Nothing is chosen for the teacher: who can read a note is decided each time. */
const READERS = [
  [
    'guardians',
    'Parents and guardians',
    'Everyone linked to this child, the teachers of this class and the safeguarding lead.',
  ],
  [
    'teachers',
    'Staff only',
    'The teachers of this class and the safeguarding lead. Never a guardian here, but a parent can ask the mosque for a copy of what is recorded about their child.',
  ],
] as const;

function Write({
  classId,
  childId,
  onDone,
}: {
  classId: string;
  childId: string;
  onDone: () => void;
}) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'NoteInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/teaching/classes/{classId}/children/{childId}/notes', {
          params: {
            path: { mosqueId, classId, childId },
            header: { 'idempotency-key': keyFor(body) },
          },
          body,
        }),
      ),
    { refresh: [educationKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<{ audience: string; body: string }, Shape<'NoteInput'>>(
    NoteInput,
    { audience: '', body: '' },
    { refused: send.error },
  );
  const { errors } = form.formState;
  return (
    <form
      noValidate
      aria-label="Write a note"
      className="mb-5"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <div className="mb-4">
        <Note tone="alert">
          Worried that a child is in danger? Do not write it here. Call the safeguarding lead now,
          or 999 in an emergency.
        </Note>
      </div>
      <fieldset className="mb-4" aria-describedby={errors.audience ? 'audience-error' : undefined}>
        <legend className="mb-1 font-semibold">Who can read it</legend>
        {READERS.map(([value, name, help]) => (
          <label key={value} className="flex min-h-11 max-w-2xl items-start gap-3 py-1.5">
            <input
              type="radio"
              value={value}
              className="mt-1 size-5 shrink-0 accent-leaf"
              {...form.register('audience')}
            />
            <span>
              <strong>{name}</strong>
              <span className="block text-[0.93em] text-quiet">{help}</span>
            </span>
          </label>
        ))}
        {errors.audience && (
          <p id="audience-error" className="font-medium text-alert">
            {errors.audience.message}
          </p>
        )}
      </fieldset>
      <AreaField
        label="Note"
        hint="Write what you saw, kindly and briefly. Do not name other children or write about health."
        maxLength={2000}
        rows={4}
        {...form.register('body')}
        error={errors.body?.message}
      />
      <Buttons act="Save the note" send={send} onDone={onDone} />
    </form>
  );
}
