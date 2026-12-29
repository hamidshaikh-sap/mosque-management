import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, exists, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { AppointmentTimesInput } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { appointment, slot } from '@mosque/db/schema/facilities';
import { person } from '@mosque/db/schema/registry';
import type { AppointmentKind } from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import {
  asMember,
  chosenTime,
  DATE_CURSOR,
  datePage,
  decodeCursor,
  pageOf,
  ruleOf,
  siteNames,
  UUID,
  type Paging,
} from '../registry/shared.js';

type TimeRow = typeof slot.$inferSelect;

@Injectable()
export class AppointmentsService {
  constructor(private readonly database: Database) {}

  // For yourself

  free(
    credential: Credential,
    slug: string,
    { kind, ...paging }: Paging & { kind?: AppointmentKind | undefined },
  ) {
    return asMember(this.database, credential, slug, 'operations', async (tx) => {
      const { page, nextCursor } = await coming(
        tx,
        paging,
        and(
          eq(slot.taken, false),
          isNull(slot.cancelledAt),
          gt(slot.startsAt, tx.now),
          kind ? eq(slot.kind, kind) : undefined,
        ),
      );
      return { items: page.map(fields), nextCursor };
    });
  }

  async mine(credential: Credential, paging: Paging) {
    const before = decodeCursor(paging.cursor, UUID);
    const found = await this.database.withPerson(credential, ({ db, actor }) =>
      db
        .select({ id: appointment.id, own: appointment, time: slot })
        .from(appointment)
        .innerJoin(slot, eq(slot.id, appointment.slotId))
        .where(
          and(
            eq(appointment.personId, actor.personId),
            before ? lt(appointment.id, before) : undefined,
          ),
        )
        .orderBy(desc(appointment.id))
        .limit(paging.limit + 1),
    );
    const { rows, nextCursor } = pageOf(found, paging.limit);
    const names = await siteNames(
      this.database,
      rows.map((r) => r.own.mosqueId),
    );
    return { items: rows.map((r) => myView(r, names)), nextCursor };
  }

  async make(
    credential: Credential,
    key: string,
    input: { slug: string; timeId: string; people: number; phone: string | null },
  ) {
    const row = await asMember(this.database, credential, input.slug, 'operations', async (tx) => {
      const { body } = await once(tx, { key, route: 'makeAppointment', body: input }, async () => ({
        status: 201,
        body: { id: await take(tx, input.timeId, { personId: tx.actor.personId, ...input }) },
      }));
      return read(tx, body.id);
    }).catch(explain);
    return myView(row, await siteNames(this.database, [row.own.mosqueId]));
  }

  async cancel(credential: Credential, id: string) {
    const [found] = await this.database.withPerson(credential, ({ db, actor }) =>
      db
        .select({ mosqueId: appointment.mosqueId })
        .from(appointment)
        .where(and(eq(appointment.id, id), eq(appointment.personId, actor.personId))),
    );
    if (!found) throw notFound('This appointment');
    const row = await this.database.withSelf(
      credential,
      found.mosqueId,
      'operations',
      async (tx) => {
        await giveBack(tx, id);
        return read(tx, id);
      },
    );
    return myView(row, await siteNames(this.database, [row.own.mosqueId]));
  }

  // For the office

  list(credential: Credential, mosqueId: string, paging: Paging) {
    return this.staff(credential, mosqueId, async (tx) => {
      const released = tx.db
        .select({ id: appointment.id })
        .from(appointment)
        .where(and(eq(appointment.slotId, slot.id), eq(appointment.status, 'released')));
      const { page, nextCursor } = await coming(
        tx,
        paging,
        // A withdrawn time matters only while someone may still need a call about it.
        and(gt(slot.endsAt, tx.now), or(isNull(slot.cancelledAt), exists(released))),
      );
      return { items: await staffViews(tx, page), nextCursor };
    });
  }

