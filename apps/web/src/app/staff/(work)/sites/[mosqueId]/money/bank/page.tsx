'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  MoneyEntryInput,
  ProblemExplanation,
  STATEMENT_LINES,
  StatementInput,
} from '@mosque/contracts';
import { ITEM_ACCOUNTS, pounds, readStatement } from '@mosque/domain';
import {
  AreaField,
  Buttons,
  DateField,
  Empty,
  Loaded,
  More,
  PageHead,
  Panel,
  SelectField,
  TextField,
} from '@/components/staff/kit';
import { Code, Money } from '@/components/staff/money';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import {
  ACCOUNT,
  AMOUNT_WRONG,
  amountOf,
  DEPOSIT_PROBLEM,
  depositsQuery,
  moneyKey,
  plainWords,
  PROBLEM,
  problemsQuery,
  statementsQuery,
  statementSum,
  useOpenFunds,
} from '@/lib/staff-money';
import { momentText, shortDate } from '@/lib/staff-time';

export default function Bank() {
  return (
    <>
      <PageHead title="Bank">
        What the payment company sent to the bank, and whether the bank shows the same as the book.
      </PageHead>
      <Statements />
      <Deposits />
      <Problems />
    </>
  );
}

const STATEMENT = {
  matching: 'Being matched',
  ready: 'Waits for the reviewer',
  approved: 'Approved',
  dropped: 'Dropped',
} as const;

