import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { ItemInput, RepairInput } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { issue, item, loan, room } from '@mosque/db/schema/facilities';
import { person } from '@mosque/db/schema/registry';
import { addDays, localDateAt } from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, encodeCursor, ruleOf, uniqueAs, type Paging } from '../registry/shared.js';

const NAME = /^.{1,80}$/su;
const LONGEST_LOAN_DAYS = 366;
/** Danger or not, when, and which. Dangers come first in the list of open reports. */
const REPAIR_CURSOR = /^(true|false) \d{4}-\d{2}-\d{2}T[\d:.]+Z [0-9a-f-]{36}$/;

/** What the mosque owns, who has it now, and what needs repair. */
@Injectable()
export class EquipmentService {
  constructor(private readonly database: Database) {}

  list(credential: Credential, mosqueId: string, paging: Paging) {
    return this.use(credential, mosqueId, async (tx) => {
      const after = decodeCursor(paging.cursor, NAME);
      const rows = await itemRows(
        tx,
        after ? sql`lower(${item.name}) > lower(${after})` : undefined,
        paging.limit + 1,
      );
      const page = rows.slice(0, paging.limit);
      const last = page.at(-1);
      return {
        items: page.map((r) => itemView(tx, r)),
        nextCursor: rows.length > page.length && last ? encodeCursor(last.item.name) : null,
      };
    });
  }

  async add(credential: Credential, mosqueId: string, input: z.output<typeof ItemInput>) {
    const id = await this.manage(credential, mosqueId, async (tx) => {
      const [row] = await sameName(() =>
        tx.db
          .insert(item)
          .values({ orgId: tx.orgId, mosqueId, ...input })
          .returning({ id: item.id }),
      );
      if (!row) throw new Error('The item was not stored');
      await tx.audit('item.added', row.id);
      return row.id;
    });
    return this.one(credential, mosqueId, id);
  }

  async change(
    credential: Credential,
    mosqueId: string,
    itemId: string,
    input: z.output<typeof ItemInput> & { inUse: boolean },
  ) {
    await this.manage(credential, mosqueId, async (tx) => {
      const { rowCount } = await sameName(() =>
        tx.db.update(item).set(input).where(here(tx, itemId)),
      );
      if (!rowCount) throw notFound('This item');
      await tx.audit('item.changed', itemId, { inUse: input.inUse });
    });
    // Who has an item is open only to work that lends, so the answer is read that way.
    return this.one(credential, mosqueId, itemId);
  }

  lend(
    credential: Credential,
    mosqueId: string,
    itemId: string,
    key: string,
    input: { borrower: string; phone: string | null; dueOn: string },
  ) {
    return this.use(credential, mosqueId, async (tx) => {
      const body = { itemId, ...input };
      await once(tx, { key, route: 'lendItem', body }, async () => {
        await readItem(tx, itemId);
        const today = localDateAt(tx.now.getTime());
        if (input.dueOn < today || input.dueOn > addDays(today, LONGEST_LOAN_DAYS))
          throw new ApiProblem(422, 'invalid_date', 'This return date cannot be used.', [
            { path: 'dueOn', message: 'Choose today or a later date, at most a year ahead.' },
          ]);
        const [made] = await tx.db
          .insert(loan)
          .values({
            orgId: tx.orgId,
            mosqueId,
            itemId,
            ...input,
            lentBy: tx.actor.personId,
            lentAt: tx.now,
          })
          .returning({ id: loan.id });
        if (!made) throw new Error('The loan was not stored');
        await tx.audit('item.lent', itemId, { loanId: made.id });
        return { status: 201, body: made };
      });
      return readItem(tx, itemId);
    }).catch((error: unknown) => {
      const rule = ruleOf(error);
      if (rule === 'loan_once')
        throw new ApiProblem(409, 'item_lent', 'Someone has this item. It has to come back first.');
      if (rule === 'item_not_in_use')
        throw new ApiProblem(409, 'item_not_in_use', 'This item is not in use any more.');
      throw error;
    });
  }

