import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, exists, inArray, isNull, lt, sql, type SQLWrapper } from 'drizzle-orm';
import type { routes } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { SIGNED_WAIT_DAYS, type PaymentProblem } from '@mosque/domain';
import { Payments } from '@mosque/payments';
import {
  campaign,
  claim,
  claimItem,
  declaration,
  deposit,
  depositItem,
  entry,
  entryPart,
  event as signed,
  fund,
  gift,
  journal,
  line,
} from '@mosque/db/schema/finance';
import type { InputOf } from '../http/endpoint.js';
import { ApiProblem, notFound } from '../http/problem.js';
import {
  decodeCursor,
  encodeCursor,
  namesOf,
  pageOf,
  UUID,
  type Paging,
} from '../registry/shared.js';
import { claimViews } from './claims.service.js';
import {
  checked,
  DONE,
  eitherOfThem,
  explain,
  peopleOf,
  preparedNow,
  RETURNED_FIRST,
  sameMode,
} from './shared.js';

type EntryInput = InputOf<typeof routes.prepareMoneyEntry>['body'];
type EntryRow = typeof entry.$inferSelect;
interface Part {
  fundId: string;
  pence: number;
}

/** What people write in the book, and what the payment company sent. */
@Injectable()
export class BookService {
  constructor(
    private readonly database: Database,
    private readonly payments: Payments,
  ) {}

  entries(credential: Credential, mosqueId: string, query: Paging & { view: 'waiting' | 'all' }) {
    return this.read(credential, mosqueId, async (tx) => {
      const after = decodeCursor(query.cursor, UUID);
      const found = await tx.db
        .select()
        .from(entry)
        .where(
          and(
            query.view === 'waiting' ? isNull(entry.result) : undefined,
            after ? lt(entry.id, after) : undefined,
          ),
        )
        .orderBy(desc(entry.id))
        .limit(query.limit + 1);
      const { rows, nextCursor } = pageOf(found, query.limit);
      return { items: await entryViews(tx, rows), nextCursor };
    });
  }

  prepare(credential: Credential, mosqueId: string, key: string, input: EntryInput) {
    return this.write(credential, mosqueId, async (tx) => {
      await sameMode(tx, this.payments);
      const { body } = await once(
        tx,
        { key, route: 'prepareMoneyEntry', body: input },
        async () => {
          const { parts, ...facts } = await factsOf(tx, input);
          const [made] = await tx.db
            .insert(entry)
            .values({ ...facts, kind: input.kind, purpose: input.purpose, ...preparedNow(tx) })
            .returning({ id: entry.id });
          if (!made) throw new Error('The entry was not stored');
          if (parts.length)
            await tx.db
              .insert(entryPart)
              .values(parts.map((p) => ({ ...p, entryId: made.id, orgId: tx.orgId, mosqueId })));
          await tx.audit('entry.prepared', made.id, { kind: input.kind });
          return { status: 201, body: made };
        },
      );
      const [row] = await tx.db.select().from(entry).where(eq(entry.id, body.id));
      const [view] = await entryViews(tx, row ? [row] : []);
      if (!view) throw notFound('This entry');
      return view;
    });
  }

