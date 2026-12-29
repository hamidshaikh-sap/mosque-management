'use client';
import { useState } from 'react';
import { useFieldArray } from 'react-hook-form';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { MoneyEntryInput } from '@mosque/contracts';
import { penceOf, pounds } from '@mosque/domain';
import {
  AreaField,
  Buttons,
  Empty,
  Loaded,
  More,
  PageHead,
  Panel,
  SelectField,
  TextField,
} from '@/components/staff/kit';
import { Code, Money, Standing, Views } from '@/components/staff/money';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import {
  ACCOUNT,
  AMOUNT_WRONG,
  amountOf,
  entriesQuery,
  ENTRY,
  moneyKey,
  moneyQuery,
  plainWords,
  type Entry,
} from '@/lib/staff-money';
import { shortDate } from '@/lib/staff-time';

export default function Entries() {
  const { mosqueId, may } = useSite();
  const [view, setView] = useState<'waiting' | 'all'>('waiting');
  const [paying, setPaying] = useState(false);
  const query = useInfiniteQuery(entriesQuery(mosqueId, view));
  return (
    <>
      <PageHead
        title="Payments and entries"
        action={
          may('finance:prepare') &&
          !paying && (
            <button type="button" className="button button-main" onClick={() => setPaying(true)}>
              Prepare a payment out
            </button>
          )
        }
      >
        What people wrote in the book. This website cannot pay anybody: after the approval, pay at
        your bank as you always do.
      </PageHead>
      {paying && <PaymentOut onDone={() => setPaying(false)} />}
      <Views
        of={[
          ['waiting', 'Waiting for the reviewer'],
          ['all', 'All'],
        ]}
        view={view}
        choose={setView}
      />
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return (
              <Empty>
                {view === 'waiting'
                  ? 'Nothing waits for the reviewer.'
                  : 'Nobody wrote an entry yet.'}
              </Empty>
            );
          return (
            <>
              <ul className="divide-y divide-line rounded-md border border-line bg-white">
                {all.map((e) => (
                  <OneEntry key={e.id} entry={e} />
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

function OneEntry({ entry: e }: { entry: Entry }) {
  const out = e.kind === 'payment_out';
  const gains = out ? 'payment' : e.kind === 'correction' ? 'correction' : undefined;
  // An entry has no direction of its own, but a movement at the payment company has one.
  const amount = e.item?.pence ?? e.pence;
  return (
    <li className="p-4 sm:px-5">
      <h2 className="flex flex-wrap items-baseline justify-between gap-x-4 text-lg">
        <span>
          {ENTRY[e.kind]}
          {e.payee && `: ${e.payee}`}
        </span>
        <Money pence={amount} />
      </h2>
      <p className="max-w-2xl whitespace-pre-line">{e.purpose}</p>
      {e.item && (
        <p className="text-quiet">
          The payment company {e.item.pence < 0 ? 'took this' : 'added this'}:{' '}
          {plainWords(e.item.kind)}, <Code>{e.item.id}</Code>. It counts as{' '}
          {ACCOUNT[e.item.account]}.
        </p>
      )}
      {e.claim && (
        <p className="text-quiet">
          {e.claim.sentOn ? `The claim sent on ${shortDate(e.claim.sentOn)}` : 'The claim'} asked
          for <Money pence={e.claim.asksPence} />. The book has <Money pence={e.claim.paidPence} />{' '}
          of it
          {e.result === null && ' without this entry'}.
        </p>
      )}
      {e.corrects && (
        <p className="text-quiet">
          It takes back “{ENTRY[e.corrects.kind]}
          {e.corrects.payee && `: ${e.corrects.payee}`}” of {shortDate(e.corrects.bookedOn)}:{' '}
          {e.corrects.purpose}
        </p>
      )}
      {e.parts.length > 0 && (
        <ul className="mt-1 text-quiet">
          {e.parts.map((p) => (
            <li key={p.fund.id}>
              {p.fund.name}: <Money pence={p.pence} />
            </li>
          ))}
        </ul>
      )}
      <Standing
        what="entry"
        item={e}
        name={`${ENTRY[e.kind]}, ${pounds(amount)}`}
        independent={gains}
      >
        {out ? (
          <p>
            Compare the payee and the amount with the invoice or the decision, and the purpose with
            the rules of the fund. After this, somebody pays it at the bank.
          </p>
        ) : e.kind === 'correction' ? (
          <p>
            Find out why the first entry was wrong, and compare that with the bank. If somebody was
            paid, the payment stays in the book. After this, the funds have the money again.
          </p>
        ) : (
          <p>
            Compare it with the message, letter or list that it is about. It goes into the book at
            once. After that only another entry can correct it.
          </p>
        )}
      </Standing>
    </li>
  );
}

interface PaymentTyped {
  payee: string;
  purpose: string;
  parts: { fundId: string; amount: string }[];
}
type PaymentSent = Extract<Shape<'MoneyEntryInput'>, { kind: 'payment_out' }>;
function PaymentOut({ onDone }: { onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const funds = useQuery(moneyQuery(mosqueId)).data?.funds ?? [];
  const send = useWrite(
    (body: PaymentSent) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/entries', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<PaymentTyped, PaymentSent>(
    MoneyEntryInput as never,
    { payee: '', purpose: '', parts: [{ fundId: '', amount: '' }] },
    {
      refused: send.error,
      shape: ({ parts, ...v }) => ({
        ...v,
        kind: 'payment_out',
        parts: parts.map((p) => ({ fundId: p.fundId, pence: amountOf(p.amount) })),
      }),
    },
  );
  const rows = useFieldArray({ control: form.control, name: 'parts' });
  const { errors } = form.formState;
  const parts = errors.parts as
    | ({ root?: { message?: string }; message?: string } & (
        { fundId?: object; pence?: object } | undefined
      )[])
    | undefined;
  const typed = form.watch('parts');
  const total = typed.reduce((n, p) => n + (penceOf(p.amount) ?? 0), 0);
  return (
    <Panel title="Prepare a payment out">
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="Who is paid"
          maxLength={120}
          hint="A business or an organisation. For help to a person write “Zakat, case 12” or the like, never their name."
          {...form.register('payee')}
          error={errors.payee?.message}
        />
        <AreaField
          label="What for"
          hint="With the number of the invoice or the date of the decision."
          maxLength={500}
          {...form.register('purpose')}
          error={errors.purpose?.message}
        />
        <fieldset className="mb-4">
          <legend className="mb-2 font-semibold">From which funds</legend>
          {rows.fields.map((row, i) => (
            <div key={row.id} className="flex flex-wrap items-end gap-x-4">
              <div className="max-w-xl grow basis-64">
                <SelectField
                  label={rows.fields.length > 1 ? `Fund ${String(i + 1)}` : 'Fund'}
                  {...form.register(`parts.${i}.fundId`)}
                  error={parts?.[i]?.fundId && 'Choose one.'}
                >
                  <option value="">Choose…</option>
                  {funds.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({pounds(f.bankPence)} at the bank)
                    </option>
                  ))}
                </SelectField>
              </div>
              <div className="basis-48">
                <TextField
                  label={
                    rows.fields.length > 1
                      ? `Amount ${String(i + 1)} in pounds`
                      : 'Amount in pounds'
                  }
                  inputMode="decimal"
                  maxLength={15}
                  {...form.register(`parts.${i}.amount`)}
                  error={parts?.[i]?.pence && AMOUNT_WRONG}
                />
              </div>
              {rows.fields.length > 1 && (
                <button type="button" className="button mb-4" onClick={() => rows.remove(i)}>
                  Remove<span className="sr-only"> fund {i + 1}</span>
                </button>
              )}
            </div>
          ))}
          {(parts?.root?.message ?? parts?.message) && (
            <p className="mb-3 font-medium text-alert">Name each fund once.</p>
          )}
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              className="button"
              onClick={() => rows.append({ fundId: '', amount: '' })}
            >
              Add another fund
            </button>
            <p aria-live="polite">
              Together: <Money pence={total} />
            </p>
          </div>
        </fieldset>
        <Buttons act="Send it to the reviewer" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}
