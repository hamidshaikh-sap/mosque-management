import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, lt, or } from 'drizzle-orm';
import type { z } from 'zod';
import type { ShiftInput } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { helper, shift, type HelperStatus } from '@mosque/db/schema/participation';
import { person } from '@mosque/db/schema/registry';
import { resolveLocalTime } from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, pageOf, UUID } from '../registry/shared.js';
import { asMember, DATE_CURSOR, datePage, ruleOf, siteNames, type Paging } from './shared.js';

type ShiftRow = typeof shift.$inferSelect;
const ACTIVE: HelperStatus[] = ['asked', 'confirmed'];
/** Everyone who chose to hear about gaps is told, so one gap is not announced again and again. */
const CALL_AGAIN_MS = 6 * 3_600_000;

@Injectable()
export class ShiftsService {
  constructor(private readonly database: Database) {}

  // For yourself

  open(credential: Credential, slug: string, paging: Paging) {
    return asMember(this.database, credential, slug, async (tx) => {
      const { page, nextCursor } = await coming(tx, paging);
      const mine = page.length
        ? await tx.db
            .select()
            .from(helper)
            .where(
              and(
                eq(helper.personId, tx.actor.personId),
                inArray(
                  helper.shiftId,
                  page.map((s) => s.id),
                ),
              ),
            )
            .orderBy(asc(helper.id))
        : [];
      // Someone who stepped back and offered again has two rows. The newest one counts.
      const latest = new Map(mine.map((h) => [h.shiftId, { id: h.id, status: h.status }]));
      return {
        items: page.map((s) => ({ ...fields(s), mine: latest.get(s.id) ?? null })),
        nextCursor,
      };
    });
  }

  async mine(credential: Credential, paging: Paging) {
    const before = decodeCursor(paging.cursor, UUID);
    const found = await this.database.withPerson(credential, ({ db, actor }) =>
      db
        .select({ id: helper.id, status: helper.status, shift })
        .from(helper)
        .innerJoin(shift, eq(shift.id, helper.shiftId))
        .where(and(eq(helper.personId, actor.personId), before ? lt(helper.id, before) : undefined))
        .orderBy(desc(helper.id))
        .limit(paging.limit + 1),
    );
    const { rows, nextCursor } = pageOf(found, paging.limit);
    const names = await siteNames(
      this.database,
      rows.map((r) => r.shift.mosqueId),
    );
    return { items: rows.map((r) => myView(r, names)), nextCursor };
  }

  async ask(credential: Credential, input: { slug: string; shiftId: string }) {
    const row = await asMember(this.database, credential, input.slug, async (tx) => {
      const found = await findShift(tx, input.shiftId);
      const personId = tx.actor.personId;
      const [existing] = await tx.db
        .select({ id: helper.id, status: helper.status })
        .from(helper)
        .where(
          and(
            eq(helper.shiftId, found.id),
            eq(helper.personId, personId),
            inArray(helper.status, ACTIVE),
          ),
        );
      if (existing) return { ...existing, shift: found };
      const [made] = await tx.db
        .insert(helper)
        .values({
          orgId: tx.orgId,
          mosqueId: tx.mosqueId,
          shiftId: found.id,
          personId,
          // The database takes the time from the shift itself.
          during: 'empty',
          status: 'asked',
          askedAt: tx.now,
        })
        .returning({ id: helper.id, status: helper.status });
      if (!made) throw new Error('The offer was not stored');
      return { ...made, shift: found };
    }).catch((error: unknown) => {
      const rule = ruleOf(error);
      if (rule === 'helper_overlap')
        throw new ApiProblem(
          409,
          'shift_overlap',
          'You already have a shift at this time. Step back from that one first.',
        );
      if (rule === 'shift_closed') throw closed();
      throw error;
    });
    return myView(row, await siteNames(this.database, [row.shift.mosqueId]));
  }