  journal(
    credential: Credential,
    mosqueId: string,
    query: Paging & { fundId?: string | undefined },
  ) {
    return this.read(credential, mosqueId, async (tx) => {
      const after = decodeCursor(query.cursor, UUID);
      const found = await tx.db
        .select({ ...JOURNAL, receiptNo: gift.receiptNo })
        .from(journal)
        .leftJoin(gift, eq(gift.id, journal.giftId))
        .where(
          and(
            after ? lt(journal.id, after) : undefined,
            query.fundId
              ? exists(
                  tx.db
                    .select({ one: sql`1` })
                    .from(line)
                    .where(and(eq(line.journalId, journal.id), eq(line.fundId, query.fundId))),
                )
              : undefined,
          ),
        )
        .orderBy(desc(journal.id))
        .limit(query.limit + 1);
      const { rows, nextCursor } = pageOf(found, query.limit);
      const lines = rows.length
        ? await tx.db
            .select({
              journalId: line.journalId,
              fund: fund.name,
              account: line.account,
              pence: line.pence,
            })
            .from(line)
            .innerJoin(fund, eq(fund.id, line.fundId))
            .where(
              inArray(
                line.journalId,
                rows.map((r) => r.id),
              ),
            )
            .orderBy(asc(line.id))
        : [];
      return {
        items: rows.map((row) => ({
          ...row,
          lines: lines
            .filter((l) => l.journalId === row.id)
            .map(({ journalId: _, ...facts }) => facts),
        })),
        nextCursor,
      };
    });
  }

  deposits(credential: Credential, mosqueId: string, paging: Paging) {
    return this.read(credential, mosqueId, async (tx) => {
      const [day, id] = decodeCursor(paging.cursor, DEPOSIT_CURSOR)?.split(' ') ?? [];
      const rows = await tx.db
        .select({
          id: deposit.id,
          pence: deposit.pence,
          arrivesOn: deposit.arrivesOn,
          status: deposit.status,
          problem: deposit.problem,
          seenAt: deposit.seenAt,
          items: sql<number>`(select count(*)::int from finance.deposit_item i where i.deposit_id = deposit.id)`,
        })
        .from(deposit)
        .where(day && id ? sql`(${deposit.arrivesOn}, ${deposit.id}) < (${day}, ${id})` : undefined)
        .orderBy(desc(deposit.arrivesOn), desc(deposit.id))
        .limit(paging.limit + 1);
      const page = rows.slice(0, paging.limit);
      const last = page.at(-1);
      const unknown = await unknownItems(
        tx,
        page.filter((d) => d.status === 'open'),
      );
      return {
        items: page.map(({ seenAt: _, ...d }) => ({ ...d, unknown: unknown.get(d.id) ?? [] })),
        nextCursor:
          rows.length > paging.limit && last ? encodeCursor(`${last.arrivesOn} ${last.id}`) : null,
      };
    });
  }

  problems(credential: Credential, mosqueId: string, paging: Paging) {
    return this.read(credential, mosqueId, async (tx) => {
      const [state, at, id] = decodeCursor(paging.cursor, PROBLEM_CURSOR)?.split(' ') ?? [];
      const rows = await tx.db
        .select()
        .from(signed)
        .where(
          and(
            inArray(signed.state, ['set_aside', 'explained']),
            state && at && id
              ? sql`(${signed.state}, ${signed.receivedAt}, ${signed.id}) < (${state}, ${at}::timestamptz, ${id})`
              : undefined,
          ),
        )
        // "set_aside" sorts after "explained", so the open ones come first.
        .orderBy(desc(signed.state), desc(signed.receivedAt), desc(signed.id))
        .limit(paging.limit + 1);
      const page = rows.slice(0, paging.limit);
      const last = page.at(-1);
      const name = await namesOf(
        tx,
        page.map((r) => r.explainedBy),
      );
      return {
        items: page.map((r) => ({
          id: r.id,
          type: r.type,
          account: r.account,
          happenedAt: r.happenedAt.toISOString(),
          problem: r.problem as PaymentProblem,
          pence: typeof r.facts.pence === 'number' ? r.facts.pence : null,
          currency: typeof r.facts.currency === 'string' ? r.facts.currency : null,
          refs: ['payment', 'refund', 'dispute', 'deposit', 'session']
            .map((k) => r.facts[k])
            .filter((v) => typeof v === 'string'),
          explanation: r.explanation,
          explainedBy: r.explainedBy && name(r.explainedBy),
        })),
        nextCursor:
          rows.length > paging.limit && last
            ? encodeCursor(`${last.state} ${last.receivedAt.toISOString()} ${last.id}`)
            : null,
      };
    });
  }

