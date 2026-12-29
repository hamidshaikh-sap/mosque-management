'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ClaimMark, MoneyEntryInput } from '@mosque/contracts';
import {
  Buttons,
  Confirm,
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
import { Code, Money, Standing } from '@/components/staff/money';
import { Private } from '@/components/staff/private';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import {
  AMOUNT_WRONG,
  amountOf,
  claimsQuery,
  moneyKey,
  typedAmount,
  type Claim,
} from '@/lib/staff-money';
import { momentText, shortDate } from '@/lib/staff-time';

export default function GiftAid() {
  return (
    <Private title="Gift Aid">
      <PageHead title="Gift Aid">
        A claim holds the gifts whose givers agreed to Gift Aid. You send it to HMRC yourself. This
        website sends HMRC nothing.
      </PageHead>
      <Claims />
      <OneGift />
    </Private>
  );
}

function Claims() {
  const { mosqueId, may } = useSite();
  const query = useInfiniteQuery(claimsQuery(mosqueId));
  const keyFor = useDecisionKey();
  const prepare = useWrite(
    (after: string) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/claims', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(after) } },
        }),
      ),
    { refresh: [moneyKey(mosqueId)] },
  );
  return (
    <Panel title="Claims">
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          const waits = all.some((c) => c.result === null);
          return (
            <>
              {!all.length && <Empty>No claim is prepared yet.</Empty>}
              <ul className="divide-y divide-line">
                {all.map((c) => (
                  <OneClaim key={c.id} claim={c} />
                ))}
              </ul>
              <More query={query} />
              {may('finance:prepare') && !waits && (
                <div className="mt-4">
                  <p className="mb-3 max-w-2xl">
                    The next claim takes every gift that can be claimed now, at most 1,000. Gifts
                    that came back are left out.
                  </p>
                  <Submit
                    type="button"
                    busy={prepare.isPending}
                    onClick={() => prepare.mutate(all[0]?.id ?? 'first')}
                  >
                    Prepare a claim
                  </Submit>
                  <div className="mt-3 empty:hidden">
                    <Refusal error={prepare.error} />
                  </div>
                </div>
              )}
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

function OneClaim({ claim: c }: { claim: Claim }) {
  const { mosqueId, may } = useSite();
  const [open, setOpen] = useState<'sent' | 'paid' | null>(null);
  const path = { mosqueId, claimId: c.id };
  const done = () => setOpen(null);
  // Each look is written in the record of the mosque, so it happens only when somebody asks.
  const names = useWrite(() =>
    ask(api.GET('/v1/mosques/{mosqueId}/finance/claims/{claimId}/schedule', { params: { path } })),
  );
  const mark = useWrite(
    (body: Shape<'ClaimMark'>) =>
      ask(api.PATCH('/v1/mosques/{mosqueId}/finance/claims/{claimId}', { params: { path }, body })),
    { refresh: [moneyKey(mosqueId)], done },
  );
  const prepared = momentText(c.preparedAt);
  const named = <span className="sr-only">: claim of {prepared}</span>;
  const treasurer = c.result === 'approved' && may('finance:prepare');
  return (
    <li className="py-4 first:pt-0">
      <h3 className="flex flex-wrap items-baseline justify-between gap-x-4 text-lg">
        <span>
          {c.gifts === 1 ? '1 gift' : `${String(c.gifts)} gifts`}
          <span className="text-quiet">
            {' · '}
            {c.sentOn ? `Sent to HMRC on ${shortDate(c.sentOn)}` : 'Not sent to HMRC'}
            {c.held && ' · HMRC is asking about it'}
          </span>
        </span>
        <span>
          Asks for <Money pence={c.asksPence} />
        </span>
      </h3>
      <p className="text-quiet">
        Gifts of <Money pence={c.giftPence} />
        {c.backPence > 0 && (
          <>
            , less <Money pence={c.backPence} /> of gifts claimed before that came back
          </>
        )}
        . HMRC has paid <Money pence={c.paidPence} />.
      </p>
      {c.shares.length > 1 && (
        <ul className="text-quiet">
          {c.shares.map((s) => (
            <li key={s.fund.id}>
              {s.fund.name}: <Money pence={s.pence} />
            </li>
          ))}
        </ul>
      )}
      <Standing what="claim" item={c} name={`claim of ${prepared}`}>
        <p>
          The treasurer can send it to HMRC after your approval. Open the names first and compare a
          few with the gifts they belong to.
        </p>
      </Standing>
      {c.result !== 'refused' && (
        <div className="mt-3 flex flex-wrap gap-3">
          {names.data ? (
            <button type="button" className="button" onClick={() => names.reset()}>
              Hide the names{named}
            </button>
          ) : (
            <button type="button" className="button" onClick={() => names.mutate(undefined)}>
              {names.isPending ? 'Loading…' : 'Show the names'}
              {named}
            </button>
          )}
          {treasurer && open === null && (
            <button type="button" className="button" onClick={() => setOpen('sent')}>
              {c.sentOn ? 'Correct the day it was sent' : 'I sent it to HMRC'}
              {named}
            </button>
          )}
          {treasurer && c.sentOn && c.paidPence < c.asksPence && open === null && (
            <button type="button" className="button" onClick={() => setOpen('paid')}>
              HMRC has paid{named}
            </button>
          )}
          {treasurer && c.sentOn && (
            <button type="button" className="button" onClick={() => mark.mutate({ held: !c.held })}>
              {c.held ? 'HMRC has finished its questions' : 'HMRC is asking about it'}
              {named}
            </button>
          )}
        </div>
      )}
      <div className="mt-3 empty:hidden">
        <Refusal error={names.error} />
        {open !== 'sent' && <Refusal error={mark.error} />}
      </div>
      {names.data && <Schedule schedule={names.data} />}
      {open === 'sent' && <Sent claim={c} send={mark} onDone={done} />}
      {open === 'paid' && <Paid claim={c} onDone={done} />}
    </li>
  );
}

const HMRC =
  'https://www.gov.uk/guidance/schedule-spreadsheet-to-claim-back-tax-on-gift-aid-donations';
function Schedule({ schedule: s }: { schedule: Shape<'ClaimSchedule'> }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = () => {
    const text = s.rows.map((r) => r.join('\t')).join('\n');
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };
  return (
    <div className="mt-3 border-s-4 border-gold bg-paper p-4">
      <div className="max-w-2xl">
        <p className="font-semibold">
          These names are for HMRC only. Do not print them, send them on or keep a copy after the
          claim. That you opened them is on record.
        </p>
        <p className="my-3">
          Copy the rows and paste them into{' '}
          <a href={HMRC} rel="noreferrer">
            HMRC’s own spreadsheet
          </a>
          , with the first one under “Title”. The gifts add up to <Money pence={s.totalPence} />.
          {s.backPence > 0 && (
            <>
              {' '}
              Enter <Money pence={s.backPence} /> as donations that were claimed before and came
              back.
            </>
          )}
        </p>
      </div>
      <button type="button" className="button button-main" onClick={copy}>
        Copy the rows
      </button>
      <p role="status" className="mt-2 empty:hidden">
        {copied === null
          ? null
          : copied
            ? `Copied ${s.rows.length === 1 ? '1 row' : `${String(s.rows.length)} rows`}.`
            : 'This browser did not allow it. Select the table and copy it yourself.'}
      </p>
      <div
        className="mt-3 max-h-96 overflow-auto border border-line bg-white"
        tabIndex={0}
        role="region"
        aria-label="Names for HMRC"
      >
        <table className="w-full border-collapse text-[0.93em]">
          <thead>
            <tr>
              {s.head.map((h) => (
                <th key={h} scope="col" className="border-b-2 border-leaf p-2 text-start">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.rows.map((r, i) => (
              <tr key={i} className="border-b border-line">
                {r.map((cell, n) => (
                  <td key={n} className="p-2 whitespace-nowrap">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Sent({
  claim,
  send,
  onDone,
}: {
  claim: Claim;
  send: { error: unknown; isPending: boolean; mutate: (body: Shape<'ClaimMark'>) => void };
  onDone: () => void;
}) {
  const form = useStaffForm<{ sentOn: string }, Shape<'ClaimMark'>>(
    // An empty day would otherwise pass, because the other half of a mark is enough.
    ClaimMark.refine((v) => v.sentOn !== undefined, { path: ['sentOn'], message: 'Fill this in.' }),
    { sentOn: claim.sentOn ?? '' },
    { refused: send.error },
  );
  return (
    <form
      noValidate
      className="mt-3 border-s-4 border-gold bg-paper p-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <DateField
        label="Sent to HMRC on"
        chosen={form.watch('sentOn')}
        {...form.register('sentOn')}
        error={form.formState.errors.sentOn?.message}
      />
      <Buttons act="Save" send={send} onDone={onDone} />
    </form>
  );
}

type Received = Extract<Shape<'MoneyEntryInput'>, { kind: 'gift_aid' }>;
function Paid({ claim, onDone }: { claim: Claim; onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Received) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/entries', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: onDone },
  );
  const funds = claim.shares.filter((s) => s.pence > 0);
  // After a first part nobody but HMRC can say which funds the rest is for, unless there is one.
  const rest = (pence: number) =>
    claim.paidPence === 0 ? pence : funds.length === 1 ? pence - claim.paidPence : null;
  const form = useStaffForm<{ purpose: string; amounts: string[] }, Received>(
    MoneyEntryInput as never,
    {
      purpose: '',
      amounts: funds.map((s) => {
        const pence = rest(s.pence);
        return pence === null ? '' : typedAmount(pence);
      }),
    },
    {
      refused: send.error,
      shape: ({ purpose, amounts }) => ({
        kind: 'gift_aid',
        claimId: claim.id,
        purpose,
        // A fund that got nothing this time is left empty.
        parts: funds.flatMap((s, i) =>
          amounts[i]?.trim() ? [{ fundId: s.fund.id, pence: amountOf(amounts[i]) }] : [],
        ),
      }),
    },
  );
  const errors = form.formState.errors as typeof form.formState.errors & { parts?: object };
  return (
    <form
      noValidate
      className="mt-3 border-s-4 border-gold bg-paper p-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <p className="mb-3 max-w-2xl">
        Write what HMRC paid into the bank. The amounts here are what is still open. Change them if
        HMRC paid something else.
      </p>
      {funds.map((s, i) => (
        <TextField
          key={s.fund.id}
          label={`${s.fund.name}, in pounds`}
          inputMode="decimal"
          maxLength={15}
          {...form.register(`amounts.${i}`)}
          error={errors.parts && AMOUNT_WRONG}
        />
      ))}
      <TextField
        label="Where you saw it"
        hint="Such as HMRC’s letter and its date."
        maxLength={500}
        {...form.register('purpose')}
        error={errors.purpose?.message}
      />
      <Buttons act="Send it to the reviewer" send={send} onDone={onDone} />
    </form>
  );
}

/** By the number on a receipt that somebody shows. There is no list and no search by name. */
function OneGift() {
  const { mosqueId, may } = useSite();
  const [typed, setTyped] = useState('');
  const [asked, setAsked] = useState(false);
  const receiptNo = /^\d{1,9}$/.test(typed.trim()) ? Number(typed) : 0;
  const find = useWrite((n: number) =>
    ask(
      api.GET('/v1/mosques/{mosqueId}/finance/gifts/{receiptNo}', {
        params: { path: { mosqueId, receiptNo: n } },
      }),
    ),
  );
  const withdraw = useWrite(
    (n: number) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/gifts/{receiptNo}/gift-aid-withdrawal', {
          params: { path: { mosqueId, receiptNo: n } },
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: ({ receiptNo: n }) => find.mutate(n) },
  );
  const g = find.data;
  return (
    <Panel title="One gift">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setAsked(true);
          if (receiptNo) find.mutate(receiptNo);
        }}
      >
        <TextField
          label="Receipt number"
          hint="Ask the person who gave to read it from their receipt, with the day and the amount."
          inputMode="numeric"
          maxLength={9}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          error={asked && !receiptNo ? 'Enter the number, such as 12.' : undefined}
        />
        <div className="mb-3 empty:hidden">
          <Refusal error={find.error} />
        </div>
        <Submit busy={find.isPending}>Find it</Submit>
      </form>
      {g && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="flex flex-wrap items-baseline justify-between gap-x-4 text-lg">
            <span>Receipt {g.receiptNo}</span>
            <Money pence={g.pence} />
          </h3>
          <p>
            {g.campaign}, {g.fund}. Paid {momentText(g.paidAt)}.
            {g.returnedPence > 0 && (
              <>
                {' '}
                <Money pence={g.returnedPence} /> came back or is held back.
              </>
            )}
          </p>
          <p className="text-quiet">
            For a refund, look up <Code>{g.paymentRef}</Code> in the payment company’s dashboard.
          </p>
          {g.giftAid ? (
            <>
              <p className="mt-3">
                Gift Aid: agreed by <strong>{g.giftAid.name}</strong>,{' '}
                {momentText(g.giftAid.givenAt)}.{' '}
                {g.giftAid.withdrawnAt
                  ? `Withdrawn ${momentText(g.giftAid.withdrawnAt)}.`
                  : g.giftAid.claimed
                    ? 'It was claimed.'
                    : 'It was not claimed yet.'}
              </p>
              {may('finance:prepare') && !g.giftAid.withdrawnAt && (
                <div className="mt-3">
                  <Confirm
                    open="They withdrew their declaration"
                    title="Withdraw Gift Aid for this gift?"
                    act="Withdraw it"
                    busy={withdraw.isPending}
                    run={() => withdraw.mutateAsync(g.receiptNo)}
                  >
                    <p>
                      This cannot be undone.{' '}
                      {g.giftAid.claimed
                        ? 'The next claim gives the tax back to HMRC.'
                        : 'The gift stays, but no tax is claimed for it.'}
                    </p>
                  </Confirm>
                </div>
              )}
            </>
          ) : (
            <p className="mt-3">No Gift Aid was agreed for it.</p>
          )}
        </div>
      )}
    </Panel>
  );
}