  /** Nobody is asked why. The coordinator only learns that there is a gap. */
  async withdraw(credential: Credential, id: string) {
    const [own] = await this.database.withPerson(credential, ({ db, actor }) =>
      db
        .select({ mosqueId: helper.mosqueId })
        .from(helper)
        .where(and(eq(helper.id, id), eq(helper.personId, actor.personId))),
    );
    if (!own) throw notFound('This shift');
    const row = await this.database.withSelf(credential, own.mosqueId, 'community', async (tx) => {
      const [found] = await tx.db.select().from(helper).where(eq(helper.id, id)).for('update');
      if (!found) throw notFound('This shift');
      const about = await findShift(tx, found.shiftId);
      if (!ACTIVE.includes(found.status)) return { ...found, shift: about };
      if (about.startsAt <= tx.now) throw closed();
      await tx.db.update(helper).set({ status: 'withdrawn' }).where(eq(helper.id, id));
      if (found.status === 'confirmed')
        await tx.emit({ topic: 'shift.gap', payload: { shiftId: about.id } });
      return { id, status: 'withdrawn' as const, shift: await findShift(tx, about.id) };
    });
    return myView(row, await siteNames(this.database, [row.shift.mosqueId]));
  }

  // For the coordinator

  list(credential: Credential, mosqueId: string, paging: Paging) {
    return this.staff(credential, mosqueId, async (tx) => {
      const { page, nextCursor } = await coming(tx, paging, true);
      return { items: await staffViews(tx, page), nextCursor };
    });
  }

  create(
    credential: Credential,
    mosqueId: string,
    key: string,
    input: z.output<typeof ShiftInput>,
  ) {
    return this.staff(credential, mosqueId, async (tx) => {
      const result = await once(tx, { key, route: 'createShift', body: input }, async () => {
        const start = resolveLocalTime(input.date, input.time);
        if (!start.ok)
          throw new ApiProblem(422, 'invalid_time', 'This time cannot be used on that day.', [
            {
              path: start.problem.code === 'offset_required' ? 'time.offset' : 'time',
              code: start.problem.code,
              message:
                start.problem.code === 'offset_required'
                  ? 'The clocks go back that night and this time happens twice. Say which one.'
                  : 'This time does not exist on that day.',
            },
          ]);
        const startsAt = new Date(start.value.instant);
        if (startsAt <= tx.now)
          throw new ApiProblem(422, 'invalid_time', 'This time has passed.', [
            { path: 'date', message: 'Choose a time that is still to come.' },
          ]);
        const [row] = await tx.db
          .insert(shift)
          .values({
            orgId: tx.orgId,
            mosqueId,
            role: input.role,
            needs: input.needs,
            meet: input.meet,
            startsAt,
            endsAt: new Date(startsAt.getTime() + input.minutes * 60_000),
            people: input.people,
            createdBy: tx.actor.personId,
            createdAt: tx.now,
          })
          .returning({ id: shift.id });
        if (!row) throw new Error('The shift was not stored');
        await tx.audit('shift.created', row.id);
        return { status: 201, body: row };
      });
      return staffView(tx, result.body.id);
    });
  }

  cancel(credential: Credential, mosqueId: string, shiftId: string) {
    return this.staff(credential, mosqueId, async (tx) => {
      const row = await findShift(tx, shiftId);
      if (row.cancelledAt) return staffView(tx, shiftId);
      if (row.endsAt <= tx.now) throw closed();
      const release = () =>
        tx.db
          .update(helper)
          .set({ status: 'released', decidedAt: tx.now, decidedBy: tx.actor.personId })
          .where(and(eq(helper.shiftId, shiftId), inArray(helper.status, ACTIVE)));
      // People first, as when someone steps back, so the two never wait for each other. Then once
      // more for anyone who offered in between: nobody can after the cancellation.
      await release();
      const { rowCount } = await tx.db
        .update(shift)
        .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
        .where(and(eq(shift.id, shiftId), isNull(shift.cancelledAt)));
      await release();
      if (rowCount) await tx.audit('shift.cancelled', shiftId);
      return staffView(tx, shiftId);
    });
  }

  call(credential: Credential, mosqueId: string, shiftId: string) {
    return this.staff(credential, mosqueId, async (tx) => {
      const row = await findShift(tx, shiftId, true);
      if (row.cancelledAt || row.startsAt <= tx.now) throw closed();
      if (row.confirmed >= row.people)
        throw new ApiProblem(409, 'shift_full', 'This shift has everyone it needs.');
      if (row.calledAt && tx.now.getTime() - row.calledAt.getTime() < CALL_AGAIN_MS)
        throw new ApiProblem(
          409,
          'called_recently',
          'People were told about this gap in the last six hours. Wait before you ask again.',
        );
      await tx.db
        .update(shift)
        .set({ calls: row.calls + 1, calledAt: tx.now })
        .where(eq(shift.id, shiftId));
      await tx.audit('shift.called', shiftId);
      return staffView(tx, shiftId);
    });
  }

