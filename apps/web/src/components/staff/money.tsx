'use client';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSelectedLayoutSegments } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { MoneyDecision } from '@mosque/contracts';
import { pounds } from '@mosque/domain';
import { api, ask, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { moneyKey, moneyQuery } from '@/lib/staff-money';
import { momentText } from '@/lib/staff-time';
import { AreaField, Buttons, CheckField, Note } from './kit';
import { useSite } from './shell';

const PARTS = [
  ['', 'Overview'],
  ['giving', 'Giving'],
  ['entries', 'Payments and entries'],
  ['bank', 'Bank'],
  ['gift-aid', 'Gift Aid'],
  ['book', 'The book'],
] as const;

export function MoneyNav() {
  const { base } = useSite();
  const [open = ''] = useSelectedLayoutSegments();
  return (
    <nav aria-label="Money" className="no-print mb-6 border-b border-line">
      <ul className="-mx-2 flex flex-wrap">
        {PARTS.map(([path, name]) => (
          <li key={path}>
            <Link
              href={`${base}/money${path && `/${path}`}`}
              {...(open === path ? { 'aria-current': 'page' as const } : {})}
              className={`flex min-h-11 items-center border-b-4 px-2 no-underline hover:underline ${open === path ? 'border-leaf font-semibold' : 'border-transparent'}`}
            >
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Play money looks like real money, so every page says it, and so does what is printed. */
export function MoneyMode() {
  const { mosqueId } = useSite();
  const { data } = useQuery(moneyQuery(mosqueId));
  const inTest = data?.bookTest ?? data?.test;
  if (!data || (!inTest && !data.test)) return null;
  return (
    <div className="mb-6">
      {inTest === data.test ? (
        <Note>Test mode. No real money moves, and no card is charged.</Note>
      ) : inTest ? (
        <Note tone="alert">
          This book was made in test mode, so nothing in it is real. Never pay anybody from it, and
          never send its claims to HMRC. Nobody can give to it any more.
        </Note>
      ) : (
        <Note tone="alert">
          This book is for real money, but the platform runs in test mode now. Until that changes,
          nobody can give, and no payment or claim can be approved.
        </Note>
      )}
    </div>
  );
}

export const Money = ({ pence }: { pence: number }) => (
  <span className="clock">{pounds(pence)}</span>
);

/** Two ways to look at one list. */
export function Views<V extends string>({
  of,
  view,
  choose,
}: {
  of: readonly (readonly [V, string])[];
  view: V;
  choose: (view: V) => void;
}) {
  return (
    <div role="group" aria-label="Show" className="mb-4 flex flex-wrap gap-3">
      {of.map(([value, name]) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          className={`button ${view === value ? 'button-main' : ''}`}
          onClick={() => choose(value)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

/** A number from the payment company. It may break anywhere, and the words around it may not. */
export const Code = ({ children }: { children: string }) => (
  <span className="break-all">{children}</span>
);

type What = Shape<'MoneyDecision'>['what'];
interface Checked {
  id: string;
  preparedBy: string;
  preparedAt: string;
  mine: boolean;
  /** Everybody who had a part in a bank statement. */
  workedBy?: string[];
  result: 'approved' | 'refused' | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reason: string | null;
}

/** Who prepared one record, what somebody else said about it, and the two answers for the reviewer. */
export function Standing({
  what,
  item,
  name,
  independent,
  waits = 'It waits for the reviewer.',
  sendBack,
  children,
}: {
  what: What;
  item: Checked;
  /** For people who hear the buttons without the list around them. */
  name: string;
  /** What the reviewer has to say that they gain nothing from. */
  independent?: 'payment' | 'correction' | undefined;
  waits?: string;
  /** A statement is not refused. It goes back to the treasurer with a note. */
  sendBack?: (note: string) => Promise<unknown>;
  /** What an approval does, and what to compare first. */
  children: ReactNode;
}) {
  const { may } = useSite();
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const { result, reviewedBy, reviewedAt } = item;
  const reviewer = result === null && may('finance:review');
  const no = sendBack ? 'Send it back' : 'Refuse';
  const named = <span className="sr-only">: {name}</span>;
  const others = item.workedBy?.filter((who) => who !== item.preparedBy) ?? [];
  return (
    <div className="mt-3">
      <p className="text-[0.93em] text-quiet">
        Prepared by {item.preparedBy}, {momentText(item.preparedAt)}.{' '}
        {result === null
          ? waits
          : `${result === 'approved' ? 'Approved' : 'Refused'} by ${reviewedBy ?? 'somebody'}${reviewedAt ? `, ${momentText(reviewedAt)}` : ''}.`}
        {others.length > 0 && ` Also worked on by ${others.join(', ')}.`}
      </p>
      {item.reason && <p className="mt-1 max-w-2xl whitespace-pre-line">Reason: {item.reason}</p>}
      {reviewer && item.mine && (
        <p className="mt-1">
          You {item.workedBy ? 'worked on' : 'prepared'} this, so somebody else has to check it.
        </p>
      )}
      {reviewer && !item.mine && answer === null && (
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" className="button button-main" onClick={() => setAnswer('yes')}>
            Approve{named}
          </button>
          <button type="button" className="button" onClick={() => setAnswer('no')}>
            {no}
            {named}
          </button>
        </div>
      )}
      {reviewer && !item.mine && answer === 'yes' && (
        <Approve what={what} id={item.id} independent={independent} onDone={() => setAnswer(null)}>
          {children}
        </Approve>
      )}
      {reviewer && !item.mine && answer === 'no' && (
        <Refuse
          what={what}
          id={item.id}
          act={no}
          sendBack={sendBack}
          onDone={() => setAnswer(null)}
        />
      )}
    </div>
  );
}

const useDecision = (onDone: () => void) => {
  const { mosqueId } = useSite();
  return useWrite(
    (body: Shape<'MoneyDecision'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/decisions', {
          params: { path: { mosqueId } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: onDone },
  );
};

function Approve({
  what,
  id,
  independent,
  onDone,
  children,
}: {
  what: What;
  id: string;
  independent: 'payment' | 'correction' | undefined;
  onDone: () => void;
  children: ReactNode;
}) {
  const [sure, setSure] = useState(false);
  const [asked, setAsked] = useState(false);
  const send = useDecision(onDone);
  return (
    <form
      className="mt-3 border-s-4 border-gold bg-paper p-4"
      onSubmit={(event) => {
        event.preventDefault();
        setAsked(true);
        if (!independent || sure)
          send.mutate({ result: 'approved', what, id, independent: Boolean(independent) && sure });
      }}
    >
      <div className="mb-4 grid max-w-2xl gap-2">{children}</div>
      {independent && (
        <CheckField
          label={`My family and I gain nothing from this ${independent}`}
          hint="If you cannot say this, somebody else has to check it."
          checked={sure}
          onChange={(e) => setSure(e.target.checked)}
          error={asked && !sure ? `Tick this to approve the ${independent}.` : undefined}
        />
      )}
      <Buttons act="Approve it" send={send} onDone={onDone} />
    </form>
  );
}

function Refuse({
  what,
  id,
  act,
  sendBack,
  onDone,
}: {
  what: What;
  id: string;
  act: string;
  sendBack: ((note: string) => Promise<unknown>) | undefined;
  onDone: () => void;
}) {
  const { mosqueId } = useSite();
  const refuse = useDecision(onDone);
  const back = useWrite((note: string) => sendBack?.(note) ?? Promise.resolve(), {
    refresh: [moneyKey(mosqueId)],
    done: onDone,
  });
  const send = sendBack ? back : refuse;
  type Refusal = Extract<Shape<'MoneyDecision'>, { result: 'refused' }>;
  const form = useStaffForm<{ reason: string }, Refusal>(
    // The rule for the reason is the same for both, and a statement never travels in this body.
    MoneyDecision as never,
    { reason: '' },
    {
      refused: send.error,
      shape: ({ reason }) => ({
        result: 'refused',
        what: what === 'statement' ? 'entry' : what,
        id,
        reason,
      }),
    },
  );
  return (
    <form
      noValidate
      className="mt-3 border-s-4 border-gold bg-paper p-4"
      onSubmit={(e) =>
        void form.handleSubmit((body) =>
          sendBack ? back.mutate(body.reason) : refuse.mutate(body),
        )(e)
      }
    >
      <AreaField
        label="Reason"
        hint="The treasurer reads this. Write nothing about a person who gave."
        maxLength={500}
        {...form.register('reason')}
        error={form.formState.errors.reason?.message}
      />
      <Buttons act={act} send={send} onDone={onDone} />
    </form>
  );
}
