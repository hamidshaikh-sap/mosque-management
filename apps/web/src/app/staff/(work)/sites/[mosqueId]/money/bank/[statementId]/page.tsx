'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { EntryExplanation } from '@mosque/contracts';
import {
  Buttons,
  Confirm,
  Empty,
  Loaded,
  More,
  Note,
  PageHead,
  Panel,
  Refusal,
  Submit,
  TextField,
} from '@/components/staff/kit';
import { Money, Standing, Views } from '@/components/staff/money';
import { useSite } from '@/components/staff/shell';
import { api, ask, shown, useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import {
  gapText,
  journalText,
  linesQuery,
  moneyKey,
  notOnItQuery,
  statementQuery,
  type Statement,
} from '@/lib/staff-money';
import { shortDate } from '@/lib/staff-time';

const useStatement = () => {
  const { statementId } = useParams<{ statementId: string }>();
  const { mosqueId, may } = useSite();
  return { statementId, mosqueId, path: { mosqueId, statementId }, may };
};

export default function OneStatement() {
  const { statementId, mosqueId } = useStatement();
  const { base } = useSite();
  const query = useQuery(statementQuery(mosqueId, statementId));
  const s = shown(query);
  const title = s ? `${shortDate(s.fromOn)} to ${shortDate(s.toOn)}` : 'Bank statement';
  return (
    <>
      <PageHead title={title} tab="Bank statement">
        <Link href={`${base}/money/bank`}>All statements and deposits</Link>
      </PageHead>
      <Loaded query={query}>
        {(statement) => (
          <>
            <Head statement={statement} />
            <Lines statement={statement} />
            <NotOnIt statement={statement} />
          </>
        )}
      </Loaded>
    </>
  );
}

const counted = (n: number, what: 'line' | 'entry') =>
  `${String(n)} ${n === 1 ? what : { line: 'lines', entry: 'entries' }[what]}`;

/** Apart, because a sum can hide large amounts that cancel each other out. */
const InAndOut = ({ sum, out }: { sum: number; out: number }) => (
  <>
    <Money pence={sum + out} /> in, <Money pence={out} /> out
  </>
);

function Head({ statement: s }: { statement: Statement }) {
  const { mosqueId, path, may } = useStatement();
  const move = useWrite(
    (to: Shape<'StatementMove'>['to']) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/finance/statements/{statementId}/state', {
          params: { path },
          body: { to },
        }),
      ),
    { refresh: [moneyKey(mosqueId)] },
  );
  const sendBack = (note: string) =>
    ask(
      api.POST('/v1/mosques/{mosqueId}/finance/statements/{statementId}/return', {
        params: { path },
        body: { note },
      }),
    );
  const open = s.state === 'matching' || s.state === 'ready';
  return (
    <Panel>
      <p className="text-lg">
        <Money pence={s.openingPence} /> at the start, <Money pence={s.closingPence} /> at the end
      </p>
      <p>
        On the last day the bank has <Money pence={s.closingPence} />, and the book has{' '}
        <Money pence={s.bookPence} />.
      </p>
      {s.explained.lines + s.explained.entries > 0 && (
        <p>
          Explained, but not matched: {counted(s.explained.lines, 'line')} of the bank (
          <InAndOut sum={s.explained.linesPence} out={s.explained.linesOutPence} />) and{' '}
          {counted(s.explained.entries, 'entry')} of the book (
          <InAndOut sum={s.explained.entriesPence} out={s.explained.entriesOutPence} />
          ).
        </p>
      )}
      {s.note && s.state === 'matching' && (
        <div className="mt-3 max-w-2xl">
          <Note tone="alert">The reviewer sent it back: {s.note}</Note>
        </div>
      )}
      {s.state === 'matching' && (
        <p className="mt-3 max-w-2xl" role="status">
          {s.gap ? gapText(s.gap) : 'Every line and every entry has an answer.'}
        </p>
      )}
      {s.state === 'dropped' ? (
        <p className="mt-3">
          It was dropped, so it does not count. Its lines and explanations stay here.
        </p>
      ) : s.state === 'matching' ? null : (
        <Standing what="statement" item={s} name="this statement" sendBack={sendBack}>
          <p>
            Compare the days, both balances and a few lines with the bank’s own statement, not with
            a copy from the treasurer.
          </p>
          <p>
            Read every explanation below. An explanation closes a gap without an entry in the book,
            so ask for proof of a large one.
          </p>
        </Standing>
      )}
      {open && may('finance:prepare') && (
        <div className="mt-4 flex flex-wrap gap-3">
          {s.state === 'ready' ? (
            <button type="button" className="button" onClick={() => move.mutate('matching')}>
              Take it back
            </button>
          ) : (
            !s.gap && (
              <Submit type="button" busy={move.isPending} onClick={() => move.mutate('ready')}>
                Send it to the reviewer
              </Submit>
            )
          )}
          <Confirm
            open="Drop this statement"
            title="Drop this statement?"
            act="Drop it"
            busy={move.isPending}
            run={() => move.mutateAsync('dropped')}
          >
            <p>
              Do this when it was entered wrongly. Its matches are undone, and you can enter these
              days again.
            </p>
          </Confirm>
        </div>
      )}
      <div className="mt-3 empty:hidden">
        <Refusal error={move.error} />
      </div>
    </Panel>
  );
}

