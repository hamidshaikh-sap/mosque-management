import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { ClosureInput, RoomBookingInput, RoomInput } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { closure, reservation, room, type ReservationStatus } from '@mosque/db/schema/facilities';
import { person } from '@mosque/db/schema/registry';
import { ApiProblem, notFound } from '../http/problem.js';
import {
  chosenTime,
  DATE_CURSOR,
  datePage,
  decodeCursor,
  encodeCursor,
  ruleOf,
  uniqueAs,
  type Paging,
} from '../registry/shared.js';

const ACTIVE: ReservationStatus[] = ['asked', 'approved'];
const NAME = /^.{1,80}$/su;
/** Bookings of a room that is closed at that time. */
const inClosure = sql`exists (select from ${closure} c where c.room_id = ${reservation.roomId}
  and c.during && tstzrange(${reservation.startsAt}, ${reservation.endsAt}))`;

@Injectable()
export class RoomsService {
  constructor(private readonly database: Database) {}

  list(credential: Credential, mosqueId: string, paging: Paging) {
    return this.use(credential, mosqueId, async (tx) => {
      const after = decodeCursor(paging.cursor, NAME);
      const rows = await tx.db
        .select()
        .from(room)
        .where(
          and(
            eq(room.mosqueId, mosqueId),
            after ? sql`lower(${room.name}) > lower(${after})` : undefined,
          ),
        )
        .orderBy(asc(sql`lower(${room.name})`))
        .limit(paging.limit + 1);
      const page = rows.slice(0, paging.limit);
      const last = page.at(-1);
      return {
        items: await roomViews(tx, page),
        nextCursor: rows.length > page.length && last ? encodeCursor(last.name) : null,
      };
    });
  }

  add(credential: Credential, mosqueId: string, input: z.output<typeof RoomInput>) {
    return this.manage(credential, mosqueId, async (tx) => {
      const [row] = await sameName(() =>
        tx.db
          .insert(room)
          .values({ orgId: tx.orgId, mosqueId, ...input })
          .returning({ id: room.id }),
      );
      if (!row) throw new Error('The room was not stored');
      await tx.audit('room.added', row.id);
      return roomView(tx, row.id);
    });
  }

  change(
    credential: Credential,
    mosqueId: string,
    roomId: string,
    input: z.output<typeof RoomInput> & { inUse: boolean },
  ) {
    return this.manage(credential, mosqueId, async (tx) => {
      await sameName(() => tx.db.update(room).set(input).where(here(tx, roomId)));
      const after = await roomView(tx, roomId);
      await tx.audit('room.changed', roomId, { inUse: input.inUse });
      return after;
    });
  }

  close(
    credential: Credential,
    mosqueId: string,
    roomId: string,
    key: string,
    input: z.output<typeof ClosureInput>,
  ) {
    return this.manage(credential, mosqueId, async (tx) => {
      await once(tx, { key, route: 'closeRoom', body: { roomId, ...input } }, async () => {
        const until =
          input.until && chosenTime(tx, input.until.date, input.until.time, { at: 'until.' });
        // "Since this morning" means from now: what already happened cannot be blocked.
        const from = chosenTime(tx, input.from.date, input.from.time, { orNow: true, at: 'from.' });
        if (until && until <= from)
          throw new ApiProblem(422, 'invalid_time', 'The end is not after the start.', [
            { path: 'until.date', message: 'Choose an end that is later than the start.' },
          ]);
        // Wait for a request for this room that is on its way, so that it is counted below.
        const [found] = await tx.db.select().from(room).where(here(tx, roomId)).for('update');
        if (!found) throw notFound('This room');
        const [made] = await tx.db
          .insert(closure)
          .values({
            orgId: tx.orgId,
            mosqueId,
            roomId,
            during: `[${from.toISOString()},${until?.toISOString() ?? ''})`,
            reason: input.reason,
            createdBy: tx.actor.personId,
            createdAt: tx.now,
          })
          .returning({ id: closure.id });
        if (!made) throw new Error('The closure was not stored');
        await tx.audit('room.closed', roomId, { closureId: made.id });
        return { status: 201, body: made };
      });
      return roomView(tx, roomId);
    });
  }