  offer(
    credential: Credential,
    mosqueId: string,
    key: string,
    input: z.output<typeof AppointmentTimesInput>,
  ) {
    return this.staff(credential, mosqueId, async (tx) => {
      const { body } = await once(tx, { key, route: 'offerTimes', body: input }, async () => {
        const first = chosenTime(tx, input.date, input.time).getTime();
        const length = input.minutes * 60_000;
        const made = await tx.db
          .insert(slot)
          .values(
            Array.from({ length: input.count }, (_, n) => ({
              orgId: tx.orgId,
              mosqueId,
              kind: input.kind,
              place: input.place,
              startsAt: new Date(first + n * length),
              endsAt: new Date(first + (n + 1) * length),
              createdBy: tx.actor.personId,
              createdAt: tx.now,
            })),
          )
          .returning({ id: slot.id });
        const ids = made.map((m) => m.id);
        await tx.audit('appointment.times_offered', ids[0] ?? mosqueId, { times: ids.length });
        return { status: 201, body: { ids } };
      });
      const rows = await tx.db
        .select()
        .from(slot)
        .where(inArray(slot.id, body.ids))
        .orderBy(asc(slot.startsAt));
      return { items: await staffViews(tx, rows) };
    });
  }

  withdraw(credential: Credential, mosqueId: string, timeId: string) {
    return this.staff(credential, mosqueId, async (tx) => {
      const row = await findTime(tx, timeId);
      if (row.cancelledAt) return staffView(tx, timeId);
      if (row.startsAt <= tx.now) throw gone();
      const release = () =>
        tx.db
          .update(appointment)
          .set({ status: 'released', closedAt: tx.now })
          .where(and(eq(appointment.slotId, timeId), eq(appointment.status, 'booked')));
      // The person first, as when they cancel, so the two never wait for each other. Then once
      // more for anyone who took it in between: nobody can after the withdrawal.
      await release();
      const { rowCount } = await tx.db
        .update(slot)
        .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
        .where(and(eq(slot.id, timeId), isNull(slot.cancelledAt)));
      await release();
      if (rowCount) await tx.audit('appointment.time_withdrawn', timeId);
      return staffView(tx, timeId);
    });
  }

  makeFor(
    credential: Credential,
    mosqueId: string,
    timeId: string,
    key: string,
    input: { name: string; phone: string | null; people: number },
  ) {
    return this.staff(credential, mosqueId, async (tx) => {
      const body = { timeId, ...input };
      await once(tx, { key, route: 'makeAppointmentFor', body }, async () => {
        const id = await take(tx, timeId, {
          guestName: input.name,
          phone: input.phone,
          people: input.people,
          helpedBy: tx.actor.personId,
        });
        await tx.audit('appointment.made', id);
        return { status: 201, body: { id } };
      });
      return staffView(tx, timeId);
    }).catch(explain);
  }

  cancelFor(credential: Credential, mosqueId: string, id: string) {
    return this.staff(credential, mosqueId, async (tx) => {
      const { slotId, changed } = await giveBack(tx, id);
      if (changed) await tx.audit('appointment.cancelled', id);
      return staffView(tx, slotId);
    });
  }

  private staff<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'appointments:manage', fn, 'operations');
  }
}

const gone = () =>
  new ApiProblem(
    409,
    'time_gone',
    'This time has started or is no longer offered. Choose another.',
  );

/** The database decides who gets a time. These are its answers in words. */
function explain(error: unknown): never {
  switch (ruleOf(error)) {
    case 'slot_closed':
      throw gone();
    case 'slot_taken':
    case 'appointment_once':
      throw new ApiProblem(409, 'time_taken', 'Someone just took this time. Choose another.');
    case 'appointment_one_each':
      throw new ApiProblem(
        409,
        'one_each',
        'You already have an appointment of this kind. Cancel that one first to choose another time.',
      );
    default:
      throw error;
  }
}

