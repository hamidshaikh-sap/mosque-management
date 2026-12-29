import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { routes } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { openItem, statement, statementLine } from '@mosque/db/schema/finance';
import type { InputOf } from '../http/endpoint.js';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, namesOf, pageOf, UUID, type Paging } from '../registry/shared.js';
import { checked, explain, preparedNow } from './shared.js';

type StatementInput = InputOf<typeof routes.enterStatement>['body'];
type Answer = InputOf<typeof routes.answerStatementLine>['body'];
type StatementRow = typeof statement.$inferSelect;

/** The bank's own list, next to the book. A person says which line is which entry. */
@Injectable()
export class StatementsService {
  constructor(private readonly database: Database) {}

  list(credential: Credential, mosqueId: string, paging: Paging) {
    return this.read(credential, mosqueId, async (tx) => {
      const after = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .select()
        .from(statement)
        .where(after ? lt(statement.id, after) : undefined)
        .orderBy(desc(statement.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      const items = [];
      for (const row of rows) items.push(await statementView(tx, row));
      return { items, nextCursor };
    });
  }

  enter(credential: Credential, mosqueId: string, key: string, input: StatementInput) {
    const { rows, ...facts } = input;
    if (facts.toOn < facts.fromOn || Date.parse(facts.toOn) - Date.parse(facts.fromOn) > DAYS_MS)
      throw new ApiProblem(422, 'invalid_days', 'Check the days of the statement.', [
        {
          path: 'toOn',
          message: 'It ends on or after its first day, and covers 100 days at most.',
        },
      ]);
    const outside = rows.findIndex((r) => r.on < facts.fromOn || r.on > facts.toOn);
    if (outside >= 0)
      throw new ApiProblem(422, 'line_day', 'A line has a day that is outside the statement.', [
        { path: `rows.${outside}.on`, message: 'Use a day of this statement.' },
      ]);
    return this.write(credential, mosqueId, async (tx) => {
      const { body } = await once(tx, { key, route: 'enterStatement', body: input }, async () => {
        const [made] = await tx.db
          .insert(statement)
          .values({ ...facts, ...preparedNow(tx) })
          .returning({ id: statement.id });
        if (!made) throw new Error('The statement was not stored');
        if (rows.length)
          await tx.db.insert(statementLine).values(
            rows.map((r) => ({
              orgId: tx.orgId,
              mosqueId,
              statementId: made.id,
              onDay: r.on,
              text: r.text,
              pence: r.pence,
            })),
          );
        await tx.audit('statement.entered', made.id, { lines: rows.length });
        return { status: 201, body: made };
      });
      return oneStatement(tx, body.id);
    });
  }

  get(credential: Credential, mosqueId: string, statementId: string) {
    return this.read(credential, mosqueId, (tx) => oneStatement(tx, statementId));
  }

  lines(
    credential: Credential,
    mosqueId: string,
    statementId: string,
    query: Paging & { view: 'open' | 'explained' | 'all' },
  ) {
    return this.read(credential, mosqueId, async (tx) => {
      await oneStatement(tx, statementId);
      const after = decodeCursor(query.cursor, UUID);
      const found = await tx.db
        .select()
        .from(statementLine)
        .where(
          and(
            eq(statementLine.statementId, statementId),
            after ? gt(statementLine.id, after) : undefined,
            query.view === 'open'
              ? and(isNull(statementLine.journalId), isNull(statementLine.explanation))
              : query.view === 'explained'
                ? isNotNull(statementLine.explanation)
                : undefined,
          ),
        )
        .orderBy(asc(statementLine.id))
        .limit(query.limit + 1);
      const { rows, nextCursor } = pageOf(found, query.limit);
      const { rows: matches } = await tx.db.execute<
        Found & { line_id: string; chosen: boolean }
      >(sql`
        select l.id as line_id, l.journal_id is not null as chosen, j.id, j.kind, j.booked_on, ${LABEL}
        from ${statementLine} l cross join lateral (
          select x.* from finance.journal x where x.mosque_id = l.mosque_id and (
            x.id = l.journal_id or (l.journal_id is null and l.explanation is null
              -- Payments out can take weeks to reach the bank. Nothing arrives there long before.
              and x.booked_on between l.on_day - 100 and l.on_day + 10
              and app.at_the_bank(x.id) = l.pence
              and not exists (select from finance.statement_line m where m.journal_id = x.id)))
          order by abs(x.booked_on - l.on_day), x.id limit 5) j
        where l.statement_id = ${statementId}
          and l.id = any(${sql.param(rows.map((r) => r.id))}::uuid[])
        order by l.id, abs(j.booked_on - l.on_day), j.id`);
      const name = await namesOf(
        tx,
        rows.map((r) => r.answeredBy),
      );
      return {
        items: rows.map((r) => {
          const own = matches.filter((m) => m.line_id === r.id);
          const chosen = own.find((m) => m.chosen);
          return {
            id: r.id,
            onDay: r.onDay,
            text: r.text,
            pence: r.pence,
            match: chosen ? bookView(chosen) : null,
            explanation: r.explanation,
            answeredBy: r.answeredBy && name(r.answeredBy),
            could: own.filter((m) => !m.chosen).map(bookView),
          };
        }),
        nextCursor,
      };
    });
  }

  answer(
    credential: Credential,
    mosqueId: string,
    { statementId, lineId }: { statementId: string; lineId: string },
    answer: Answer,
  ) {
    return this.write(credential, mosqueId, async (tx) => {
      const { rowCount } = await tx.db
        .update(statementLine)
        .set({
          journalId: 'journalId' in answer ? answer.journalId : null,
          explanation: 'explanation' in answer ? answer.explanation : null,
        })
        .where(and(eq(statementLine.id, lineId), eq(statementLine.statementId, statementId)));
      if (!rowCount) throw notFound('This line');
      return oneStatement(tx, statementId);
    });
  }

  entries(credential: Credential, mosqueId: string, statementId: string, paging: Paging) {
    return this.read(credential, mosqueId, async (tx) => {
      await oneStatement(tx, statementId);
      const after = decodeCursor(paging.cursor, UUID);
      const { rows } = await tx.db.execute<
        Found & { pence: string; explanation: string | null; explained_by: string | null }
      >(
        sql`select j.id, j.kind, j.booked_on, ${LABEL}, app.at_the_bank(j.id) as pence,
          o.explanation, o.explained_by
          ${NOT_ON_IT(statementId)} ${after ? sql`and j.id > ${after}` : sql``}
          order by j.id limit ${paging.limit + 1}`,
      );
      const page = pageOf(rows, paging.limit);
      const name = await namesOf(
        tx,
        page.rows.map((r) => r.explained_by),
      );
      return {
        items: page.rows.map((r) => ({
          ...bookView(r),
          pence: Number(r.pence),
          explanation: r.explanation,
          explainedBy: r.explained_by && name(r.explained_by),
        })),
        nextCursor: page.nextCursor,
      };
    });
  }

  explainEntry(
    credential: Credential,
    mosqueId: string,
    { statementId, journalId }: { statementId: string; journalId: string },
    explanation: string,
  ) {
    return this.write(credential, mosqueId, async (tx) => {
      const view = await oneStatement(tx, statementId);
      if (view.state !== 'matching') throw LOCKED;
      const { rows } = await tx.db.execute(
        sql`select j.id ${NOT_ON_IT(statementId)} and j.id = ${journalId}`,
      );
      if (rows.length === 0) throw notFound('This entry among the open ones');
      await tx.db
        .insert(openItem)
        .values({ orgId: tx.orgId, mosqueId, statementId, journalId, explanation })
        .onConflictDoUpdate({
          target: [openItem.statementId, openItem.journalId],
          set: { explanation },
        });
      return oneStatement(tx, statementId);
    });
  }

  move(
    credential: Credential,
    mosqueId: string,
    statementId: string,
    to: 'ready' | 'matching' | 'dropped',
  ) {
    return this.write(credential, mosqueId, async (tx) => {
      const before = await oneStatement(tx, statementId);
      if (before.state === to) return before;
      if (before.state === 'approved' || before.state === 'dropped') throw LOCKED;
      const { rowCount } = await tx.db
        .update(statement)
        .set(to === 'dropped' ? { droppedAt: tx.now } : { readyAt: to === 'ready' ? tx.now : null })
        .where(eq(statement.id, statementId));
      if (!rowCount) throw LOCKED;
      await tx.audit('statement.moved', statementId, { to });
      return oneStatement(tx, statementId);
    });
  }

  sendBack(credential: Credential, mosqueId: string, statementId: string, note: string) {
    return this.database
      .withSite(credential, mosqueId, 'finance:review', async (tx) => {
        const before = await oneStatement(tx, statementId);
        if (before.state !== 'ready')
          throw new ApiProblem(
            409,
            'statement_not_ready',
            'Only a statement that is ready can be sent back.',
          );
        await tx.db
          .update(statement)
          .set({ readyAt: null, note })
          .where(eq(statement.id, statementId));
        await tx.audit('statement.moved', statementId, { to: 'returned' });
        return oneStatement(tx, statementId);
      })
      .catch(explain);
  }

  private read<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'finance:read', fn);
  }
  private write<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'finance:prepare', fn).catch(explain);
  }
}