  giveBack(credential: Credential, mosqueId: string, itemId: string, loanId: string) {
    return this.use(credential, mosqueId, async (tx) => {
      const mine = and(eq(loan.id, loanId), eq(loan.itemId, itemId), eq(loan.mosqueId, mosqueId));
      const [found] = await tx.db.select().from(loan).where(mine).for('update');
      if (!found) throw notFound('This loan');
      if (!found.returnedAt) {
        await tx.db
          .update(loan)
          .set({ returnedTo: tx.actor.personId, returnedAt: tx.now })
          .where(mine);
        await tx.audit('item.returned', itemId, { loanId });
      }
      return readItem(tx, itemId);
    });
  }

  // Repairs

  repairs(credential: Credential, mosqueId: string, paging: Paging & { closed: boolean }) {
    return this.use(credential, mosqueId, async (tx) => {
      const [danger, at, id] = decodeCursor(paging.cursor, REPAIR_CURSOR)?.split(' ') ?? [];
      const place = sql`(${danger}::boolean, ${at}::timestamptz, ${id}::uuid)`;
      const rows = await repairRows(
        tx,
        paging.closed
          ? and(
              eq(issue.status, 'closed'),
              id
                ? sql`(${issue.closedAt}, ${issue.id}) < (${at}::timestamptz, ${id}::uuid)`
                : undefined,
            )
          : and(
              ne(issue.status, 'closed'),
              id
                ? sql`(not ${issue.danger}, ${issue.reportedAt}, ${issue.id}) > ${place}`
                : undefined,
            ),
        paging.closed
          ? [desc(issue.closedAt), desc(issue.id)]
          : [desc(issue.danger), asc(issue.reportedAt), asc(issue.id)],
        paging.limit + 1,
      );
      const page = rows.slice(0, paging.limit);
      const last = page.at(-1)?.row;
      const lastAt = last && (paging.closed ? last.closedAt : last.reportedAt);
      return {
        items: page.map(repairView),
        nextCursor:
          rows.length > page.length && last && lastAt
            ? encodeCursor(`${!last.danger} ${lastAt.toISOString()} ${last.id}`)
            : null,
      };
    });
  }

  report(
    credential: Credential,
    mosqueId: string,
    key: string,
    input: z.output<typeof RepairInput>,
  ) {
    return this.use(credential, mosqueId, async (tx) => {
      const { body } = await once(tx, { key, route: 'reportRepair', body: input }, async () => {
        if (input.itemId) await readItem(tx, input.itemId);
        if (input.roomId) {
          const [found] = await tx.db
            .select({ id: room.id })
            .from(room)
            .where(and(eq(room.id, input.roomId), eq(room.mosqueId, mosqueId)));
          if (!found) throw notFound('This room');
        }
        const [made] = await tx.db
          .insert(issue)
          .values({
            orgId: tx.orgId,
            mosqueId,
            ...input,
            reportedBy: tx.actor.personId,
            reportedAt: tx.now,
          })
          .returning({ id: issue.id });
        if (!made) throw new Error('The report was not stored');
        await tx.audit('repair.reported', made.id, { danger: input.danger });
        return { status: 201, body: made };
      });
      return readRepair(tx, body.id);
    });
  }

  assign(credential: Credential, mosqueId: string, repairId: string, to: string) {
    return this.manage(credential, mosqueId, async (tx) => {
      const row = await holdOpen(tx, repairId);
      if (row.assignedTo !== to) {
        await tx.db
          .update(issue)
          .set({ status: 'assigned', assignedTo: to })
          .where(eq(issue.id, repairId));
        await tx.audit('repair.assigned', repairId);
      }
      return readRepair(tx, repairId);
    });
  }

