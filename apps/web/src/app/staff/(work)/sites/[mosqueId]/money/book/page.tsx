'use client';
import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { MoneyEntryInput } from '@mosque/contracts';
import {
  AreaField,
  Buttons,
  Empty,
  Loaded,
  More,
  PageHead,
  SelectField,
} from '@/components/staff/kit';
import { Code, Money } from '@/components/staff/money';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { ACCOUNT, bookQuery, journalText, moneyKey, moneyQuery } from '@/lib/staff-money';
import { shortDate } from '@/lib/staff-time';

export default function Book() {
  const { mosqueId } = useSite();
  const [fundId, setFundId] = useState('');
  const funds = useQuery(moneyQuery(mosqueId)).data?.funds ?? [];
  const query = useInfiniteQuery(bookQuery(mosqueId, fundId));
  return (
    <>
      <PageHead title="The book">
        Every movement, newest first. Nothing here is ever changed or removed. A mistake gets an
        opposite entry that two people agreed to.
      </PageHead>
      <SelectField label="Fund" value={fundId} onChange={(e) => setFundId(e.target.value)}>
        <option value="">All funds</option>
        {funds.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </SelectField>
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return <Empty>Nothing is in the book yet. The first gift starts it.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line rounded-md border border-line bg-white">
                {all.map((j) => (
                  <OneEntry key={j.id} entry={j} />
                ))}
              </ul>
              <More query={query} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function OneEntry({ entry: j }: { entry: Shape<'JournalEntry'> }) {
  const { may } = useSite();
  const [correcting, setCorrecting] = useState(false);
  const title = journalText(j);
  return (
    <li className="p-4 sm:px-5">
      <h2 className="flex flex-wrap items-baseline justify-between gap-x-4 text-lg">
        <span>{title}</span>
        <span className="font-body text-base font-normal text-quiet">{shortDate(j.bookedOn)}</span>
      </h2>
      <p className="text-quiet">
        {j.receiptNo !== null && `Receipt ${String(j.receiptNo)}. `}
        {j.purpose ?? <Code>{j.source.replace(/^\w+:/, '')}</Code>}
      </p>
      <table className="mt-2 w-full max-w-2xl table-fixed border-collapse text-[0.96em]">
        <caption className="sr-only">
          {title}, {shortDate(j.bookedOn)}
        </caption>
        <thead>
          <tr className="text-[0.9em] text-quiet">
            <th scope="col" className="py-1 text-start font-medium">
              Account and fund
            </th>
            <th scope="col" className="w-26 py-1 text-end font-medium">
              Debit
            </th>
            <th scope="col" className="w-26 py-1 text-end font-medium">
              Credit
            </th>
          </tr>
        </thead>
        <tbody>
          {j.lines.map((l, i) => (
            <tr key={i} className="border-t border-line align-top">
              <td className="py-1.5 pe-3">
                {ACCOUNT[l.account]}
                <span className="block text-[0.93em] text-quiet">{l.fund}</span>
              </td>
              <td className="py-1.5 text-end">{l.pence > 0 && <Money pence={l.pence} />}</td>
              <td className="py-1.5 text-end">{l.pence < 0 && <Money pence={-l.pence} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {j.corrected && <p className="mt-2 font-semibold">Corrected by an opposite entry.</p>}
      {j.correctable && may('finance:prepare') && !correcting && (
        <button type="button" className="button mt-3" onClick={() => setCorrecting(true)}>
          This entry is wrong<span className="sr-only">: {j.purpose}</span>
        </button>
      )}
      {correcting && <Correct journalId={j.id} onDone={() => setCorrecting(false)} />}
    </li>
  );
}

type Correction = Extract<Shape<'MoneyEntryInput'>, { kind: 'correction' }>;
function Correct({ journalId, onDone }: { journalId: string; onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Correction) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/entries', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<{ purpose: string }, Correction>(
    MoneyEntryInput as never,
    { purpose: '' },
    {
      refused: send.error,
      shape: ({ purpose }) => ({ kind: 'correction', corrects: journalId, purpose }),
    },
  );
  return (
    <form
      noValidate
      className="mt-3 border-s-4 border-gold bg-paper p-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <p className="mb-3 max-w-2xl">
        The reviewer gets an entry with the opposite amounts. After the approval, prepare the right
        entry as a new one.
      </p>
      <AreaField
        label="What is wrong with it"
        maxLength={500}
        {...form.register('purpose')}
        error={form.formState.errors.purpose?.message}
      />
      <Buttons act="Send it to the reviewer" send={send} onDone={onDone} />
    </form>
  );
}