const DAYS_MS = 99 * 86_400_000;
const LOCKED = new ApiProblem(
  409,
  'statement_locked',
  'This statement is ready, approved or dropped, so it does not change now.',
);

interface Found extends Record<string, unknown> {
  id: string;
  kind: string;
  booked_on: string;
  label: string;
}
const bookView = (r: Found) => ({
  journalId: r.id,
  kind: r.kind,
  label: r.label,
  bookedOn: r.booked_on,
});
/** Its purpose when people wrote it, or the payment company's own number. */
const LABEL = sql`coalesce(
  (select concat_ws(': ', e.payee, e.purpose) from finance.entry e where e.result = 'approved'
    and j.kind = 'entry' and j.source in ('entry:' || e.id, 'correction:' || e.corrects)),
  split_part(j.source, ':', 2)) as label`;

/** Entries at the bank that this statement does not show, or did not when it was approved. */
const NOT_ON_IT = (statementId: string) => sql`from finance.statement s
  join finance.journal j on j.mosque_id = s.mosque_id
  left join finance.open_item o on o.statement_id = s.id and o.journal_id = j.id
  where s.id = ${statementId} and (o.journal_id is not null or (s.result is null and s.dropped_at is null
    and j.booked_on <= s.to_on and app.at_the_bank(j.id) <> 0
    and not exists (select from finance.statement_line m where m.journal_id = j.id)))`;

