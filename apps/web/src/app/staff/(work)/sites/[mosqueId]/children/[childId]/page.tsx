'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChildInput, GuardianInput, GuardianRenewal } from '@mosque/contracts';
import { addDays, GUARDIAN_PROOFS, GUARDIAN_RELATIONS } from '@mosque/domain';
import { ChildNotes } from '@/components/staff/child-notes';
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
  Refusal,
  SelectField,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useWrite, type Shape } from '@/lib/staff-api';
import {
  childNotesQuery,
  childQuery,
  classesQuery,
  dayOf,
  educationKey,
  lastDayText,
  PROOF,
  RELATION,
  type StaffChild,
} from '@/lib/staff-education';
import { useStaffForm } from '@/lib/staff-form';
import { momentText, shortDate, today } from '@/lib/staff-time';

type Guardian = StaffChild['guardians'][number];
type Placed = StaffChild['places'][number];

export default function OneChild() {
  const { childId } = useParams<{ childId: string }>();
  const { mosqueId } = useSite();
  const query = useQuery(childQuery(mosqueId, childId));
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
                  Change name or collection
                </button>
              )
            }
          >
            <span className="whitespace-pre-line">May be collected by: {c.pickup}</span>
          </PageHead>
          {c.leftAt && (
            <div className="mb-6">
              <Note>
                In no class since {dayOf(c.leftAt)}. Everything about this child is erased a year
                after that day.
              </Note>
            </div>
          )}
          {changing && <Change child={c} onDone={() => setChanging(false)} />}
          <Guardians child={c} />
          <Places child={c} />
          <Notes childId={c.id} />
        </>
      )}
    </Loaded>
  );
}