  open(credential: Credential, mosqueId: string, roomId: string, closureId: string) {
    return this.manage(credential, mosqueId, async (tx) => {
      const [row] = await tx.db
        .select()
        .from(closure)
        .where(
          and(
            eq(closure.id, closureId),
            eq(closure.roomId, roomId),
            eq(closure.mosqueId, mosqueId),
          ),
        )
        .for('update');
      if (!row) throw notFound('This closure');
      if (!row.endedAt) {
        const now = sql`${tx.now.toISOString()}::timestamptz`;
        await tx.db
          .update(closure)
          .set({
            // What is left is the part before now. For one that has not started, that is nothing.
            during: sql`${closure.during} * tstzrange(null, ${now})`,
            endedBy: tx.actor.personId,
            endedAt: tx.now,
          })
          .where(eq(closure.id, closureId));
        await tx.audit('room.opened', roomId, { closureId });
      }
      return roomView(tx, roomId);
    });
  }

  // Bookings

  bookings(credential: Credential, mosqueId: string, paging: Paging & { clashes: boolean }) {
    return this.use(credential, mosqueId, async (tx) => {
      const after = decodeCursor(paging.cursor, DATE_CURSOR)?.split(' ');
      const rows = await bookingRows(
        tx,
        and(
          gt(reservation.endsAt, tx.now),
          paging.clashes
            ? and(inArray(reservation.status, ACTIVE), inClosure)
            : ne(reservation.status, 'cancelled'),
          after
            ? sql`(${reservation.startsAt}, ${reservation.id}) > (${after[0]}::timestamptz, ${after[1]}::uuid)`
            : undefined,
        ),
        paging.limit + 1,
      );
      const { page, nextCursor } = datePage(
        rows.map((r) => ({ ...r, startsAt: r.row.startsAt })),
        paging.limit,
        (r) => r.row.id,
      );
      return { items: page.map((r) => bookingView(tx, r)), nextCursor };
    });
  }

  ask(
    credential: Credential,
    mosqueId: string,
    key: string,
    input: z.output<typeof RoomBookingInput>,
  ) {
    return this.use(credential, mosqueId, async (tx) => {
      const { body } = await once(tx, { key, route: 'askForRoom', body: input }, async () => {
        const [found] = await tx.db.select().from(room).where(here(tx, input.roomId));
        if (!found) throw notFound('This room');
        const startsAt = chosenTime(tx, input.date, input.time);
        const [made] = await tx.db
          .insert(reservation)
          .values({
            orgId: tx.orgId,
            mosqueId,
            roomId: input.roomId,
            purpose: input.purpose,
            startsAt,
            endsAt: new Date(startsAt.getTime() + input.minutes * 60_000),
            status: 'asked',
            askedBy: tx.actor.personId,
            askedAt: tx.now,
          })
          .returning({ id: reservation.id });
        if (!made) throw new Error('The booking was not stored');
        await tx.audit('room.asked', made.id, { roomId: input.roomId });
        return { status: 201, body: made };
      });
      return readBooking(tx, body.id);
    }).catch(explain);
  }

  decide(
    credential: Credential,
    mosqueId: string,
    bookingId: string,
    decision: 'approve' | 'decline' | 'cancel',
  ) {
    const status = ({ approve: 'approved', decline: 'declined', cancel: 'cancelled' } as const)[
      decision
    ];
    return this.manage(credential, mosqueId, async (tx) => {
      const row = await hold(tx, bookingId);
      if (row.status === status) return readBooking(tx, bookingId);
      const from: ReservationStatus[] = decision === 'cancel' ? ACTIVE : ['asked'];
      if (!from.includes(row.status))
        throw new ApiProblem(
          409,
          'already_decided',
          'Someone answered this request. Look at the list again.',
        );
      if (row.endsAt <= tx.now) throw passed();
      await settle(tx, bookingId, status);
      await tx.audit('room.decided', bookingId, { decision });
      return readBooking(tx, bookingId);
    }).catch(explain);
  }

  giveUp(credential: Credential, mosqueId: string, bookingId: string) {
    return this.use(credential, mosqueId, async (tx) => {
      const before = await readBooking(tx, bookingId);
      if (!before.mine)
        throw new ApiProblem(
          403,
          'not_yours',
          'A colleague asked for this room. They or the caretaker can cancel it.',
        );
      const row = await hold(tx, bookingId);
      if (!ACTIVE.includes(row.status)) return before;
      if (row.endsAt <= tx.now) throw passed();
      await settle(tx, bookingId, 'cancelled');
      await tx.audit('room.given_up', bookingId);
      return readBooking(tx, bookingId);
    });
  }

  private use<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'facilities:use', fn, 'operations');
  }
  private manage<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'facilities:manage', fn, 'operations');
  }
}

const here = (tx: SiteTx, id: string) => and(eq(room.id, id), eq(room.mosqueId, tx.mosqueId));
const sameName = <T>(run: () => Promise<T>) =>
  uniqueAs('name_taken', 'A room with this name exists. Choose another name.', run);
