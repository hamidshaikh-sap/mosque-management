import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, lt, or } from 'drizzle-orm';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { registration, type RegistrationStatus } from '@mosque/db/schema/participation';
import { occurrence } from '@mosque/db/schema/pub';
import { person } from '@mosque/db/schema/registry';
import { ApiProblem, notFound } from '../http/problem.js';
import {
  asMember,
  DATE_CURSOR,
  datePage,
  decodeCursor,
  pageOf,
  ruleOf,
  siteNames,
  UUID,
  type Paging,
} from '../registry/shared.js';
import { eventDate, findDate, type DateRow, type Language } from './shared.js';

type BookingRow = typeof registration.$inferSelect;
type Who =
  { personId: string } | { guestName: string; guestPhone: string | null; helpedBy: string };
const ACTIVE: RegistrationStatus[] = ['waiting', 'offered', 'booked'];

@Injectable()
export class BookingsService {
  constructor(private readonly database: Database) {}

  // For yourself

  async mine(
    credential: Credential,
    { language, dateId, ...paging }: Paging & { language: Language; dateId?: string | undefined },
  ) {
    const before = decodeCursor(paging.cursor, UUID);
    const found = await this.database.withPerson(credential, ({ db, actor }) =>
      db
        .select({ id: registration.id, booking: registration, date: occurrence })
        .from(registration)
        .innerJoin(occurrence, eq(occurrence.occurrenceId, registration.occurrenceId))
        .where(
          and(
            eq(registration.personId, actor.personId),
            before ? lt(registration.id, before) : undefined,
            dateId ? eq(registration.occurrenceId, dateId) : undefined,
          ),
        )
        .orderBy(desc(registration.id))
        .limit(paging.limit + 1),
    );
    const { rows, nextCursor } = pageOf(found, paging.limit);
    const names = await siteNames(
      this.database,
      rows.map((r) => r.booking.mosqueId),
    );
    return {
      items: rows.map((r) => bookingView(r.booking, r.date, names, language)),
      nextCursor,
    };
  }

  async book(
    credential: Credential,
    key: string,
    input: { slug: string; dateId: string; seats: number; queue: boolean },
    language: Language,
  ) {
    const attempt = () =>
      asMember(this.database, credential, input.slug, 'community', async (tx) => {
        const personId = tx.actor.personId;
        const result = await once(tx, { key, route: 'book', body: input }, async () => {
          // Wait for this person's own cancellation or twin request, then look at what is left.
          const [existing] = await tx.db
            .select()
            .from(registration)
            .where(
              and(
                eq(registration.occurrenceId, input.dateId),
                eq(registration.personId, personId),
                inArray(registration.status, ACTIVE),
              ),
            )
            .for('update');
          if (existing && existing.seats !== input.seats)
            throw new ApiProblem(
              409,
              'already_booked',
              'You already have a booking for this date. Cancel it first to change the number of places.',
            );
          const row = existing ?? (await reserve(tx, input, { personId }));
          return { status: 201, body: { id: row.id } };
        });
        return read(tx, result.body.id);
      });
    const { row, date } = await attempt().catch((error: unknown) => {
      // Two requests from one person at the same moment: the second finds the first one's booking.
      if (ruleOf(error) === 'registration_once') return attempt();
      throw error;
    });
    return bookingView(row, date, await siteNames(this.database, [row.mosqueId]), language);
  }

  cancel(credential: Credential, id: string, language: Language) {
    return this.change(credential, id, language, giveUp);
  }
  accept(credential: Credential, id: string, language: Language) {
    return this.change(credential, id, language, take);
  }

  private async change(
    credential: Credential,
    id: string,
    language: Language,
    act: (tx: SiteTx, row: BookingRow, date: DateRow) => Promise<void>,
  ) {
    const [own] = await this.database.withPerson(credential, ({ db, actor }) =>
      db
        .select({ mosqueId: registration.mosqueId })
        .from(registration)
        .where(and(eq(registration.id, id), eq(registration.personId, actor.personId))),
    );
    if (!own) throw notFound('This booking');
    const { row, date } = await this.database.withSelf(
      credential,
      own.mosqueId,
      'community',
      async (tx) => {
        const found = await read(tx, id, true);
        await act(tx, found.row, found.date);
        return read(tx, id);
      },
    );
    return bookingView(row, date, await siteNames(this.database, [row.mosqueId]), language);
  }

