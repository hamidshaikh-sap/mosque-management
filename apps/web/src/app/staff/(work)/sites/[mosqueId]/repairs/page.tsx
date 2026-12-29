'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { RepairAssignment, RepairClosure, RepairInput } from '@mosque/contracts';
import {
  AreaField,
  Buttons,
  CheckField,
  Empty,
  Loaded,
  More,
  PageHead,
  Panel,
  SelectField,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { itemsQuery, operationsKey, repairsQuery, roomsQuery } from '@/lib/staff-queries';
import { momentText } from '@/lib/staff-time';

type Repair = Shape<'Repair'>;

export default function Repairs() {
  const site = useSite();
  const [closed, setClosed] = useState(false);
  const [writing, setWriting] = useState(false);
  const repairs = useInfiniteQuery(repairsQuery(site.mosqueId, closed));
  return (
    <>
      <PageHead
        title="Repairs"
        action={
          !writing && (
            <button type="button" className="button button-main" onClick={() => setWriting(true)}>
              Report something
            </button>
          )
        }
      >
        What is broken or unsafe. Dangers come first. In an emergency call 999 before you write
        here.
      </PageHead>
      {writing && <Report onDone={() => setWriting(false)} />}
      <div role="group" aria-label="Which reports" className="mb-4 flex flex-wrap gap-3">
        {(
          [
            [false, 'Still to do'],
            [true, 'Closed'],
          ] as const
        ).map(([value, text]) => (
          <button
            key={text}
            type="button"
            aria-pressed={closed === value}
            className={`button ${closed === value ? 'button-main' : ''}`}
            onClick={() => setClosed(value)}
          >
            {text}
          </button>
        ))}
      </div>
      <Loaded query={repairs}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return <Empty>{closed ? 'Nothing was closed yet.' : 'Nothing needs repair.'}</Empty>;
          return (
            <>
              {all.map((r) => (
                <OneRepair key={r.id} repair={r} manage={site.may('facilities:manage')} />
              ))}
              <More query={repairs} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function OneRepair({ repair, manage }: { repair: Repair; manage: boolean }) {
  const [open, setOpen] = useState<'assign' | 'close' | null>(null);
  const { title, detail, danger, barrier, about, status } = repair;
  const done = () => setOpen(null);
  const named = <span className="sr-only">: {title}</span>;
  const marks = [danger && 'Somebody could be hurt.', barrier && 'It keeps someone out.']
    .filter(Boolean)
    .join(' ');
  return (
    <article
      className={`mb-4 rounded-md border bg-white p-4 sm:p-5 ${danger && status !== 'closed' ? 'border-alert' : 'border-line'}`}
    >
      <h2 className="text-lg">{title}</h2>
      {marks && (
        <p className={status === 'closed' ? 'text-quiet' : 'font-semibold text-alert'}>{marks}</p>
      )}
      {detail && <p className="whitespace-pre-line">{detail}</p>}
      <p className="text-quiet">
        {about && `${about}. `}Reported at {momentText(repair.reportedAt)} by {repair.reportedBy}.
      </p>
      {repair.assignedTo && <p>Who does it: {repair.assignedTo}</p>}
      {status !== 'closed' && !repair.assignedTo && <p>Nobody has it yet.</p>}
      {repair.closedAt && (
        <p>
          Closed at {momentText(repair.closedAt)}: {repair.outcome}
        </p>
      )}
      {manage && status !== 'closed' && !open && (
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" className="button" onClick={() => setOpen('assign')}>
            {repair.assignedTo ? 'Give it to someone else' : 'Say who does it'}
            {named}
          </button>
          <button type="button" className="button button-main" onClick={() => setOpen('close')}>
            Close{named}
          </button>
        </div>
      )}
      <div className="mt-4 empty:hidden">
        {open === 'assign' && <Assign repair={repair} onDone={done} />}
        {open === 'close' && <Close repair={repair} onDone={done} />}
      </div>
    </article>
  );
}

function Assign({ repair, onDone }: { repair: Repair; onDone: () => void }) {
  const { mosqueId } = useSite();
  const send = useWrite(
    (body: Shape<'RepairAssignment'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/repairs/{repairId}/assignment', {
          params: { path: { mosqueId, repairId: repair.id } },
          body,
        }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<{ to: string }, Shape<'RepairAssignment'>>(
    RepairAssignment,
    { to: repair.assignedTo ?? '' },
    { refused: send.error },
  );
  return (
    <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
      <TextField
        label="Who does it"
        hint="A person or a firm. They are not told from here, so call them."
        maxLength={120}
        {...form.register('to')}
        error={form.formState.errors.to?.message}
      />
      <Buttons act="Save" send={send} onDone={onDone} />
    </form>
  );
}

function Close({ repair, onDone }: { repair: Repair; onDone: () => void }) {
  const { mosqueId } = useSite();
  const send = useWrite(
    (body: Shape<'RepairClosure'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/repairs/{repairId}/closure', {
          params: { path: { mosqueId, repairId: repair.id } },
          body,
        }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<{ outcome: string }, Shape<'RepairClosure'>>(
    RepairClosure,
    { outcome: '' },
    { refused: send.error },
  );
  return (
    <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
      <TextField
        label="What was done"
        hint="A closed report stays closed. Report it again if it comes back."
        maxLength={400}
        {...form.register('outcome')}
        error={form.formState.errors.outcome?.message}
      />
      <Buttons act="Close the report" send={send} onDone={onDone} />
    </form>
  );
}

interface Typed {
  title: string;
  detail: string;
  danger: boolean;
  barrier: boolean;
  /** `room:` or `item:` and its number, because a report is about one of them at most. */
  about: string;
}
function Report({ onDone }: { onDone: () => void }) {
  const { mosqueId } = useSite();
  const rooms = useInfiniteQuery(roomsQuery(mosqueId));
  const items = useInfiniteQuery(itemsQuery(mosqueId));
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'RepairInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/repairs', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Typed, Shape<'RepairInput'>>(
    RepairInput,
    { title: '', detail: '', danger: false, barrier: false, about: '' },
    {
      refused: send.error,
      shape: ({ about, detail, ...rest }) => {
        const [what, id = null] = about.split(':');
        return {
          ...rest,
          detail: detail.trim() || null,
          roomId: what === 'room' ? id : null,
          itemId: what === 'item' ? id : null,
        };
      },
    },
  );
  const { errors } = form.formState;
  const named = (list: {
    data?: { pages: { items: { id: string; name: string }[] }[] } | undefined;
  }) => list.data?.pages.flatMap((p) => p.items) ?? [];
  const groups = [
    ['room', 'Rooms', named(rooms)],
    ['item', 'Equipment', named(items)],
  ] as const;
  return (
    <Panel title="Report something">
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="What is wrong"
          maxLength={120}
          {...form.register('title')}
          error={errors.title?.message}
        />
        <AreaField
          label="More about it"
          hint="Where exactly, and since when. Do not name people."
          optional
          maxLength={1000}
          {...form.register('detail')}
          error={errors.detail?.message}
        />
        <SelectField label="Where or what" optional {...form.register('about')}>
          <option value="">Something else</option>
          {groups.map(([key, label, list]) => (
            <optgroup key={key} label={label}>
              {list.map((x) => (
                <option key={x.id} value={`${key}:${x.id}`}>
                  {x.name}
                </option>
              ))}
            </optgroup>
          ))}
        </SelectField>
        <CheckField
          label="Somebody could be hurt"
          hint="Keep people away from it first. The report goes to the top of the list."
          {...form.register('danger')}
        />
        <CheckField
          label="It keeps someone from getting in or taking part"
          hint="For example a lift, a ramp, a washroom or a hearing loop."
          {...form.register('barrier')}
        />
        <Buttons act="Report it" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}