const by = (who: string | null) => who && <span className="text-quiet"> · {who}</span>;
type Match = Shape<'StatementLine'>['could'][number];
const matchText = (m: Match) => `${journalText(m)}, ${m.label}, ${shortDate(m.bookedOn)}`;

function Lines({ statement }: { statement: Statement }) {
  const { mosqueId, statementId } = useStatement();
  const explained = statement.explained.lines;
  const [view, setView] = useState<'open' | 'explained' | 'all'>(
    statement.openLines > 0 ? 'open' : explained > 0 ? 'explained' : 'all',
  );
  const query = useInfiniteQuery(linesQuery(mosqueId, statementId, view));
  return (
    <Panel title="Lines of the bank">
      <Views
        of={[
          ['open', `Open (${String(statement.openLines)})`],
          ['explained', `Explained (${String(explained)})`],
          ['all', `All (${String(statement.lines)})`],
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
                {view === 'open'
                  ? 'Every line has an answer.'
                  : view === 'explained'
                    ? 'No line is only explained.'
                    : 'This statement has no lines.'}
              </Empty>
            );
          return (
            <>
              <ul className="divide-y divide-line border-y border-line">
                {all.map((l) => (
                  <Line key={l.id} line={l} change={statement.state === 'matching'} />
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

function Line({ line: l, change }: { line: Shape<'StatementLine'>; change: boolean }) {
  const { mosqueId, path, may } = useStatement();
  const [open, setOpen] = useState(false);
  const send = useWrite(
    (body: Shape<'LineAnswer'>) =>
      ask(
        api.PUT('/v1/mosques/{mosqueId}/finance/statements/{statementId}/lines/{lineId}', {
          params: { path: { ...path, lineId: l.id } },
          body,
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: () => setOpen(false) },
  );
  const can = change && may('finance:prepare');
  const answered = l.match !== null || l.explanation !== null;
  const named = <span className="sr-only">: {l.text}</span>;
  return (
    <li className="py-3">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span>
          <strong>{l.text}</strong>
          <span className="text-quiet"> · {shortDate(l.onDay)}</span>
        </span>
        <Money pence={l.pence} />
      </p>
      {l.match && (
        <p className="text-quiet">
          In the book: {matchText(l.match)}
          {by(l.answeredBy)}
        </p>
      )}
      {l.explanation && (
        <p className="max-w-2xl">
          Not in the book: {l.explanation}
          {by(l.answeredBy)}
        </p>
      )}
      {can && answered && (
        <button
          type="button"
          className="min-h-11 underline underline-offset-4"
          onClick={() => send.mutate({ open: true })}
        >
          Undo{named}
        </button>
      )}
      {can && !answered && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {l.could.map((m) => (
            <Submit
              key={m.journalId}
              type="button"
              busy={send.isPending}
              onClick={() => send.mutate({ journalId: m.journalId })}
            >
              It is {matchText(m)}
            </Submit>
          ))}
          {!l.could.length && (
            <p className="basis-full text-quiet">
              No free entry in the book has this amount. Write the entry first, or explain the line.
            </p>
          )}
          {!open && (
            <button type="button" className="button" onClick={() => setOpen(true)}>
              It is not in the book{named}
            </button>
          )}
        </div>
      )}
      {can && !answered && open && (
        <Why
          label="Why the book does not have it"
          hint="Such as rent that was paid in directly. Write no name of a person."
          send={send}
          run={(explanation) => send.mutate({ explanation })}
          onDone={() => setOpen(false)}
        />
      )}
      {!open && <Refusal error={send.error} />}
    </li>
  );
}

function Why({
  label,
  hint,
  before = '',
  send,
  run,
  onDone,
}: {
  label: string;
  hint: string;
  before?: string;
  send: { error: unknown; isPending: boolean };
  run: (explanation: string) => void;
  onDone: () => void;
}) {
  const form = useStaffForm<{ explanation: string }, Shape<'EntryExplanation'>>(
    EntryExplanation,
    { explanation: before },
    { refused: send.error },
  );
  return (
    <form
      noValidate
      className="mt-3 border-s-4 border-gold bg-paper p-4"
      onSubmit={(e) => void form.handleSubmit((b) => run(b.explanation))(e)}
    >
      <TextField
        label={label}
        hint={hint}
        maxLength={300}
        {...form.register('explanation')}
        error={form.formState.errors.explanation?.message}
      />
      <Buttons act="Save" send={send} onDone={onDone} />
    </form>
  );
}

function NotOnIt({ statement }: { statement: Statement }) {
  const { mosqueId, statementId } = useStatement();
  const query = useInfiniteQuery(notOnItQuery(mosqueId, statementId));
  return (
    <Panel title="In the book, but not on this statement">
      <p className="mb-3 max-w-2xl text-quiet">
        Such as a payment that has not left the bank yet. Each needs a short explanation.
      </p>
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length) return <Empty>The bank shows everything that is in the book.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line border-y border-line">
                {all.map((e) => (
                  <Missing key={e.journalId} entry={e} change={statement.state === 'matching'} />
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

function Missing({ entry: e, change }: { entry: Shape<'StatementEntry'>; change: boolean }) {
  const { mosqueId, path, may } = useStatement();
  const [open, setOpen] = useState(false);
  const send = useWrite(
    (explanation: string) =>
      ask(
        api.PUT('/v1/mosques/{mosqueId}/finance/statements/{statementId}/entries/{journalId}', {
          params: { path: { ...path, journalId: e.journalId } },
          body: { explanation },
        }),
      ),
    { refresh: [moneyKey(mosqueId)], done: () => setOpen(false) },
  );
  return (
    <li className="py-3">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="break-words">{matchText(e)}</span>
        <Money pence={e.pence} />
      </p>
      {e.explanation && (
        <p className="max-w-2xl">
          {e.explanation}
          {by(e.explainedBy)}
        </p>
      )}
      {change && may('finance:prepare') && !open && (
        <button type="button" className="button mt-2" onClick={() => setOpen(true)}>
          {e.explanation ? 'Change this' : 'Explain'}
          <span className="sr-only">: {e.label}</span>
        </button>
      )}
      {open && (
        <Why
          label="Why the bank does not show it yet"
          hint="Such as: paid on Monday, leaves on Wednesday."
          before={e.explanation ?? ''}
          send={send}
          run={(explanation) => send.mutate(explanation)}
          onDone={() => setOpen(false)}
        />
      )}
    </li>
  );
}