  decide(
    credential: Credential,
    mosqueId: string,
    shiftId: string,
    helperId: string,
    decision: 'confirm' | 'decline' | 'release',
  ) {
    const status = ({ confirm: 'confirmed', decline: 'declined', release: 'released' } as const)[
      decision
    ];
    return this.staff(credential, mosqueId, async (tx) => {
      const [found] = await tx.db
        .select()
        .from(helper)
        .where(
          and(eq(helper.id, helperId), eq(helper.shiftId, shiftId), eq(helper.mosqueId, mosqueId)),
        )
        .for('update');
      if (!found) throw notFound('This offer');
      if (found.status === status) return staffView(tx, shiftId);
      const allowed: HelperStatus[] = decision === 'release' ? ACTIVE : ['asked'];
      if (!allowed.includes(found.status))
        throw new ApiProblem(
          409,
          'already_decided',
          'This offer has changed. Look at the list again.',
        );
      const row = await findShift(tx, shiftId);
      if (row.startsAt <= tx.now) throw closed();
      await tx.db
        .update(helper)
        .set({ status, decidedAt: tx.now, decidedBy: tx.actor.personId })
        .where(eq(helper.id, helperId))
        .catch((error: unknown) => {
          if (ruleOf(error) === 'shift_people')
            throw new ApiProblem(409, 'shift_full', 'This shift has everyone it needs.');
          throw error;
        });
      await tx.audit('shift.helper_decided', shiftId, { helperId, decision });
      return staffView(tx, shiftId);
    });
  }

  private staff<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'shifts:manage', fn, 'community');
  }
}

const closed = () =>
  new ApiProblem(409, 'shift_closed', 'This shift was cancelled or has already started.');

async function findShift(tx: SiteTx, id: string, hold = false): Promise<ShiftRow> {
  const query = tx.db
    .select()
    .from(shift)
    .where(and(eq(shift.id, id), eq(shift.mosqueId, tx.mosqueId)));
  const [row] = hold ? await query.for('update') : await query;
  if (!row) throw notFound('This shift');
  return row;
}

async function coming(tx: SiteTx, paging: Paging, withCancelled = false) {
  const after = decodeCursor(paging.cursor, DATE_CURSOR)?.split(' ');
  const from = after?.[0] ? new Date(after[0]) : null;
  const rows = await tx.db
    .select()
    .from(shift)
    .where(
      and(
        eq(shift.mosqueId, tx.mosqueId),
        gt(shift.endsAt, tx.now),
        withCancelled ? undefined : isNull(shift.cancelledAt),
        from && after?.[1]
          ? or(gt(shift.startsAt, from), and(eq(shift.startsAt, from), gt(shift.id, after[1])))
          : undefined,
      ),
    )
    .orderBy(asc(shift.startsAt), asc(shift.id))
    .limit(paging.limit + 1);
  return datePage(rows, paging.limit, (r) => r.id);
}

const fields = (row: ShiftRow) => ({
  id: row.id,
  role: row.role,
  needs: row.needs,
  meet: row.meet,
  startsAt: row.startsAt.toISOString(),
  endsAt: row.endsAt.toISOString(),
  people: row.people,
  confirmed: row.confirmed,
  cancelled: row.cancelledAt !== null,
});
const myView = (
  row: { id: string; status: HelperStatus; shift: ShiftRow },
  names: Awaited<ReturnType<typeof siteNames>>,
) => ({
  id: row.id,
  status: row.status,
  site: names.get(row.shift.mosqueId) ?? null,
  shift: fields(row.shift),
});

async function staffView(tx: SiteTx, id: string) {
  const [found] = await staffViews(tx, [await findShift(tx, id)]);
  if (!found) throw notFound('This shift');
  return found;
}
/** Names only. A coordinator reaches people through a message, never through a list of numbers. */
async function staffViews(tx: SiteTx, rows: ShiftRow[]) {
  if (rows.length === 0) return [];
  const people = await tx.db
    .select({
      id: helper.id,
      shiftId: helper.shiftId,
      status: helper.status,
      name: person.displayName,
    })
    .from(helper)
    .innerJoin(person, eq(person.id, helper.personId))
    .where(
      inArray(
        helper.shiftId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(helper.id));
  return rows.map((row) => ({
    ...fields(row),
    calledAt: row.calledAt?.toISOString() ?? null,
    helpers: people
      .filter((h) => h.shiftId === row.id && h.status !== 'withdrawn')
      .map(({ id, name, status }) => ({ id, name, status })),
  }));
}