  explainProblem(credential: Credential, mosqueId: string, eventId: string, explanation: string) {
    return this.write(credential, mosqueId, async (tx) => {
      const { rowCount } = await tx.db
        .update(signed)
        .set({ state: 'explained', explanation, explainedBy: tx.actor.personId })
        .where(and(eq(signed.id, eventId), eq(signed.state, 'set_aside')));
      if (!rowCount) {
        const [row] = await tx.db.select().from(signed).where(eq(signed.id, eventId));
        if (row?.state === 'explained')
          throw new ApiProblem(409, 'already_explained', 'Somebody has explained this already.');
        throw notFound('This message');
      }
      await tx.audit('payment.explained', eventId);
      return DONE;
    });
  }

  /** One gift, by the number on a receipt that somebody shows. Seeing the name is on record. */
  gift(credential: Credential, mosqueId: string, receiptNo: number) {
    return eitherOfThem(this.database, credential, mosqueId, async (tx) => {
      const { id, view } = await giftRecord(tx, receiptNo);
      if (view.giftAid) await tx.audit('declaration.opened', id, { receiptNo });
      return view;
    });
  }

  withdraw(credential: Credential, mosqueId: string, receiptNo: number) {
    return this.write(credential, mosqueId, async (tx) => {
      const before = await giftRecord(tx, receiptNo);
      if (!before.view.giftAid) throw notFound('Gift Aid for this gift');
      const { rowCount } = await tx.db
        .update(declaration)
        .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
        .where(and(eq(declaration.id, before.id), isNull(declaration.cancelledAt)));
      if (!rowCount) return before.view;
      await tx.audit('declaration.withdrawn', before.id, { receiptNo });
      return (await giftRecord(tx, receiptNo)).view;
    });
  }

  private read<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'finance:read', fn);
  }
  private write<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'finance:prepare', fn).catch(explain);
  }
}

const DEPOSIT_CURSOR = /^\d{4}-\d{2}-\d{2} \w{1,255}$/;
const PROBLEM_CURSOR = /^(set_aside|explained) \d{4}-\d{2}-\d{2}T[\d:.]+Z \w{1,255}$/;

// The names of tables are written out below: in a query on one table, Drizzle leaves them away,
// and then a subquery would compare a row with itself.
const corrected = sql<boolean>`exists (select from finance.journal back
  where back.mosque_id = journal.mosque_id and back.source = 'correction:' || journal.id)`;
const JOURNAL = {
  id: journal.id,
  kind: journal.kind,
  source: journal.source,
  bookedOn: journal.bookedOn,
  /** An entry is named by its own number, and a correction by the one that it corrects. */
  purpose: sql<string | null>`(select e.purpose from finance.entry e where e.result = 'approved'
    and journal.kind = 'entry' and journal.source in ('entry:' || e.id, 'correction:' || e.corrects))`,
  corrected,
  // The same three conditions that the database checks when a correction is approved.
  correctable: sql<boolean>`journal.source like 'entry:%' and not ${corrected}
    and not exists (select from finance.deposit_item i join finance.deposit d on d.id = i.deposit_id
      where i.journal_id = journal.id and d.status <> 'open')`,
};

/** What each kind of entry is about, and how much. The amount of an item comes from the item. */
async function factsOf(
  tx: SiteTx,
  input: EntryInput,
): Promise<
  Partial<Pick<EntryRow, 'payee' | 'itemId' | 'itemAccount' | 'claimId' | 'corrects'>> & {
    pence: number;
    parts: Part[];
  }
