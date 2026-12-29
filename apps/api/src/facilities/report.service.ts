import { Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { Database, type Credential, type SiteTx } from '@mosque/db';
import { issue, item, reservation, room, slot } from '@mosque/db/schema/facilities';
import { audit } from '@mosque/db/schema/ops';
import { occurrence } from '@mosque/db/schema/pub';
import {
  addDays,
  APPOINTMENT_KINDS,
  AUDIENCES,
  endOfLocalDay,
  shareable,
  startOfLocalDay,
} from '@mosque/domain';
import { ApiProblem } from '../http/problem.js';
import { shiftTotals } from '../participation/totals.js';

/**
 * Totals for the committee's monthly review. It reads no names, and a small group leaves only as
 * "fewer than 10". It counts what the mosque did, never what a person did.
 */
@Injectable()
export class ReportService {
  constructor(private readonly database: Database) {}

  month(credential: Credential, mosqueId: string, month: string) {
    return this.database.withSite(
      credential,
      mosqueId,
      'reports:read',
      async (tx) => {
        const first = `${month}-01`;
        const last = lastDay(month);
        const from = new Date(startOfLocalDay(first));
        const until = new Date(endOfLocalDay(last));
        // While a month runs, two reports a day apart would show what one person did.
        if (until > tx.now)
          throw new ApiProblem(
            409,
            'month_not_ended',
            'This month has not ended. Its report is ready on the first day of the next month.',
          );
        return {
          month,
          events: await events(tx, first, last),
          shifts: await shiftTotals(tx, from, until),
          rooms: await rooms(tx, from, until),
          appointments: await appointments(tx, from, until),
          repairs: await repairs(tx, from, until, first),
          access: await access(tx, from, until),
        };
      },
      'operations',
    );
  }
}

const lastDay = (month: string) => {
  const [year = 0, number = 0] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
};
const count = (where: ReturnType<typeof sql>) =>
  sql<number>`(count(*) filter (where ${where}))::int`;
/** Every group by name, also those with nobody. */
const filled = <K extends string>(names: readonly K[], rows: { group: K; n: number }[]) =>
  Object.fromEntries(
    names.map((name) => [name, rows.find((r) => r.group === name)?.n ?? 0]),
  ) as Record<K, number>;

async function events(tx: SiteTx, first: string, last: string) {
  const rows = await tx.db
    .select({
      group: occurrence.audience,
      held: count(sql`not ${occurrence.cancelled}`),
      cancelled: count(sql`${occurrence.cancelled}`),
      n: sql<number>`coalesce(sum(${occurrence.taken}) filter (where not ${occurrence.cancelled}), 0)::int`,
    })
    .from(occurrence)
    .where(
      and(
        eq(occurrence.mosqueId, tx.mosqueId),
        gte(occurrence.localDate, first),
        lt(occurrence.localDate, addDays(last, 1)),
      ),
    )
    .groupBy(occurrence.audience);
  return {
    held: rows.reduce((sum, r) => sum + r.held, 0),
    cancelled: rows.reduce((sum, r) => sum + r.cancelled, 0),
    places: shareable(filled(AUDIENCES, rows)),
  };
}

async function rooms(tx: SiteTx, from: Date, until: Date) {
  const [row] = await tx.db
    .select({
      used: count(sql`${reservation.status} = 'approved'`),
      unanswered: count(sql`${reservation.status} = 'asked'`),
    })
    .from(reservation)
    .where(
      and(
        eq(reservation.mosqueId, tx.mosqueId),
        gte(reservation.startsAt, from),
        lt(reservation.startsAt, until),
      ),
    );
  return row ?? { used: 0, unanswered: 0 };
}

async function appointments(tx: SiteTx, from: Date, until: Date) {
  const rows = await tx.db
    .select({ group: slot.kind, offered: count(sql`true`), n: count(sql`${slot.taken}`) })
    .from(slot)
    .where(
      and(
        eq(slot.mosqueId, tx.mosqueId),
        gte(slot.startsAt, from),
        lt(slot.startsAt, until),
        sql`${slot.cancelledAt} is null`,
      ),
    )
    .groupBy(slot.kind);
  return {
    offered: rows.reduce((sum, r) => sum + r.offered, 0),
    taken: shareable(filled(APPOINTMENT_KINDS, rows)),
  };
}

async function repairs(tx: SiteTx, from: Date, until: Date, first: string) {
  const stillOpen = sql`${issue.reportedAt} < ${until} and (${issue.closedAt} is null or ${issue.closedAt} >= ${until})`;
  const [row] = await tx.db
    .select({
      reported: count(sql`${issue.reportedAt} >= ${from} and ${issue.reportedAt} < ${until}`),
      closed: count(sql`${issue.closedAt} >= ${from} and ${issue.closedAt} < ${until}`),
      open: count(stillOpen),
      dangers: count(sql`${stillOpen} and ${issue.danger}`),
      barriers: count(sql`${stillOpen} and ${issue.barrier}`),
    })
    .from(issue)
    .where(eq(issue.mosqueId, tx.mosqueId));
  // The first day of the month before last, so that a fault every few weeks is seen.
  const since = new Date(
    startOfLocalDay(`${addDays(`${addDays(first, -1).slice(0, 7)}-01`, -1).slice(0, 7)}-01`),
  );
  const recurring = await tx.db
    .select({
      name: sql<string>`coalesce(${room.name}, ${item.name})`,
      times: sql<number>`count(*)::int`,
    })
    .from(issue)
    .leftJoin(room, eq(room.id, issue.roomId))
    .leftJoin(item, eq(item.id, issue.itemId))
    .where(
      and(
        eq(issue.mosqueId, tx.mosqueId),
        gte(issue.reportedAt, since),
        lt(issue.reportedAt, until),
        sql`coalesce(${issue.roomId}, ${issue.itemId}) is not null`,
      ),
    )
    .groupBy(issue.roomId, issue.itemId, room.name, item.name)
    .having(sql`count(*) > 1`)
    .orderBy(sql`count(*) desc`, sql`1`)
    .limit(20);
  return {
    ...(row ?? { reported: 0, closed: 0, open: 0, dangers: 0, barriers: 0 }),
    recurring,
  };
}

async function access(tx: SiteTx, from: Date, until: Date) {
  const [row] = await tx.db
    .select({
      given: count(sql`${audit.action} = 'invitation.accepted'`),
      ended: count(sql`${audit.action} = 'grant.revoked'`),
    })
    .from(audit)
    .where(
      and(
        eq(audit.mosqueId, tx.mosqueId),
        inArray(audit.action, ['invitation.accepted', 'grant.revoked']),
        gte(audit.at, from),
        lt(audit.at, until),
      ),
    );
  return row ?? { given: 0, ended: 0 };
}