  finish(credential: Credential, mosqueId: string, repairId: string, outcome: string) {
    return this.manage(credential, mosqueId, async (tx) => {
      await holdOpen(tx, repairId);
      await tx.db
        .update(issue)
        .set({ status: 'closed', outcome, closedBy: tx.actor.personId, closedAt: tx.now })
        .where(eq(issue.id, repairId));
      await tx.audit('repair.closed', repairId);
      return readRepair(tx, repairId);
    });
  }

  private one(credential: Credential, mosqueId: string, itemId: string) {
    return this.use(credential, mosqueId, (tx) => readItem(tx, itemId));
  }
  private use<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'facilities:use', fn, 'operations');
  }
  private manage<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'facilities:manage', fn, 'operations');
  }
}

const here = (tx: SiteTx, id: string) => and(eq(item.id, id), eq(item.mosqueId, tx.mosqueId));
const sameName = <T>(run: () => Promise<T>) =>
  uniqueAs(
    'name_taken',
    'An item with this name exists. Add a number, such as “Chair set 2”.',
    run,
  );

const itemRows = (tx: SiteTx, where: ReturnType<typeof and>, limit: number) =>
  tx.db
    .select({ item, loan })
    .from(item)
    .leftJoin(loan, and(eq(loan.itemId, item.id), isNull(loan.returnedAt)))
    .where(and(eq(item.mosqueId, tx.mosqueId), where))
    .orderBy(asc(sql`lower(${item.name})`))
    .limit(limit);
const itemView = (tx: SiteTx, row: Awaited<ReturnType<typeof itemRows>>[number]) => ({
  id: row.item.id,
  name: row.item.name,
  keptAt: row.item.keptAt,
  inUse: row.item.inUse,
  loan: row.loan && {
    id: row.loan.id,
    borrower: row.loan.borrower,
    phone: row.loan.phone,
    dueOn: row.loan.dueOn,
    overdue: row.loan.dueOn < localDateAt(tx.now.getTime()),
    lentAt: row.loan.lentAt.toISOString(),
  },
});
async function readItem(tx: SiteTx, id: string) {
  const [found] = await itemRows(tx, eq(item.id, id), 1);
  if (!found) throw notFound('This item');
  return itemView(tx, found);
}

async function holdOpen(tx: SiteTx, id: string) {
  const [row] = await tx.db
    .select()
    .from(issue)
    .where(and(eq(issue.id, id), eq(issue.mosqueId, tx.mosqueId)))
    .for('update');
  if (!row) throw notFound('This report');
  if (row.status === 'closed')
    throw new ApiProblem(
      409,
      'repair_closed',
      'This report is closed. If the fault is back, report it again.',
    );
  return row;
}
const repairRows = (
  tx: SiteTx,
  where: ReturnType<typeof and>,
  order: ReturnType<typeof asc>[],
  limit: number,
) =>
  tx.db
    .select({ row: issue, room: room.name, item: item.name, by: person.displayName })
    .from(issue)
    .leftJoin(room, eq(room.id, issue.roomId))
    .leftJoin(item, eq(item.id, issue.itemId))
    .leftJoin(person, eq(person.id, issue.reportedBy))
    .where(and(eq(issue.mosqueId, tx.mosqueId), where))
    .orderBy(...order)
    .limit(limit);
const repairView = (r: Awaited<ReturnType<typeof repairRows>>[number]) => ({
  id: r.row.id,
  title: r.row.title,
  detail: r.row.detail,
  danger: r.row.danger,
  barrier: r.row.barrier,
  about: r.room ?? r.item,
  status: r.row.status,
  reportedAt: r.row.reportedAt.toISOString(),
  reportedBy: r.by ?? 'Unknown',
  assignedTo: r.row.assignedTo,
  outcome: r.row.outcome,
  closedAt: r.row.closedAt?.toISOString() ?? null,
});
async function readRepair(tx: SiteTx, id: string) {
  const [found] = await repairRows(tx, eq(issue.id, id), [asc(issue.id)], 1);
  if (!found) throw notFound('This report');
  return repairView(found);
}