  // For the coordinator

  dates(credential: Credential, mosqueId: string, paging: Paging) {
    return this.database.withSite(
      credential,
      mosqueId,
      'participation:manage',
      async (tx) => {
        const after = decodeCursor(paging.cursor, DATE_CURSOR)?.split(' ');
        const from = after?.[0] ? new Date(after[0]) : null;
        const rows = await tx.db
          .select()
          .from(occurrence)
          .where(
            and(
              eq(occurrence.mosqueId, mosqueId),
              gt(occurrence.endsAt, new Date(tx.now.getTime() - 86_400_000)),
              from && after?.[1]
                ? or(
                    gt(occurrence.startsAt, from),
                    and(eq(occurrence.startsAt, from), gt(occurrence.occurrenceId, after[1])),
                  )
                : undefined,
            ),
          )
          .orderBy(asc(occurrence.startsAt), asc(occurrence.occurrenceId))
          .limit(paging.limit + 1);
        const { page, nextCursor } = datePage(rows, paging.limit, (r) => r.occurrenceId);
        return { items: page.map((r) => eventDate(r, 'en')), nextCursor };
      },
      'community',
    );
  }

  list(credential: Credential, mosqueId: string, dateId: string, paging: Paging) {
    return this.database.withSite(
      credential,
      mosqueId,
      'participation:manage',
      async (tx) => {
        const date = await findDate(tx, dateId);
        const after = decodeCursor(paging.cursor, UUID);
        const found = await staffRows(
          tx,
          and(
            eq(registration.occurrenceId, dateId),
            after ? gt(registration.id, after) : undefined,
          ),
          paging.limit + 1,
        );
        const { rows, nextCursor } = pageOf(found, paging.limit);
        return { date: eventDate(date, 'en'), items: rows.map(staffView), nextCursor };
      },
      'community',
    );
  }

  bookAtCounter(
    credential: Credential,
    mosqueId: string,
    dateId: string,
    key: string,
    input: { name: string; phone: string | null; seats: number; queue: boolean },
  ) {
    return this.database.withSite(
      credential,
      mosqueId,
      'participation:manage',
      async (tx) => {
        const body = { dateId, ...input };
        const result = await once(tx, { key, route: 'bookAtCounter', body }, async () => {
          const row = await reserve(tx, body, {
            guestName: input.name,
            guestPhone: input.phone,
            helpedBy: tx.actor.personId,
          });
          await tx.audit('booking.made', row.id, { dateId });
          return { status: 201, body: { id: row.id } };
        });
        return staffOne(tx, result.body.id);
      },
      'community',
    );
  }

  cancelFor(credential: Credential, mosqueId: string, id: string) {
    return this.changeFor(credential, mosqueId, id, 'booking.cancelled', giveUp);
  }
  acceptFor(credential: Credential, mosqueId: string, id: string) {
    return this.changeFor(credential, mosqueId, id, 'booking.accepted', take);
  }

  private changeFor(
    credential: Credential,
    mosqueId: string,
    id: string,
    action: 'booking.cancelled' | 'booking.accepted',
    act: (tx: SiteTx, row: BookingRow, date: DateRow) => Promise<void>,
  ) {
    return this.database.withSite(
      credential,
      mosqueId,
      'participation:manage',
      async (tx) => {
        const { row, date } = await read(tx, id, true);
        await act(tx, row, date);
        await tx.audit(action, id, { dateId: row.occurrenceId });
        return staffOne(tx, id);
      },
      'community',
    );
  }
}

/**
 * The one way to get a place. The database looks at the counts of that date one request at a time
 * and answers with a booking or a place in the queue.
 */
