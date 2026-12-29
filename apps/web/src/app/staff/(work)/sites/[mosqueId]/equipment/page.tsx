'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ItemUpdate, LoanInput } from '@mosque/contracts';
import {
  Buttons,
  CheckField,
  DateField,
  Empty,
  Loaded,
  More,
  PageHead,
  Panel,
  Refusal,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { itemsQuery, operationsKey } from '@/lib/staff-queries';
import { shortDate } from '@/lib/staff-time';

type Item = Shape<'StaffItem'>;

export default function Equipment() {
  const site = useSite();
  const manage = site.may('facilities:manage');
  const items = useInfiniteQuery(itemsQuery(site.mosqueId));
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHead
        title="Equipment"
        action={
          manage &&
          !adding && (
            <button type="button" className="button button-main" onClick={() => setAdding(true)}>
              Add equipment
            </button>
          )
        }
      >
        Who has what, and when it comes back. A borrower’s name is deleted 90 days after the return.
      </PageHead>
      {adding && <ItemForm title="Add equipment" onDone={() => setAdding(false)} />}
      <Loaded query={items}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return (
              <Empty>
                {manage
                  ? 'No equipment is listed. Add the first item.'
                  : 'No equipment is listed. Ask the caretaker to add it.'}
              </Empty>
            );
          return (
            <>
              <ul className="divide-y divide-line rounded-md border border-line bg-white">
                {all.map((i) => (
                  <OneItem key={i.id} item={i} manage={manage} />
                ))}
              </ul>
              <More query={items} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function OneItem({ item, manage }: { item: Item; manage: boolean }) {
  const { mosqueId } = useSite();
  const [open, setOpen] = useState<'change' | 'lend' | null>(null);
  const { id, name, keptAt, inUse, loan } = item;
  const done = () => setOpen(null);
  const back = useWrite(
    (loanId: string) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/equipment/{itemId}/loans/{loanId}/return', {
          params: { path: { mosqueId, itemId: id, loanId } },
        }),
      ),
    { refresh: [operationsKey(mosqueId)] },
  );
  const named = <span className="sr-only">: {name}</span>;
  return (
    <li className="p-4 sm:px-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="me-auto">
          <h2 className="text-lg">{name}</h2>
          <p className="text-quiet">
            {inUse ? '' : 'Not in use. '}Kept at: {keptAt}
          </p>
          {loan && (
            <p className={loan.overdue ? 'font-semibold text-alert' : ''}>
              {loan.overdue ? 'Late. ' : ''}With {loan.borrower} until {shortDate(loan.dueOn)}
              {loan.phone && (
                <>
                  {' · '}
                  <a
                    href={`tel:${loan.phone.replace(/[^\d+]/g, '')}`}
                    className="whitespace-nowrap"
                  >
                    {loan.phone}
                  </a>
                </>
              )}
            </p>
          )}
        </div>
        {loan && (
          <Submit type="button" busy={back.isPending} onClick={() => back.mutate(loan.id)}>
            It is back{named}
          </Submit>
        )}
        {!loan && inUse && open !== 'lend' && (
          <button type="button" className="button button-main" onClick={() => setOpen('lend')}>
            Lend{named}
          </button>
        )}
        {manage && open !== 'change' && (
          <button type="button" className="button" onClick={() => setOpen('change')}>
            Change{named}
          </button>
        )}
      </div>
      <Refusal error={back.error} />
      <div className="mt-4 empty:hidden">
        {open === 'lend' && <Lend item={item} onDone={done} />}
        {open === 'change' && <ItemForm title={`Change ${name}`} item={item} onDone={done} />}
      </div>
    </li>
  );
}

function Lend({ item, onDone }: { item: Item; onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'LoanInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/equipment/{itemId}/loans', {
          params: {
            path: { mosqueId, itemId: item.id },
            header: { 'idempotency-key': keyFor(body) },
          },
          body,
        }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<{ borrower: string; phone: string; dueOn: string }, Shape<'LoanInput'>>(
    LoanInput,
    { borrower: '', phone: '', dueOn: '' },
    { refused: send.error, shape: ({ phone, ...v }) => ({ ...v, phone: phone.trim() || null }) },
  );
  const { errors } = form.formState;
  return (
    <Panel title={`Lend ${item.name}`}>
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="Who takes it"
          maxLength={120}
          {...form.register('borrower')}
          error={errors.borrower?.message}
        />
        <TextField
          type="tel"
          label="Phone"
          optional
          hint="Only to ask for it back."
          {...form.register('phone')}
          error={errors.phone?.message}
        />
        <DateField
          label="Back by"
          chosen={form.watch('dueOn')}
          {...form.register('dueOn')}
          error={errors.dueOn?.message}
        />
        <Buttons act="Lend it" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}

function ItemForm({ title, item, onDone }: { title: string; item?: Item; onDone: () => void }) {
  const { mosqueId } = useSite();
  const send = useWrite(
    ({ inUse, ...body }: Shape<'ItemUpdate'>) =>
      ask(
        item
          ? api.PUT('/v1/mosques/{mosqueId}/equipment/{itemId}', {
              params: { path: { mosqueId, itemId: item.id } },
              body: { ...body, inUse },
            })
          : api.POST('/v1/mosques/{mosqueId}/equipment', { params: { path: { mosqueId } }, body }),
      ),
    { refresh: [operationsKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Shape<'ItemUpdate'>, Shape<'ItemUpdate'>>(
    ItemUpdate,
    { name: item?.name ?? '', keptAt: item?.keptAt ?? '', inUse: item?.inUse ?? true },
    { refused: send.error },
  );
  const { errors } = form.formState;
  return (
    <Panel title={title}>
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="Name"
          hint="Two of the same kind need two names, such as “Projector 1”."
          maxLength={80}
          {...form.register('name')}
          error={errors.name?.message}
        />
        <TextField
          label="Where it is kept"
          maxLength={120}
          {...form.register('keptAt')}
          error={errors.keptAt?.message}
        />
        {item && (
          <CheckField
            label="In use"
            hint="Untick this when it is broken, sold or lost."
            {...form.register('inUse')}
          />
        )}
        <Buttons act={item ? 'Save' : 'Add it'} send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}
