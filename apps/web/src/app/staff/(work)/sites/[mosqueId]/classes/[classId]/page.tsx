'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChildInput, ClassUpdate, TeacherAssignment } from '@mosque/contracts';
import { addDays } from '@mosque/domain';
import {
  AreaField,
  Buttons,
  Confirm,
  DateField,
  Empty,
  Loaded,
  More,
  Note,
  PageHead,
  Panel,
  SelectField,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import {
  classChildrenQuery,
  classLessonsQuery,
  classQuery,
  dayOf,
  educationKey,
  lastDayText,
  teachersQuery,
  termText,
  timesText,
  type Lesson,
  type StaffClass,
} from '@/lib/staff-education';
import { useStaffForm } from '@/lib/staff-form';
import { endOfDate, spanText, today } from '@/lib/staff-time';

export default function OneClass() {
  const { classId } = useParams<{ classId: string }>();
  const { mosqueId, base } = useSite();
  const query = useQuery(classQuery(mosqueId, classId));
  const [changing, setChanging] = useState(false);
  return (
    <Loaded query={query}>
      {(c) => (
        <>
          <PageHead
            title={c.name}
            action={
              !changing && (
                <button type="button" className="button" onClick={() => setChanging(true)}>
                  Change name or place
                </button>
              )
            }
          >
            <p>
              {timesText(c)}. {termText(c)}.
            </p>
            <Link href={`${base}/classes`}>All classes</Link>
          </PageHead>
          {changing && <Change klass={c} onDone={() => setChanging(false)} />}
          <div className="grid gap-x-8 lg:grid-cols-[3fr_2fr]">
            <Children klass={c} />
            <div>
              <Teachers klass={c} />
              <Lessons klass={c} />
            </div>
          </div>
        </>
      )}
    </Loaded>
  );
}

function Change({ klass, onDone }: { klass: StaffClass; onDone: () => void }) {
  const { mosqueId } = useSite();
  const send = useWrite(
    (body: Shape<'ClassUpdate'>) =>
      ask(
        api.PUT('/v1/mosques/{mosqueId}/classes/{classId}', {
          params: { path: { mosqueId, classId: klass.id } },
          body,
        }),
      ),
    { refresh: [educationKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Shape<'ClassUpdate'>, Shape<'ClassUpdate'>>(
    ClassUpdate,
    { name: klass.name, place: klass.place },
    { refused: send.error },
  );
  const { errors } = form.formState;
  return (
    <Panel title="Change name or place">
      <p className="mb-3">
        The days and hours stay. For other days, start a new class and move the children.
      </p>
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="Name"
          maxLength={80}
          {...form.register('name')}
          error={errors.name?.message}
        />
        <TextField
          label="Where it meets"
          maxLength={80}
          {...form.register('place')}
          error={errors.place?.message}
        />
        <Buttons act="Save" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}

const SOON = 30;
function Children({ klass }: { klass: StaffClass }) {
  const { mosqueId, base } = useSite();
  const [past, setPast] = useState(false);
  const [adding, setAdding] = useState(false);
  const children = useInfiniteQuery(classChildrenQuery(mosqueId, klass.id, past));
  const soon = endOfDate(addDays(today(), SOON)) ?? '';
  return (
    <Panel title="Children">
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        {!adding && (
          <button type="button" className="button button-main" onClick={() => setAdding(true)}>
            Add a child
          </button>
        )}
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-5 accent-leaf"
            checked={past}
            onChange={(e) => setPast(e.target.checked)}
          />
          Show those who left
        </label>
      </div>
      {adding && <AddChild classId={klass.id} onDone={() => setAdding(false)} />}
      <Loaded query={children}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return (
              <Empty>{past ? 'Nobody has left this class.' : 'No child is in this class.'}</Empty>
            );
          return (
            <>
              <ul className="divide-y divide-line border-y border-line">
                {all.map((c) => (
                  <li key={c.id} className="py-2.5">
                    <Link
                      href={`${base}/children/${c.id}`}
                      className="inline-flex min-h-6 items-center font-semibold"
                    >
                      {c.name}
                    </Link>
                    <span className="block text-[0.93em] text-quiet">
                      {c.leftClassAt ? (
                        `Left ${dayOf(c.leftClassAt)}`
                      ) : c.guardians === 0 ? (
                        <strong className="text-alert">No guardian is linked</strong>
                      ) : (
                        <>
                          {c.guardians === 1 ? '1 guardian' : `${c.guardians} guardians`}
                          {c.nextEnd !== null && c.nextEnd <= soon && (
                            <strong className="text-alert">
                              {`. A link ends after ${lastDayText(c.nextEnd)}`}
                            </strong>
                          )}
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <More query={children} />
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

function AddChild({ classId, onDone }: { classId: string; onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'ChildInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/classes/{classId}/children', {
          params: { path: { mosqueId, classId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [educationKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Shape<'ChildInput'>, Shape<'ChildInput'>>(
    ChildInput,
    { name: '', pickup: '' },
    { refused: send.error },
  );
  const { errors } = form.formState;
  return (
    <form
      noValidate
      aria-label="Add a child"
      className="mb-4 border-t border-line pt-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <TextField
        label="Name of the child"
        hint="The name the class uses. Do not add a date of birth, a photograph or health details."
        maxLength={80}
        {...form.register('name')}
        error={errors.name?.message}
      />
      <AreaField
        label="Who may collect the child"
        hint="The teacher reads this at the door. Guardians do not see it."
        maxLength={300}
        {...form.register('pickup')}
        error={errors.pickup?.message}
      />
      <Buttons act="Add the child" send={send} onDone={onDone} />
    </form>
  );
}

function Teachers({ klass }: { klass: StaffClass }) {
  const { mosqueId } = useSite();
  const [giving, setGiving] = useState(false);
  const end = useWrite(
    (assignmentId: string) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/classes/{classId}/teachers/{assignmentId}/end', {
          params: { path: { mosqueId, classId: klass.id, assignmentId } },
        }),
      ),
    { refresh: [educationKey(mosqueId)] },
  );
  return (
    <Panel title="Teachers">
      {klass.teachers.length === 0 && (
        <Note>No teacher can open this class, so nobody can mark its register.</Note>
      )}
      <ul className="divide-y divide-line border-line [&:not(:empty)]:border-y">
        {klass.teachers.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
            <span className="me-auto">
              <strong>{t.name}</strong>
              <span className="block text-[0.93em] text-quiet">Until {lastDayText(t.until)}</span>
            </span>
            <Confirm
              open={
                <>
                  End<span className="sr-only">: {t.name}</span>
                </>
              }
              title={`Take the class from ${t.name}?`}
              act="End it now"
              busy={end.isPending}
              run={() => end.mutateAsync(t.id)}
            >
              <p>
                They lose the class, its children and its notes at once. What they wrote stays, and
                you can still read it.
              </p>
            </Confirm>
          </li>
        ))}
      </ul>
      {giving ? (
        <Give klass={klass} onDone={() => setGiving(false)} />
      ) : (
        <button type="button" className="button mt-3" onClick={() => setGiving(true)}>
          Give it to a teacher
        </button>
      )}
    </Panel>
  );
}

function Give({ klass, onDone }: { klass: StaffClass; onDone: () => void }) {
  const { mosqueId, may, base } = useSite();
  const teachers = useInfiniteQuery(teachersQuery(mosqueId));
  const send = useWrite(
    (body: Shape<'TeacherAssignment'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/classes/{classId}/teachers', {
          params: { path: { mosqueId, classId: klass.id } },
          body,
        }),
      ),
    { refresh: [educationKey(mosqueId)], done: onDone },
  );
  const year = addDays(today(), 365);
  const form = useStaffForm<Shape<'TeacherAssignment'>, Shape<'TeacherAssignment'>>(
    TeacherAssignment,
    { personId: '', until: klass.lastDate < year ? klass.lastDate : year },
    { refused: send.error },
  );
  const { errors } = form.formState;
  return (
    <Loaded query={teachers}>
      {({ pages }) => {
        const all = pages.flatMap((p) => p.items);
        if (!all.length)
          return (
            <Note>
              Nobody holds the teacher role.{' '}
              {may('site:grants') ? (
                <Link href={`${base}/people`}>Invite a teacher first.</Link>
              ) : (
                'Ask a site administrator to invite one.'
              )}
            </Note>
          );
        return (
          <form
            noValidate
            aria-label="Give the class to a teacher"
            className="mt-4"
            onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
          >
            <SelectField
              label="Teacher"
              {...form.register('personId')}
              error={errors.personId?.message}
            >
              <option value="">Choose…</option>
              {all.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </SelectField>
            <More query={teachers} />
            <DateField
              label="Last day"
              hint="A year at most. Access ends by itself after it."
              chosen={form.watch('until')}
              {...form.register('until')}
              error={errors.until?.message}
            />
            <Buttons act="Give the class" send={send} onDone={onDone} />
          </form>
        );
      }}
    </Loaded>
  );
}

function Lessons({ klass }: { klass: StaffClass }) {
  const { mosqueId } = useSite();
  const lessons = useInfiniteQuery(classLessonsQuery(mosqueId, klass.id));
  return (
    <Panel title="Coming lessons">
      <Loaded query={lessons}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length) return <Empty>No lesson is left.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line border-y border-line">
                {all.map((l) => (
                  <OneLesson key={l.id} lesson={l} />
                ))}
              </ul>
              <More query={lessons} />
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

function OneLesson({ lesson }: { lesson: Lesson }) {
  const { mosqueId } = useSite();
  const when = spanText(lesson.startsAt, lesson.endsAt);
  const cancel = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/lessons/{lessonId}/cancellation', {
          params: { path: { mosqueId, lessonId: lesson.id } },
        }),
      ),
    { refresh: [educationKey(mosqueId)] },
  );
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
      <span className="me-auto">
        {when}
        {lesson.cancelled && <strong className="block text-alert">Cancelled</strong>}
      </span>
      {!lesson.cancelled && (
        <Confirm
          open={
            <>
              Cancel<span className="sr-only">: {when}</span>
            </>
          }
          title="Cancel this lesson?"
          act="Cancel it now"
          busy={cancel.isPending}
          run={() => cancel.mutateAsync(undefined)}
        >
          <p>
            Guardians see it on their page, but no message is sent. Call them when it is close. A
            cancelled lesson cannot come back.
          </p>
        </Confirm>
      )}
    </li>
  );
}
