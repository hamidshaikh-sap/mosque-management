'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ATTENDANCE_MARKS } from '@mosque/domain';
import { Empty, Loaded, Note, PageHead, Refusal, Submit } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useWrite, type Shape } from '@/lib/staff-api';
import { educationKey, MARK, registerQuery, type Mark } from '@/lib/staff-education';
import { momentText, spanText } from '@/lib/staff-time';

const EARLY_MS = 3_600_000;

export default function RegisterPage() {
  const { classId, lessonId } = useParams<{ classId: string; lessonId: string }>();
  const { mosqueId, base } = useSite();
  const register = useQuery(registerQuery(mosqueId, lessonId));
  return (
    <Loaded query={register}>
      {(r) => (
        <>
          <PageHead title={`Register: ${r.class.name}`}>
            <p>{spanText(r.lesson.startsAt, r.lesson.endsAt)}</p>
            <Link href={`${base}/teaching/${classId}`}>All lessons of this class</Link>
          </PageHead>
          {!r.open && (
            <div className="mb-5">
              <Note>
                {r.lesson.cancelled
                  ? 'This lesson is cancelled, so there is nothing to mark.'
                  : `You can mark this register from ${momentText(new Date(Date.parse(r.lesson.startsAt) - EARLY_MS).toISOString())}.`}
              </Note>
            </div>
          )}
          {r.children.length ? (
            <Marks register={r} classId={classId} />
          ) : (
            <Empty>No child is in this class. Ask the safeguarding lead.</Empty>
          )}
        </>
      )}
    </Loaded>
  );
}

function Marks({ register: r, classId }: { register: Shape<'Register'>; classId: string }) {
  const { mosqueId, base } = useSite();
  const [chosen, setChosen] = useState<Record<string, Mark>>({});
  const save = useWrite(
    (marks: { childId: string; mark: Mark }[]) =>
      ask(
        api.PUT('/v1/mosques/{mosqueId}/teaching/lessons/{lessonId}/register', {
          params: { path: { mosqueId, lessonId: r.lesson.id } },
          body: { marks },
        }),
      ),
    { refresh: [educationKey(mosqueId)], done: () => setChosen({}) },
  );
  // Only what differs is sent, so a second teacher does not undo the first one.
  const changed = r.children.flatMap((c) => {
    const mark = chosen[c.id];
    return mark && mark !== c.mark ? [{ childId: c.id, mark }] : [];
  });
  const unmarked = r.children.filter((c) => !(chosen[c.id] ?? c.mark));
  const put = (marks: Record<string, Mark>) => {
    save.reset();
    setChosen((now) => ({ ...now, ...marks }));
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!save.isPending && changed.length) save.mutate(changed);
      }}
    >
      <ul className="divide-y divide-line rounded-md border border-line bg-white">
        {r.children.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 sm:px-5">
            <Link
              className="me-auto inline-flex min-h-11 items-center font-semibold"
              href={`${base}/teaching/${classId}/children/${c.id}`}
            >
              {c.name}
            </Link>
            {r.open ? (
              <fieldset className="flex flex-wrap gap-x-1">
                <legend className="sr-only">{c.name}</legend>
                {ATTENDANCE_MARKS.map((mark) => (
                  <label
                    key={mark}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2.5 has-checked:bg-paper has-checked:font-semibold"
                  >
                    <input
                      type="radio"
                      name={c.id}
                      className="size-5 accent-leaf"
                      checked={(chosen[c.id] ?? c.mark) === mark}
                      onChange={() => put({ [c.id]: mark })}
                    />
                    {MARK[mark]}
                  </label>
                ))}
              </fieldset>
            ) : (
              c.mark && <span>{MARK[c.mark]}</span>
            )}
          </li>
        ))}
      </ul>
      {r.open && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
            {changed.length > 0 && <Submit busy={save.isPending}>Save the register</Submit>}
            {unmarked.length > 0 && (
              <button
                type="button"
                className="button"
                onClick={() => put(Object.fromEntries(unmarked.map((c) => [c.id, 'present'])))}
              >
                Mark the other {unmarked.length} present
              </button>
            )}
            <p role="status" className="font-semibold">
              {changed.length > 0
                ? `${changed.length} not saved yet`
                : save.isSuccess && 'Saved. Guardians can see it now.'}
            </p>
          </div>
          <div className="mt-4 empty:hidden">
            <Refusal error={save.error} />
          </div>
        </>
      )}
    </form>
  );
}
