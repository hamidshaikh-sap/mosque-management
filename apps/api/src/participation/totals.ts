import type { SiteTx } from '@mosque/db';
import { shift } from '@mosque/db/schema/participation';
import { and, eq, gte, lt, sql } from 'drizzle-orm';

/** Shifts that began in this span, for the monthly review. It never reads who helped. */
export async function shiftTotals(tx: SiteTx, from: Date, until: Date) {
  const n = (where: ReturnType<typeof sql>) => sql<number>`(count(*) filter (where ${where}))::int`;
  const [row] = await tx.db
    .select({
      held: n(sql`${shift.cancelledAt} is null`),
      cancelled: n(sql`${shift.cancelledAt} is not null`),
      short: n(sql`${shift.cancelledAt} is null and ${shift.confirmed} < ${shift.people}`),
    })
    .from(shift)
    .where(
      and(eq(shift.mosqueId, tx.mosqueId), gte(shift.startsAt, from), lt(shift.startsAt, until)),
    );
  return row ?? { held: 0, cancelled: 0, short: 0 };
}