async function reserve(
  tx: SiteTx,
  input: { dateId: string; seats: number; queue: boolean },
  who: Who,
): Promise<BookingRow> {
  const date = await findDate(tx, input.dateId);
  const [row] = await tx.db
    .insert(registration)
    .values({
      orgId: tx.orgId,
      mosqueId: tx.mosqueId,
      occurrenceId: input.dateId,
      seats: input.seats,
      // The database sets the last three itself.
      status: 'booked',
      joinedAt: tx.now,
      until: date.endsAt,
      ...who,
    })
    .returning()
    .catch((error: unknown) => {
      throw refusal(error, date);
    });
  if (!row) throw new Error('The booking was not stored');
  if (row.status === 'waiting' && !input.queue)
    throw new ApiProblem(
      409,
      'full',
      date.taken + input.seats > (date.capacity ?? 0) || date.waiting > 0
        ? 'There are not enough free places. You can join the waiting list.'
        : 'Someone else took the last places just now. You can join the waiting list.',
    );
  return row;
}

function refusal(error: unknown, date: DateRow): unknown {
  switch (ruleOf(error)) {
    case 'booking_not_needed':
      return new ApiProblem(422, 'no_booking_needed', 'Nobody needs to book for this event.');
    case 'booking_cancelled':
      return cancelled();
    case 'booking_started':
      return started();
    case 'booking_seats':
      return new ApiProblem(422, 'too_many_places', 'This is too many places for one booking.', [
        { path: 'seats', message: `Choose at most ${date.maxSeats}.` },
      ]);
    default:
      return error;
  }
}
const cancelled = () => new ApiProblem(409, 'event_cancelled', 'This date was cancelled.');
const started = () => new ApiProblem(409, 'event_started', 'This event has already started.');

/** At any time before the start. A second request changes nothing. */
async function giveUp(tx: SiteTx, row: BookingRow, date: DateRow) {
  if (row.status === 'cancelled') return;
  if (row.status === 'lapsed')
    throw new ApiProblem(409, 'booking_closed', 'The time to take this place has passed.');
  if (date.startsAt <= tx.now) throw started();
  await tx.db
    .update(registration)
    .set({ status: 'cancelled', closedAt: tx.now })
    .where(eq(registration.id, row.id));
}

async function take(tx: SiteTx, row: BookingRow, date: DateRow) {
  if (row.status === 'booked') return;
  if (date.cancelled) throw cancelled();
  if (row.status !== 'offered' || !row.offerEndsAt || row.offerEndsAt <= tx.now)
    throw new ApiProblem(
      409,
      'offer_ended',
      'This place is no longer held for you. Join the waiting list again if you still want to come.',
    );
  await tx.db.update(registration).set({ status: 'booked' }).where(eq(registration.id, row.id));
}

async function read(tx: SiteTx, id: string, hold = false) {
  const query = tx.db
    .select()
    .from(registration)
    .where(and(eq(registration.id, id), eq(registration.mosqueId, tx.mosqueId)));
  const [row] = hold ? await query.for('update') : await query;
  if (!row) throw notFound('This booking');
  return { row, date: await findDate(tx, row.occurrenceId) };
}

const common = (row: BookingRow) => ({
  id: row.id,
  status: row.status,
  seats: row.seats,
  joinedAt: row.joinedAt.toISOString(),
  offerEndsAt: row.status === 'offered' ? (row.offerEndsAt?.toISOString() ?? null) : null,
});
const bookingView = (
  row: BookingRow,
  date: DateRow,
  names: Awaited<ReturnType<typeof siteNames>>,
  language: Language,
) => ({
  ...common(row),
  site: names.get(row.mosqueId) ?? null,
  event: eventDate(date, language),
});

/** A name to call out and, for counter bookings, the number the person gave. Never an email. */
const staffRows = (tx: SiteTx, where: ReturnType<typeof and>, limit: number) =>
  tx.db
    .select({ id: registration.id, row: registration, name: person.displayName })
    .from(registration)
    .leftJoin(person, eq(person.id, registration.personId))
    .where(and(eq(registration.mosqueId, tx.mosqueId), where))
    .orderBy(asc(registration.id))
    .limit(limit);
const staffView = ({ row, name }: Awaited<ReturnType<typeof staffRows>>[number]) => ({
  ...common(row),
  name: row.guestName ?? name ?? 'Unknown',
  phone: row.guestPhone,
  atCounter: row.personId === null,
});
async function staffOne(tx: SiteTx, id: string) {
  const [found] = await staffRows(tx, eq(registration.id, id), 1);
  if (!found) throw notFound('This booking');
  return staffView(found);
}