function Statements() {
  const { mosqueId, base, may } = useSite();
  const query = useInfiniteQuery(statementsQuery(mosqueId));
  const [adding, setAdding] = useState(false);
  return (
    <Panel title="Bank statements">
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          const open = all.some((s) => s.state === 'matching' || s.state === 'ready');
          return (
            <>
              {!all.length && <Empty>No bank statement is entered yet.</Empty>}
              <ul className="divide-y divide-line">
                {all.map((s) => (
                  <li key={s.id} className="py-3 first:pt-0">
                    <Link
                      href={`${base}/money/bank/${s.id}`}
                      className="inline-flex min-h-11 items-center font-semibold"
                    >
                      {shortDate(s.fromOn)} to {shortDate(s.toOn)}
                    </Link>
                    <p className="text-quiet">
                      {STATEMENT[s.state]}. Closing balance: <Money pence={s.closingPence} />
                      {s.state === 'matching' &&
                        `. Still open: ${String(s.openLines)} of ${String(s.lines)} lines, and ${String(s.openEntries)} entries of the book`}
                    </p>
                  </li>
                ))}
              </ul>
              <More query={query} />
              {may('finance:prepare') &&
                !adding &&
                (open ? (
                  <p className="mt-3 text-quiet">Finish the open statement before the next one.</p>
                ) : (
                  <button
                    type="button"
                    className="button button-main mt-3"
                    onClick={() => setAdding(true)}
                  >
                    Enter a statement
                  </button>
                ))}
              {adding && (
                <StatementForm
                  after={all.find((s) => s.state === 'approved')}
                  onDone={() => setAdding(false)}
                />
              )}
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

type StatementTyped = Record<'fromOn' | 'toOn' | 'opening' | 'closing' | 'pasted', string>;
function StatementForm({
  after,
  onDone,
}: {
  after: Shape<'BankStatement'> | undefined;
  onDone: () => void;
}) {
  const { mosqueId, base } = useSite();
  const router = useRouter();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'StatementInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/statements', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    {
      refresh: [moneyKey(mosqueId)],
      done: ({ id }) => router.push(`${base}/money/bank/${id}`),
    },
  );
  const form = useStaffForm<StatementTyped, Shape<'StatementInput'>>(
    StatementInput,
    {
      fromOn: '',
      toOn: '',
      opening: after ? (after.closingPence / 100).toFixed(2) : '',
      closing: '',
      pasted: '',
    },
    {
      refused: send.error,
      shape: ({ opening, closing, pasted, ...v }) => ({
        ...v,
        openingPence: amountOf(opening),
        closingPence: amountOf(closing),
        rows: readStatement(pasted).rows,
      }),
    },
  );
  const errors = form.formState.errors as typeof form.formState.errors & {
    openingPence?: object;
    closingPence?: object;
  };
  const [opening, closing, pasted] = form.watch(['opening', 'closing', 'pasted']);
  const { rows, wrong } = readStatement(pasted);
  const sum = statementSum(rows, opening, closing);
  const tooMany = rows.length > STATEMENT_LINES;
  const amountWrong = `${AMOUNT_WRONG} Write a minus sign in front if it is below zero.`;
  return (
    <form
      noValidate
      className="mt-4 border-t border-line pt-4"
      onSubmit={(e) =>
        void form.handleSubmit((b) => {
          if (!wrong.length) send.mutate(b);
        })(e)
      }
    >
      <h3 className="mb-3 text-lg">Enter a statement</h3>
      {after && (
        <p className="mb-3">
          The last approved one ended on {shortDate(after.toOn)}. This one starts on the next day.
        </p>
      )}
      <div className="flex flex-wrap gap-x-6">
        <DateField
          label="First day"
          chosen={form.watch('fromOn')}
          {...form.register('fromOn')}
          error={errors.fromOn?.message}
        />
        <DateField
          label="Last day"
          chosen={form.watch('toOn')}
          {...form.register('toOn')}
          error={errors.toOn?.message}
        />
      </div>
      <div className="flex flex-wrap gap-x-6">
        <TextField
          label="Opening balance in pounds"
          inputMode="decimal"
          maxLength={15}
          {...form.register('opening')}
          error={errors.openingPence && amountWrong}
        />
        <TextField
          label="Closing balance in pounds"
          inputMode="decimal"
          maxLength={15}
          {...form.register('closing')}
          error={errors.closingPence && amountWrong}
        />
      </div>
      <AreaField
        label="Lines"
        rows={8}
        spellCheck={false}
        hint="Paste three columns from your bank’s file: the date, a few words, and one amount with money out below zero. Such as 05/07/2027, PAYOUT, 97.00. Leave out the names of people."
        {...form.register('pasted')}
        error={
          wrong.length
            ? `Nobody can read ${wrong.length === 1 ? 'line' : 'lines'} ${wrong.slice(0, 10).join(', ')}${wrong.length > 10 ? ' and more' : ''}. Each needs a date, some words and one amount.`
            : tooMany
              ? `One statement holds up to ${STATEMENT_LINES.toLocaleString('en-GB')} lines. Enter fewer days at once.`
              : undefined
        }
      />
      <div aria-live="polite" className="mb-4 empty:hidden">
        {pasted.trim() && (
          <p>
            {rows.length === 1 ? '1 line' : `${String(rows.length)} lines`} read. {sum?.text}
          </p>
        )}
      </div>
      <Buttons act="Enter it" send={send} onDone={onDone} />
    </form>
  );
}

function Deposits() {
  const { mosqueId } = useSite();
  const query = useInfiniteQuery(depositsQuery(mosqueId));
  return (
    <Panel title="Deposits from the payment company">
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return <Empty>The payment company has sent nothing to the bank yet.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line">
                {all.map((d) => (
                  <li key={d.id} className="py-3 first:pt-0">
                    <h3 className="flex flex-wrap items-baseline justify-between gap-x-4 text-lg">
                      <span>{shortDate(d.arrivesOn)}</span>
                      <Money pence={d.pence} />
                    </h3>
                    <p className="text-quiet">
                      <Code>{d.id}</Code> ·{' '}
                      {d.items === 1 ? '1 movement' : `${String(d.items)} movements`} ·{' '}
                      {d.status === 'posted'
                        ? 'In the book'
                        : d.status === 'failed'
                          ? 'The bank refused it, and the money is back with the payment company'
                          : 'Not in the book yet'}
                    </p>
                    {d.problem && (
                      <p className="mt-1 font-semibold text-alert">
                        {DEPOSIT_PROBLEM[d.problem]} Ask the person who runs the platform.
                      </p>
                    )}
                    {d.unknown.length > 0 && (
                      <>
                        <p className="mt-2">
                          It goes into the book when these movements have their entry:
                        </p>
                        <ul className="mt-1 divide-y divide-line border-y border-line">
                          {d.unknown.map((i) => (
                            <Movement key={i.id} item={i} />
                          ))}
                        </ul>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              <More query={query} />
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

function Movement({ item }: { item: Shape<'Deposit'>['unknown'][number] }) {
  const { may } = useSite();
  const [open, setOpen] = useState(false);
  return (
    <li className="py-3">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span>{plainWords(item.kind)}</span>
        <Money pence={item.pence} />
      </p>
      <p className="text-[0.93em] text-quiet">
        <Code>{item.id}</Code>
      </p>
      {item.prepared ? (
        <p>An explanation waits for the reviewer.</p>
      ) : item.cameBack ? (
        <p>
          This is an earlier deposit that the bank refused. Its entry comes by itself once that
          deposit is in the book. Explain what is still open in that deposit first.
        </p>
      ) : !item.needsPerson ? (
        <p>
          A signed message about it is on its way. If none comes, you can explain it after three
          days.
        </p>
      ) : may('finance:prepare') ? (
        !open && (
          <button type="button" className="button mt-2" onClick={() => setOpen(true)}>
            Say what this was<span className="sr-only">: {item.id}</span>
          </button>
        )
      ) : (
        <p>The treasurer has to say what this was.</p>
      )}
      {open && !item.prepared && <Explain item={item} onDone={() => setOpen(false)} />}
    </li>
  );
}

type Explained = Extract<Shape<'MoneyEntryInput'>, { kind: 'provider_item' }>;
function Explain({
  item,
  onDone,
}: {
  item: Shape<'Deposit'>['unknown'][number];
  onDone: () => void;
}) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const funds = useOpenFunds(mosqueId);
  const send = useWrite(
    (body: Explained) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/entries', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<Record<'account' | 'fundId' | 'purpose', string>, Explained>(
    MoneyEntryInput as never,
    { account: '', fundId: '', purpose: '' },
    {
      refused: send.error,
      shape: (v) => ({ ...v, kind: 'provider_item', itemId: item.id }),
    },
  );
  const { errors } = form.formState;
  return (
    <form
      noValidate
      className="mt-3 border-s-4 border-gold bg-paper p-4"
      onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
    >
      <SelectField
        label="It counts as"
        {...form.register('account')}
        error={errors.account && 'Choose one.'}
      >
        <option value="">Choose…</option>
        {ITEM_ACCOUNTS.map((a) => (
          <option key={a} value={a}>
            {ACCOUNT[a]}
          </option>
        ))}
      </SelectField>
      <SelectField
        label="It belongs to this fund"
        {...form.register('fundId')}
        error={errors.fundId && 'Choose one.'}
      >
        <option value="">Choose…</option>
        {funds.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </SelectField>
      <AreaField
        label="What it was"
        hint={`Look up ${pounds(item.pence)} in the payment company’s dashboard.`}
        maxLength={500}
        {...form.register('purpose')}
        error={errors.purpose?.message}
      />
      <Buttons act="Send it to the reviewer" send={send} onDone={onDone} />
    </form>
  );
}

function Problems() {
  const { mosqueId } = useSite();
  const query = useInfiniteQuery(problemsQuery(mosqueId));
  return (
    <Panel title="Messages that did not fit">
      <p className="mb-4 max-w-2xl text-quiet">
        The payment company signed these, but they do not match a gift or a deposit. Nothing about
        them went into the book.
      </p>
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length) return <Empty>Every message fitted.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line">
                {all.map((p) => (
                  <Problem key={p.id} problem={p} />
                ))}
              </ul>
              <More query={query} />
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

function Problem({ problem: p }: { problem: Shape<'PaymentProblem'> }) {
  const { mosqueId, may } = useSite();
  const [open, setOpen] = useState(false);
  const send = useWrite(
    (body: Shape<'ProblemExplanation'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/payment-problems/{eventId}/explanation', {
          params: { path: { mosqueId, eventId: p.id } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: () => setOpen(false) },
  );
  const form = useStaffForm<{ explanation: string }, Shape<'ProblemExplanation'>>(
    ProblemExplanation,
    { explanation: '' },
    { refused: send.error },
  );
  return (
    <li className="py-3 first:pt-0">
      <h3 className="flex flex-wrap items-baseline justify-between gap-x-4 text-lg">
        <span>{PROBLEM[p.problem]}</span>
        {p.pence !== null &&
          (p.currency === null || p.currency === 'gbp' ? (
            <Money pence={p.pence} />
          ) : (
            <span className="clock">
              {p.pence} {p.currency.toUpperCase()}
            </span>
          ))}
      </h3>
      <p className="text-[0.93em] text-quiet">
        {momentText(p.happenedAt)} · <Code>{[p.type, ...p.refs].join(' · ')}</Code>
      </p>
      {p.explanation ? (
        <p className="mt-1 max-w-2xl whitespace-pre-line">
          {p.explanation} <span className="text-quiet">({p.explainedBy})</span>
        </p>
      ) : may('finance:prepare') ? (
        !open && (
          <button type="button" className="button mt-2" onClick={() => setOpen(true)}>
            Say what this was<span className="sr-only">: {p.id}</span>
          </button>
        )
      ) : (
        <p>The treasurer has to say what this was.</p>
      )}
      {open && !p.explanation && (
        <form
          noValidate
          className="mt-3 border-s-4 border-gold bg-paper p-4"
          onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
        >
          <p className="mb-4 max-w-2xl">
            Look the number up in the payment company’s dashboard. If money has to go back, do that
            there too.
          </p>
          <AreaField
            label="What it was, and what you did"
            maxLength={500}
            {...form.register('explanation')}
            error={form.formState.errors.explanation?.message}
          />
          <Buttons act="Save" send={send} onDone={() => setOpen(false)} />
        </form>
      )}
    </li>
  );
}