function Change({ child, onDone }: { child: StaffChild; onDone: () => void }) {
  const { mosqueId } = useSite();
  const send = useWrite(
    (body: Shape<'ChildInput'>) =>
      ask(
        api.PUT('/v1/mosques/{mosqueId}/children/{childId}', {
          params: { path: { mosqueId, childId: child.id } },
          body,
        }),
      ),
    { refresh: [educationKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Shape<'ChildInput'>, Shape<'ChildInput'>>(
    ChildInput,
    { name: child.name, pickup: child.pickup },
    { refused: send.error },
  );
  const { errors } = form.formState;
  return (
    <Panel title="Change name or collection">
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="Name of the child"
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
        <Buttons act="Save" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}

function Guardians({ child }: { child: StaffChild }) {
  const [linking, setLinking] = useState(false);
  const open = child.guardians.filter((g) => g.open);
  const ended = child.guardians.filter((g) => !g.open);
  return (
    <Panel title="Parents and guardians">
      <p className="mb-3 max-w-2xl text-quiet">
        Each of them sees the classes, the attendance and the notes written for guardians. They see
        neither who may collect the child nor who else is linked.
      </p>
      {open.length === 0 && (
        <div className="mb-3">
          <Note>Nobody is linked, so no parent can see this child’s records.</Note>
        </div>
      )}
      <ul className="divide-y divide-line border-line [&:not(:empty)]:border-y">
        {open.map((g) => (
          <OneGuardian key={g.id} childId={child.id} guardian={g} />
        ))}
      </ul>
      {linking ? (
        <LinkGuardian childId={child.id} onDone={() => setLinking(false)} />
      ) : (
        <button type="button" className="button button-main mt-4" onClick={() => setLinking(true)}>
          Link a parent or guardian
        </button>
      )}
      {ended.length > 0 && (
        <details className="mt-4">
          <summary className="min-h-11 cursor-pointer py-2.5">Ended links ({ended.length})</summary>
          <ul className="divide-y divide-line border-y border-line text-[0.93em]">
            {ended.map((g) => (
              <li key={g.id} className="py-2">
                {g.name}, {RELATION[g.relation].toLowerCase()}. Checked by {g.verifiedBy}{' '}
                {dayOf(g.verifiedAt)}.{' '}
                {g.endedAt
                  ? `Ended ${momentText(g.endedAt)}.`
                  : `Ran out after ${lastDayText(g.until)}.`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

function OneGuardian({ childId, guardian: g }: { childId: string; guardian: Guardian }) {
  const { mosqueId } = useSite();
  const [renewing, setRenewing] = useState(false);
  const end = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/children/{childId}/guardians/{linkId}/end', {
          params: { path: { mosqueId, childId, linkId: g.id } },
        }),
      ),
    { refresh: [educationKey(mosqueId)] },
  );
  const named = <span className="sr-only">: {g.name}</span>;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="me-auto">
          <strong>{g.name}</strong>, {RELATION[g.relation].toLowerCase()}
          {g.phone && (
            <>
              {' · '}
              <a href={`tel:${g.phone.replace(/[^\d+]/g, '')}`} className="whitespace-nowrap">
                {g.phone}
              </a>
            </>
          )}
          <span className="block text-[0.93em] text-quiet">
            {PROOF[g.proof]} seen by {g.verifiedBy} on {dayOf(g.verifiedAt)}. Until{' '}
            {lastDayText(g.until)}.
          </span>
        </div>
        {!renewing && (
          <button type="button" className="button" onClick={() => setRenewing(true)}>
            Check again{named}
          </button>
        )}
        <Confirm
          open={<>End now{named}</>}
          title={`End the link of ${g.name}?`}
          act="End it now"
          busy={end.isPending}
          run={() => end.mutateAsync(undefined)}
        >
          <p>
            They lose every record of this child at once. If a court or the council told you to do
            this, also change who may collect the child.
          </p>
        </Confirm>
      </div>
      {renewing && <Renew childId={childId} guardian={g} onDone={() => setRenewing(false)} />}
    </li>
  );
}

const YEAR = 365;
const orNone = (phone: string) => phone.trim() || null;
const PROOFS = (
  <>
    <option value="">Choose…</option>
    {GUARDIAN_PROOFS.map((p) => (
      <option key={p} value={p}>
        {PROOF[p]}
      </option>
    ))}
  </>
);
const PROOF_HINT = 'See it in person. Do not keep a copy and do not write down its number.';

interface Checked {
  proof: string;
  phone: string;
  until: string;
}
function Renew({
  childId,
  guardian: g,
  onDone,
}: {
  childId: string;
  guardian: Guardian;
  onDone: () => void;
}) {
  const { mosqueId } = useSite();
  const send = useWrite(
    (body: Shape<'GuardianRenewal'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/children/{childId}/guardians/{linkId}/renewal', {
          params: { path: { mosqueId, childId, linkId: g.id } },
          body,
        }),
      ),
    { refresh: [educationKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Checked, Shape<'GuardianRenewal'>>(
    GuardianRenewal,
    { proof: '', phone: g.phone ?? '', until: addDays(today(), YEAR) },
    { refused: send.error, shape: ({ phone, ...v }) => ({ ...v, phone: orNone(phone) }) },
  );
  const { errors } = form.formState;
  return (
    <form
      noValidate
      aria-label={`Check ${g.name} again`}
      className="mt-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <SelectField
        label="What you saw"
        hint={PROOF_HINT}
        {...form.register('proof')}
        error={errors.proof?.message}
      >
        {PROOFS}
      </SelectField>
      <TextField
        type="tel"
        label="Phone"
        optional
        hint="For the teacher, if something happens."
        {...form.register('phone')}
        error={errors.phone?.message}
      />
      <DateField
        label="Last day"
        hint="A year at most. The link ends by itself after it."
        chosen={form.watch('until')}
        {...form.register('until')}
        error={errors.until?.message}
      />
      <Buttons act="Save the new check" send={send} onDone={onDone} />
    </form>
  );
}

/** First who it is, then what was checked. The name stops a wrong code from linking a stranger. */
function LinkGuardian({ childId, onDone }: { childId: string; onDone: () => void }) {
  const { mosqueId } = useSite();
  const [found, setFound] = useState<{ code: string; name: string } | null>(null);
  const [code, setCode] = useState('');
  const find = useWrite(
    async (typed: string) => ({
      code: typed,
      ...(await ask(
        api.POST('/v1/mosques/{mosqueId}/introductions/search', {
          params: { path: { mosqueId } },
          body: { code: typed },
        }),
      )),
    }),
    { done: setFound },
  );
  if (found) return <LinkDetails childId={childId} found={found} onDone={onDone} />;
  return (
    <form
      noValidate
      aria-label="Find a parent or guardian"
      className="mt-4 border-t border-line pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!find.isPending) find.mutate(code.replace(/\s/g, ''));
      }}
    >
      <p className="mb-3 max-w-2xl">
        Do this only while they stand in front of you with their papers. Ask them to sign in on
        their own phone, open the classes page of this mosque, and show you their code.
      </p>
      <TextField
        label="Their code"
        hint="Six letters and numbers."
        maxLength={12}
        autoCapitalize="characters"
        spellCheck={false}
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <Refusal error={find.error} />
      <div className="mt-3 flex flex-wrap gap-3">
        <Submit busy={find.isPending}>Find them</Submit>
        <button type="button" className="button" onClick={onDone}>
          Go back
        </button>
      </div>
    </form>
  );
}

/** The first form is gone by then, so the keyboard and a screen reader go on from the name. */
const focus = (node: HTMLElement | null) => node?.focus();

function LinkDetails({
  childId,
  found,
  onDone,
}: {
  childId: string;
  found: { code: string; name: string };
  onDone: () => void;
}) {
  const { mosqueId } = useSite();
  const send = useWrite(
    (body: Shape<'GuardianInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/children/{childId}/guardians', {
          params: { path: { mosqueId, childId } },
          body,
        }),
      ),
    { refresh: [educationKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Checked & { relation: string }, Shape<'GuardianInput'>>(
    GuardianInput,
    { relation: '', proof: '', phone: '', until: addDays(today(), YEAR) },
    {
      refused: send.error,
      shape: ({ phone, ...v }) => ({ ...v, code: found.code, phone: orNone(phone) }),
    },
  );
  const { errors } = form.formState;
  return (
    <form
      noValidate
      aria-label="Link a parent or guardian"
      className="mt-4 border-t border-line pt-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <p ref={focus} tabIndex={-1} className="mb-3 max-w-2xl outline-none">
        This code belongs to <strong>{found.name}</strong>. Stop here if that is not the person in
        front of you.
      </p>
      <SelectField
        label="Who they are to the child"
        {...form.register('relation')}
        error={errors.relation?.message}
      >
        <option value="">Choose…</option>
        {GUARDIAN_RELATIONS.map((r) => (
          <option key={r} value={r}>
            {RELATION[r]}
          </option>
        ))}
      </SelectField>
      <SelectField
        label="What you saw"
        hint={PROOF_HINT}
        {...form.register('proof')}
        error={errors.proof?.message}
      >
        {PROOFS}
      </SelectField>
      <TextField
        type="tel"
        label="Phone"
        optional
        hint="For the teacher, if something happens."
        {...form.register('phone')}
        error={errors.phone?.message}
      />
      <DateField
        label="Last day"
        hint="A year at most. The link ends by itself after it."
        chosen={form.watch('until')}
        {...form.register('until')}
        error={errors.until?.message}
      />
      <Buttons act={`Link ${found.name}`} send={send} onDone={onDone} />
    </form>
  );
}

function Places({ child }: { child: StaffChild }) {
  const [moving, setMoving] = useState<Placed | 'add' | null>(null);
  const current = child.places.filter((p) => !p.endedAt);
  const past = child.places.filter((p) => p.endedAt);
  return (
    <Panel title="Classes">
      <ul className="divide-y divide-line border-line [&:not(:empty)]:border-y">
        {current.map((p) => (
          <OnePlace key={p.id} childId={child.id} place={p} onMove={() => setMoving(p)} />
        ))}
      </ul>
      {moving ? (
        <Move
          key={moving === 'add' ? 'add' : moving.id}
          child={child}
          from={moving === 'add' ? null : moving}
          onDone={() => setMoving(null)}
        />
      ) : (
        <button type="button" className="button mt-3" onClick={() => setMoving('add')}>
          Add to {current.length ? 'another' : 'a'} class
        </button>
      )}
      {past.length > 0 && (
        <p className="mt-3 text-[0.93em] text-quiet">
          Before:{' '}
          {past
            .map((p) => `${p.className} (until ${p.endedAt ? dayOf(p.endedAt) : ''})`)
            .join(', ')}
          .
        </p>
      )}
    </Panel>
  );
}

const placement = (mosqueId: string, childId: string) => (body: Shape<'ChildPlacement'>) =>
  ask(
    api.POST('/v1/mosques/{mosqueId}/children/{childId}/placement', {
      params: { path: { mosqueId, childId } },
      body,
    }),
  );

function OnePlace({
  childId,
  place: p,
  onMove,
}: {
  childId: string;
  place: Placed;
  onMove: () => void;
}) {
  const { mosqueId, base } = useSite();
  const send = useWrite(placement(mosqueId, childId), { refresh: [educationKey(mosqueId)] });
  const named = <span className="sr-only">: {p.className}</span>;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
      <span className="me-auto">
        <Link className="font-semibold" href={`${base}/classes/${p.classId}`}>
          {p.className}
        </Link>
        <span className="block text-[0.93em] text-quiet">Since {dayOf(p.joinedAt)}</span>
      </span>
      <button type="button" className="button" onClick={onMove}>
        Move{named}
      </button>
      <Confirm
        open={<>Leave{named}</>}
        title={`End the place in ${p.className}?`}
        act="End it now"
        busy={send.isPending}
        run={() => send.mutateAsync({ from: p.id, to: null })}
      >
        <p>
          The teachers of this class can no longer open this child at once. Guardians still see what
          was recorded, until their link ends.
        </p>
      </Confirm>
    </li>
  );
}

function Move({
  child,
  from,
  onDone,
}: {
  child: StaffChild;
  from: Placed | null;
  onDone: () => void;
}) {
  const { mosqueId } = useSite();
  const [to, setTo] = useState('');
  const classes = useInfiniteQuery(classesQuery(mosqueId));
  const send = useWrite(placement(mosqueId, child.id), {
    refresh: [educationKey(mosqueId)],
    done: onDone,
  });
  const here = new Set(child.places.filter((p) => !p.endedAt).map((p) => p.classId));
  return (
    <Loaded query={classes}>
      {({ pages }) => {
        const open = pages
          .flatMap((p) => p.items)
          .filter((c) => !here.has(c.id) && c.lastDate >= today());
        return (
          <form
            aria-label={from ? `Move from ${from.className}` : 'Add to a class'}
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!send.isPending && to) send.mutate({ from: from?.id ?? null, to });
            }}
          >
            {open.length ? (
              <SelectField
                label={from ? `Move from ${from.className} to` : 'Class to join'}
                hint={
                  from
                    ? 'The old teacher loses this child at once. The new one starts without the old notes: tell them what they need to know.'
                    : undefined
                }
                required
                value={to}
                onChange={(e) => setTo(e.target.value)}
              >
                <option value="">Choose…</option>
                {open.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}, until {shortDate(c.lastDate)}
                  </option>
                ))}
              </SelectField>
            ) : (
              <Empty>No other class is running.</Empty>
            )}
            <More query={classes} />
            <Refusal error={send.error} />
            <div className="mt-3 flex flex-wrap gap-3">
              {open.length > 0 && (
                <Submit busy={send.isPending}>
                  {from ? 'Move the child' : 'Add to the class'}
                </Submit>
              )}
              <button type="button" className="button" onClick={onDone}>
                Go back
              </button>
            </div>
          </form>
        );
      }}
    </Loaded>
  );
}

function Notes({ childId }: { childId: string }) {
  const { mosqueId } = useSite();
  const notes = useInfiniteQuery(childNotesQuery(mosqueId, childId));
  return (
    <Panel title="Notes by teachers">
      <ChildNotes
        query={notes}
        empty="No teacher has written about this child."
        may={() => true}
        withdraw={(noteId) =>
          ask(
            api.POST('/v1/mosques/{mosqueId}/notes/{noteId}/withdrawal', {
              params: { path: { mosqueId, noteId } },
            }),
          )
        }
      />
    </Panel>
  );
}
