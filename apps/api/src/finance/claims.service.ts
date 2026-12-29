import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { claim, claimItem, declaration, fund, gift } from '@mosque/db/schema/finance';
import { giftAidShares, localDateAt, SCHEDULE_HEAD, scheduleRow } from '@mosque/domain';
import { Payments } from '@mosque/payments';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, namesOf, pageOf, UUID, type Paging } from '../registry/shared.js';
import { checked, eitherOfThem, explain, peopleOf, preparedNow, sameMode } from './shared.js';

type ClaimRow = typeof claim.$inferSelect;

/** Gift Aid claims. The database chooses the gifts. Nothing is sent to HMRC from here. */
@Injectable()
export class ClaimsService {
  constructor(
    private readonly database: Database,
    private readonly payments: Payments,
  ) {}

  list(credential: Credential, mosqueId: string, paging: Paging) {
    return this.database.withSite(credential, mosqueId, 'finance:read', async (tx) => {
      const after = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .select()
        .from(claim)
        .where(after ? lt(claim.id, after) : undefined)
        .orderBy(desc(claim.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      return { items: await claimViews(tx, rows), nextCursor };
    });
  }

  prepare(credential: Credential, mosqueId: string, key: string) {
    return this.write(credential, mosqueId, async (tx) => {
      await sameMode(tx, this.payments);
      const { body } = await once(tx, { key, route: 'prepareClaim', body: {} }, async () => {
        const [made] = await tx.db
          .insert(claim)
          // The database writes what HMRC calls the charity, and fills the claim.
          .values({ hmrcRef: '', ...preparedNow(tx) })
          .returning({ id: claim.id });
        if (!made) throw new Error('The claim was not stored');
        await tx.audit('claim.prepared', made.id);
        return { status: 201, body: made };
      });
      return oneClaim(tx, body.id);
    });
  }

  /** The names go to HMRC and nowhere else, so opening them is on record. */
  schedule(credential: Credential, mosqueId: string, claimId: string) {
    return eitherOfThem(this.database, credential, mosqueId, async (tx) => {
      const view = await oneClaim(tx, claimId);
      await sameMode(tx, this.payments);
      const rows = await tx.db
        .select({ donor: declaration, paidAt: gift.paidAt, pence: claimItem.pence })
        .from(claimItem)
        .innerJoin(gift, eq(gift.id, claimItem.giftId))
        .innerJoin(declaration, eq(declaration.id, gift.id))
        .where(and(eq(claimItem.claimId, claimId), eq(claimItem.kind, 'gift')))
        .orderBy(asc(gift.paidAt), asc(gift.id));
      await tx.audit('claim.opened', claimId);
      return {
        head: [...SCHEDULE_HEAD],
        rows: rows.flatMap(({ donor, paidAt, pence }) =>
          paidAt ? [scheduleRow(donor, localDateAt(paidAt.getTime()), pence)] : [],
        ),
        totalPence: view.giftPence,
        backPence: view.backPence,
      };
    });
  }

  mark(
    credential: Credential,
    mosqueId: string,
    claimId: string,
    change: { sentOn?: string | undefined; held?: boolean | undefined },
  ) {
    return this.write(credential, mosqueId, async (tx) => {
      const set = {
        ...(change.sentOn === undefined ? {} : { sentOn: change.sentOn }),
        ...(change.held === undefined ? {} : { held: change.held }),
      };
      const { rowCount } = await tx.db
        .update(claim)
        .set(set)
        .where(and(eq(claim.id, claimId), eq(claim.result, 'approved')));
      const view = await oneClaim(tx, claimId);
      if (!rowCount)
        throw new ApiProblem(409, 'not_approved', 'The reviewer has not approved this claim.');
      await tx.audit('claim.marked', claimId, set);
      return view;
    });
  }

  private write<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'finance:prepare', fn).catch(explain);
  }
}

async function oneClaim(tx: SiteTx, claimId: string) {
  const [row] = await tx.db.select().from(claim).where(eq(claim.id, claimId));
  const [view] = await claimViews(tx, row ? [row] : []);
  if (!view) throw notFound('This claim');
  return view;
}

export async function claimViews(tx: SiteTx, rows: ClaimRow[]) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const sum = (kind: 'gift' | 'give_back') =>
    sql`coalesce(sum(${claimItem.pence}) filter (where ${claimItem.kind} = ${kind}), 0)`.mapWith(
      Number,
    );
  // One row for each fund that receives a part of the Gift Aid.
  const parts = await tx.db
    .select({
      claimId: claimItem.claimId,
      fundId: fund.giftAidTo,
      gifts: sql`count(*) filter (where ${claimItem.kind} = 'gift')`.mapWith(Number),
      giftPence: sum('gift'),
      backPence: sum('give_back'),
    })
    .from(claimItem)
    .innerJoin(gift, eq(gift.id, claimItem.giftId))
    .innerJoin(fund, eq(fund.id, gift.fundId))
    .where(inArray(claimItem.claimId, ids))
    .groupBy(claimItem.claimId, fund.giftAidTo)
    .orderBy(asc(fund.giftAidTo));
  const paid = await tx.db.execute<{ claim_id: string; pence: string }>(sql`
    select e.claim_id, sum(e.pence) as pence from finance.entry e
      where e.result = 'approved' and ${inArray(sql`e.claim_id`, ids)}
        and not exists (select from finance.journal m join finance.journal back
          on back.mosque_id = m.mosque_id and back.source = 'correction:' || m.id
          where m.mosque_id = e.mosque_id and m.source = 'entry:' || e.id)
      group by e.claim_id`);
  const funds = await tx.db.select({ id: fund.id, name: fund.name }).from(fund);
  const name = await namesOf(tx, rows.flatMap(peopleOf));
  return rows.map((r) => {
    const own = parts.filter((p) => p.claimId === r.id);
    const total = (key: 'gifts' | 'giftPence' | 'backPence') => own.reduce((n, p) => n + p[key], 0);
    const shares = giftAidShares(
      own.map((p) => ({ fundId: p.fundId ?? '', pence: p.giftPence - p.backPence })),
    );
    return {
      id: r.id,
      hmrcRef: r.hmrcRef,
      gifts: total('gifts'),
      giftPence: total('giftPence'),
      backPence: total('backPence'),
      asksPence: shares.reduce((n, s) => n + s.pence, 0),
      paidPence: Number(paid.rows.find((p) => p.claim_id === r.id)?.pence ?? 0),
      shares: shares.map((s) => ({
        fund: { id: s.fundId, name: funds.find((f) => f.id === s.fundId)?.name ?? '' },
        pence: s.pence,
      })),
      sentOn: r.sentOn,
      held: r.held,
      ...checked(tx, r, name),
    };
  });
}