async function take(
  tx: SiteTx,
  slotId: string,
  who: { people: number; phone: string | null } & (
    { personId: string } | { guestName: string; helpedBy: string }
  ),
): Promise<string> {
  await findTime(tx, slotId);
  const [made] = await tx.db
    .insert(appointment)
    .values({
      orgId: tx.orgId,
      mosqueId: tx.mosqueId,
      slotId,
      people: who.people,
      phone: who.phone,
      ...('personId' in who
        ? { personId: who.personId }
        : { guestName: who.guestName, helpedBy: who.helpedBy }),
      status: 'booked',
      bookedAt: tx.now,
      // The database takes the end from the time itself.
      until: tx.now,
    })
    .returning({ id: appointment.id });
  if (!made) throw new Error('The appointment was not stored');
  return made.id;
}

async function giveBack(tx: SiteTx, id: string) {
  const [row] = await tx.db
    .select()
    .from(appointment)
    .where(and(eq(appointment.id, id), eq(appointment.mosqueId, tx.mosqueId)))
    .for('update');
  if (!row) throw notFound('This appointment');
  if (row.status !== 'booked') return { slotId: row.slotId, changed: false };
  const time = await findTime(tx, row.slotId);
  if (time.startsAt <= tx.now) throw gone();
  await tx.db
    .update(appointment)
    .set({ status: 'cancelled', closedAt: tx.now })
    .where(eq(appointment.id, id));
  return { slotId: row.slotId, changed: true };
}

async function findTime(tx: SiteTx, id: string): Promise<TimeRow> {
  const [row] = await tx.db
    .select()
    .from(slot)
    .where(and(eq(slot.id, id), eq(slot.mosqueId, tx.mosqueId)));
  if (!row) throw notFound('This time');
  return row;
}

async function coming(tx: SiteTx, paging: Paging, where: ReturnType<typeof and>) {
  const after = decodeCursor(paging.cursor, DATE_CURSOR)?.split(' ');
  const rows = await tx.db
    .select()
    .from(slot)
    .where(
      and(
        eq(slot.mosqueId, tx.mosqueId),
        where,
        after
          ? sql`(${slot.startsAt}, ${slot.id}) > (${after[0]}::timestamptz, ${after[1]}::uuid)`
          : undefined,
      ),
    )
    .orderBy(asc(slot.startsAt), asc(slot.id))
    .limit(paging.limit + 1);
  return datePage(rows, paging.limit, (r) => r.id);
}

async function read(tx: SiteTx, id: string) {
  const [row] = await tx.db
    .select({ own: appointment, time: slot })
    .from(appointment)
    .innerJoin(slot, eq(slot.id, appointment.slotId))
    .where(and(eq(appointment.id, id), eq(appointment.mosqueId, tx.mosqueId)));
  if (!row) throw notFound('This appointment');
  return row;
}

const fields = (row: TimeRow) => ({
  id: row.id,
  kind: row.kind,
  place: row.place,
  startsAt: row.startsAt.toISOString(),
  endsAt: row.endsAt.toISOString(),
});
const myView = (
  { own, time }: { own: typeof appointment.$inferSelect; time: TimeRow },
  names: Awaited<ReturnType<typeof siteNames>>,
) => ({
  id: own.id,
  status: own.status,
  people: own.people,
  phone: own.phone,
  site: names.get(own.mosqueId) ?? null,
  time: fields(time),
});

async function staffView(tx: SiteTx, id: string) {
  const [found] = await staffViews(tx, [await findTime(tx, id)]);
  if (!found) throw notFound('This time');
  return found;
}
async function staffViews(tx: SiteTx, rows: TimeRow[]) {
  if (rows.length === 0) return [];
  const people = await tx.db
    .select({ row: appointment, name: person.displayName })
    .from(appointment)
    .leftJoin(person, eq(person.id, appointment.personId))
    .where(
      inArray(
        appointment.slotId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(appointment.id));
  return rows.map((time) => ({
    ...fields(time),
    withdrawn: time.cancelledAt !== null,
    visitors: people.flatMap(({ row, name }) =>
      row.slotId === time.id && row.status !== 'cancelled'
        ? [
            {
              id: row.id,
              name: row.guestName ?? name ?? 'Unknown',
              phone: row.phone,
              people: row.people,
              status: row.status,
            },
          ]
        : [],
    ),
  }));
}