async function oneStatement(tx: SiteTx, statementId: string) {
  const [row] = await tx.db.select().from(statement).where(eq(statement.id, statementId));
  if (!row) throw notFound('This statement');
  return statementView(tx, row);
}

async function statementView(tx: SiteTx, r: StatementRow) {
  const open = r.result === null && r.droppedAt === null;
  const { rows } = await tx.db.execute<{
    lines: number;
    open_lines: number;
    explained_lines: number;
    lines_pence: string;
    lines_out: string;
    line_people: string[];
    open_entries: number;
    explained_entries: number;
    entries_pence: string;
    entries_out: string;
    entry_people: string[];
    book_pence: string;
    gap: string | null;
  }>(sql`select l.*, e.*,
    (select coalesce(sum(b.pence), 0) from finance.line b join finance.journal j on j.id = b.journal_id
      where b.account = 'bank' and j.booked_on <= ${r.toOn}) as book_pence,
    ${open ? sql`app.statement_gap(${r.id})` : sql`null::text`} as gap
    from (select count(*)::int as lines,
        count(*) filter (where num_nonnulls(journal_id, explanation) = 0)::int as open_lines,
        count(explanation)::int as explained_lines,
        coalesce(sum(pence) filter (where explanation is not null), 0) as lines_pence,
        coalesce(-sum(pence) filter (where explanation is not null and pence < 0), 0) as lines_out,
        coalesce(array_agg(distinct answered_by) filter (where answered_by is not null), '{}') as line_people
        from ${statementLine} where statement_id = ${r.id}) l,
      (select count(*) filter (where o.journal_id is null)::int as open_entries,
        count(o.journal_id)::int as explained_entries,
        coalesce(sum(app.at_the_bank(j.id)) filter (where o.journal_id is not null), 0) as entries_pence,
        coalesce(-sum(least(app.at_the_bank(j.id), 0)) filter (where o.journal_id is not null), 0) as entries_out,
        coalesce(array_agg(distinct o.explained_by) filter (where o.explained_by is not null), '{}') as entry_people
        ${NOT_ON_IT(r.id)}) e`);
  const [counted] = rows;
  if (!counted) throw new Error('The statement was not counted');
  const workers = [
    ...new Set(
      [r.preparedBy, r.readyBy, ...counted.line_people, ...counted.entry_people].filter(
        (id) => id !== null,
      ),
    ),
  ];
  const name = await namesOf(tx, [...workers, r.reviewedBy]);
  return {
    id: r.id,
    fromOn: r.fromOn,
    toOn: r.toOn,
    openingPence: r.openingPence,
    closingPence: r.closingPence,
    state: r.droppedAt
      ? ('dropped' as const)
      : r.result === 'approved'
        ? ('approved' as const)
        : r.readyAt
          ? ('ready' as const)
          : ('matching' as const),
    note: r.note,
    gap: counted.gap,
    lines: counted.lines,
    openLines: counted.open_lines,
    openEntries: counted.open_entries,
    explained: {
      lines: counted.explained_lines,
      linesPence: Number(counted.lines_pence),
      linesOutPence: Number(counted.lines_out),
      entries: counted.explained_entries,
      entriesPence: Number(counted.entries_pence),
      entriesOutPence: Number(counted.entries_out),
    },
    bookPence: Number(counted.book_pence),
    workedBy: workers.map(name),
    ...checked(tx, r, name),
    mine: workers.includes(tx.actor.personId),
  };
}