const passed = () => new ApiProblem(409, 'booking_passed', 'This time has passed.');

/** The database refuses what cannot be. These are its answers in words. */
function explain(error: unknown): never {
  switch (ruleOf(error)) {
    case 'room_taken':
      throw new ApiProblem(
        409,
        'room_taken',
        'Someone else has this room for part of that time. Choose another time or room.',
      );
    case 'room_closed':
      throw new ApiProblem(
        409,
        'room_closed',
        'This room is closed for part of that time. Choose another time or room.',
      );
    case 'room_not_in_use':
      throw new ApiProblem(409, 'room_not_in_use', 'This room is not in use any more.');
    default:
      throw error;
  }
}

async function hold(tx: SiteTx, id: string) {
  const [row] = await tx.db
    .select()
    .from(reservation)
    .where(and(eq(reservation.id, id), eq(reservation.mosqueId, tx.mosqueId)))
    .for('update');
  if (!row) throw notFound('This booking');
  return row;
}
const settle = (tx: SiteTx, id: string, status: ReservationStatus) =>
  tx.db
    .update(reservation)
    .set({ status, decidedBy: tx.actor.personId, decidedAt: tx.now })
    .where(eq(reservation.id, id));

const bookingRows = (tx: SiteTx, where: ReturnType<typeof and>, limit: number) =>
  tx.db
    .select({
      row: reservation,
      room: room.name,
      askedBy: person.displayName,
      closed: sql<string | null>`(select c.reason from ${closure} c
        where c.room_id = ${reservation.roomId}
          and c.during && tstzrange(${reservation.startsAt}, ${reservation.endsAt})
        order by c.during limit 1)`,
    })
    .from(reservation)
    .innerJoin(room, eq(room.id, reservation.roomId))
    .leftJoin(person, eq(person.id, reservation.askedBy))
    .where(and(eq(reservation.mosqueId, tx.mosqueId), where))
    .orderBy(asc(reservation.startsAt), asc(reservation.id))
    .limit(limit);
const bookingView = (
  tx: SiteTx,
  { row, room: name, askedBy, closed }: Awaited<ReturnType<typeof bookingRows>>[number],
) => ({
  id: row.id,
  room: { id: row.roomId, name },
  purpose: row.purpose,
  startsAt: row.startsAt.toISOString(),
  endsAt: row.endsAt.toISOString(),
  status: row.status,
  askedBy: askedBy ?? 'Unknown',
  mine: row.askedBy === tx.actor.personId,
  closed: ACTIVE.includes(row.status) ? closed : null,
});
async function readBooking(tx: SiteTx, id: string) {
  const [found] = await bookingRows(tx, eq(reservation.id, id), 1);
  if (!found) throw notFound('This booking');
  return bookingView(tx, found);
}

async function roomView(tx: SiteTx, id: string) {
  const [found] = await roomViews(tx, await tx.db.select().from(room).where(here(tx, id)));
  if (!found) throw notFound('This room');
  return found;
}
async function roomViews(tx: SiteTx, rows: (typeof room.$inferSelect)[]) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const instant = (edge: 'lower' | 'upper') =>
    sql<Date | null>`${sql.raw(edge)}(${closure.during})`.mapWith(closure.createdAt);
  const closures = await tx.db
    .select({
      id: closure.id,
      roomId: closure.roomId,
      from: instant('lower'),
      until: instant('upper'),
      reason: closure.reason,
      by: person.displayName,
    })
    .from(closure)
    .leftJoin(person, eq(person.id, closure.createdBy))
    .where(
      and(
        inArray(closure.roomId, ids),
        sql`${closure.during} && tstzrange(${tx.now.toISOString()}::timestamptz, null)`,
      ),
    )
    .orderBy(asc(closure.during));
  const clashes = await tx.db
    .select({ roomId: reservation.roomId, n: sql<number>`count(*)::int` })
    .from(reservation)
    .where(
      and(
        inArray(reservation.roomId, ids),
        inArray(reservation.status, ACTIVE),
        gt(reservation.endsAt, tx.now),
        inClosure,
      ),
    )
    .groupBy(reservation.roomId);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    holds: r.holds,
    notes: r.notes,
    inUse: r.inUse,
    closures: closures.flatMap((c) =>
      c.roomId === r.id && c.from
        ? [
            {
              id: c.id,
              from: c.from.toISOString(),
              until: c.until?.toISOString() ?? null,
              reason: c.reason,
              by: c.by ?? 'Unknown',
            },
          ]
        : [],
    ),
    clashes: clashes.find((c) => c.roomId === r.id)?.n ?? 0,
  }));
}