> {
  const total = (parts: Part[]) => parts.reduce((n, p) => n + p.pence, 0);
  switch (input.kind) {
    case 'payment_out':
      return { payee: input.payee, pence: total(input.parts), parts: input.parts };
    case 'gift_aid':
      return { claimId: input.claimId, pence: total(input.parts), parts: input.parts };
    case 'provider_item': {
      const [item] = await tx.db.select().from(depositItem).where(eq(depositItem.id, input.itemId));
      if (!item) throw notFound('This item');
      if (item.journalId)
        throw new ApiProblem(409, 'item_explained', 'This item is in the book already.');
      const [inside] = await tx.db
        .select({ seenAt: deposit.seenAt, waits: returnedWaits(item.source) })
        .from(deposit)
        .where(eq(deposit.id, item.depositId));
      if (inside?.waits) throw new ApiProblem(409, 'item_will_come', RETURNED_FIRST);
      if (!isForPerson(tx, item.source, inside?.seenAt))
        throw new ApiProblem(
          409,
          'item_will_come',
          'The payment company sends a signed message for this item, and the entry comes from that. If none has come after three days, you can explain it here.',
        );
      const pence = Math.abs(item.pence);
      return {
        itemId: item.id,
        itemAccount: input.account,
        pence,
        parts: [{ fundId: input.fundId, pence }],
      };
    }
    case 'correction': {
      const [wrong] = await tx.db
        .select({
          correctable: JOURNAL.correctable,
          pence: sql`(select sum(l.pence) from finance.line l
            where l.journal_id = journal.id and l.pence > 0)`.mapWith(Number),
        })
        .from(journal)
        .where(eq(journal.id, input.corrects));
      if (!wrong) throw notFound('This entry');
      if (!wrong.correctable)
        throw new ApiProblem(
          409,
          'not_correctable',
          'Only an entry that people wrote can be corrected, once, and not after its deposit is in the book.',
        );
      return { corrects: input.corrects, pence: wrong.pence, parts: [] };
    }
  }
}

/** A deposit that came back, and whose entry comes by itself. One that never adds up has none. */
const returnedWaits = (source: SQLWrapper | string) =>
  sql`exists (select from finance.deposit d where 'deposit_failed:' || d.id = ${source}
    and (d.status = 'posted' or (d.status = 'open' and d.problem is null)))`.mapWith(Boolean);
/**
 * A refund or a dispute gets its entry from a signed message. A person writes about what the
 * company did by itself, and about a movement whose message never came.
 */
const isForPerson = (tx: SiteTx, source: string, seenAt: Date | undefined) =>
  source.startsWith('item:') ||
  (seenAt !== undefined && tx.now.getTime() - seenAt.getTime() > SIGNED_WAIT_DAYS * 86_400_000);

async function entryViews(tx: SiteTx, rows: EntryRow[]) {
  if (rows.length === 0) return [];
  const itemIds = rows.flatMap((r) => (r.itemId ? [r.itemId] : []));
  const items = itemIds.length
    ? await tx.db.select().from(depositItem).where(inArray(depositItem.id, itemIds))
    : [];
  const wrongIds = rows.flatMap((r) => (r.corrects ? [r.corrects] : []));
  const wrong = wrongIds.length
    ? await tx.db
        .select({
          entryId: entry.id,
          about: {
            id: journal.id,
            kind: entry.kind,
            payee: entry.payee,
            purpose: entry.purpose,
            bookedOn: journal.bookedOn,
          },
        })
        .from(journal)
        .innerJoin(entry, eq(journal.source, sql`'entry:' || ${entry.id}`))
        .where(inArray(journal.id, wrongIds))
    : [];
  const parts = await tx.db
    .select({ entryId: entryPart.entryId, id: fund.id, name: fund.name, pence: entryPart.pence })
    .from(entryPart)
    .innerJoin(fund, eq(fund.id, entryPart.fundId))
    .where(inArray(entryPart.entryId, [...rows.map((r) => r.id), ...wrong.map((w) => w.entryId)]))
    .orderBy(asc(fund.name));
  const claimIds = rows.flatMap((r) => (r.claimId ? [r.claimId] : []));
  const claims = claimIds.length
    ? await claimViews(tx, await tx.db.select().from(claim).where(inArray(claim.id, claimIds)))
    : [];
  const name = await namesOf(tx, rows.flatMap(peopleOf));
  return rows.map((r) => {
    const item = items.find((i) => i.id === r.itemId);
    const paid = claims.find((c) => c.id === r.claimId);
    const corrected = wrong.find((w) => w.about.id === r.corrects);
    return {
      id: r.id,
      kind: r.kind,
      pence: r.pence,
      payee: r.payee,
      purpose: r.purpose,
      parts: parts
        .filter((p) => p.entryId === (corrected?.entryId ?? r.id))
        .map((p) => ({ fund: { id: p.id, name: p.name }, pence: p.pence })),
      item:
        item && r.itemAccount
          ? { id: item.id, kind: item.kind, pence: item.pence, account: r.itemAccount }
          : null,
      claim: paid
        ? { id: paid.id, sentOn: paid.sentOn, asksPence: paid.asksPence, paidPence: paid.paidPence }
        : null,
      corrects: corrected?.about ?? null,
      ...checked(tx, r, name),
    };
  });
}

/** What keeps each deposit open: at most 100 for one of them. */
async function unknownItems(tx: SiteTx, deposits: { id: string; seenAt: Date }[]) {
  const found = new Map<string, ReturnType<typeof itemView>[]>();
  for (const { id, seenAt } of deposits) {
    const rows = await tx.db
      .select({
        row: depositItem,
        waits: returnedWaits(depositItem.source),
        prepared: exists(
          tx.db
            .select({ one: sql`1` })
            .from(entry)
            .where(and(eq(entry.itemId, depositItem.id), isNull(entry.result))),
        ).mapWith(Boolean),
      })
      .from(depositItem)
      .where(and(eq(depositItem.depositId, id), isNull(depositItem.journalId)))
      .orderBy(asc(depositItem.id))
      .limit(100);
    found.set(
      id,
      rows.map((r) => itemView(r, !r.waits && isForPerson(tx, r.row.source, seenAt))),
    );
  }
  return found;
}
const itemView = (
  {
    row,
    waits,
    prepared,
  }: { row: typeof depositItem.$inferSelect; waits: boolean; prepared: boolean },
  needsPerson: boolean,
) => ({
  id: row.id,
  kind: row.kind,
  pence: row.pence,
  feePence: row.feePence,
  needsPerson,
  cameBack: waits,
  prepared,
});

async function giftRecord(tx: SiteTx, receiptNo: number) {
  const [row] = await tx.db
    .select({
      gift,
      campaign: campaign.title,
      fund: fund.name,
      declaration,
      claimed: exists(
        tx.db
          .select({ one: sql`1` })
          .from(claimItem)
          .where(
            and(
              eq(claimItem.giftId, gift.id),
              eq(claimItem.kind, 'gift'),
              isNull(claimItem.releasedAt),
            ),
          ),
      ).mapWith(Boolean),
    })
    .from(gift)
    .innerJoin(campaign, eq(campaign.id, gift.campaignId))
    .innerJoin(fund, eq(fund.id, gift.fundId))
    .leftJoin(declaration, eq(declaration.id, gift.id))
    .where(eq(gift.receiptNo, receiptNo));
  if (!row?.gift.paidAt || !row.gift.paymentRef) throw notFound('A gift with this receipt number');
  const d = row.declaration;
  return {
    id: row.gift.id,
    view: {
      receiptNo,
      pence: row.gift.pence,
      returnedPence: row.gift.returnedPence,
      paidAt: row.gift.paidAt.toISOString(),
      paymentRef: row.gift.paymentRef,
      campaign: row.campaign,
      fund: row.fund,
      giftAid: d && {
        name: [d.title, d.firstName, d.lastName].filter(Boolean).join(' '),
        givenAt: d.givenAt.toISOString(),
        withdrawnAt: d.cancelledAt?.toISOString() ?? null,
        claimed: row.claimed,
      },
    },
  };
}
