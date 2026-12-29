import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import type { z } from 'zod';
import type { EventInput } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { event, occurrence } from '@mosque/db/schema/content';
import { occurrence as publicDate } from '@mosque/db/schema/pub';
import { person } from '@mosque/db/schema/registry';
import { eventDates, type EventProblem } from '@mosque/domain';
import { ApiProblem, notFound, type Issue } from '../http/problem.js';
import {
  DATE_CURSOR,
  datePage,
  decodeCursor,
  pageOf,
  siteBySlug,
  UUID,
  type Paging,
} from '../registry/shared.js';
import { eventDate, type Language } from '../participation/shared.js';

type Input = z.output<typeof EventInput>;
type EventRow = typeof event.$inferSelect;
type DateRow = typeof occurrence.$inferSelect;

@Injectable()
export class EventsService {
  constructor(private readonly database: Database) {}

  // What visitors read

  coming(slug: string, language: Language, paging: Paging) {
    return this.database.publicRead(async (db) => {
      const place = await siteBySlug(db, slug);
      const after = decodeCursor(paging.cursor, DATE_CURSOR)?.split(' ');
      const from = after?.[0] ? new Date(after[0]) : null;
      const rows = await db
        .select()
        .from(publicDate)
        .where(
          and(
            eq(publicDate.mosqueId, place.mosqueId),
            gt(publicDate.endsAt, this.database.now()),
            from && after?.[1]
              ? or(
                  gt(publicDate.startsAt, from),
                  and(eq(publicDate.startsAt, from), gt(publicDate.occurrenceId, after[1])),
                )
              : undefined,
          ),
        )
        .orderBy(asc(publicDate.startsAt), asc(publicDate.occurrenceId))
        .limit(paging.limit + 1);
      const { page, nextCursor } = datePage(rows, paging.limit, (r) => r.occurrenceId);
      return { items: page.map((r) => eventDate(r, language)), nextCursor };
    });
  }

  one(slug: string, dateId: string, language: Language) {
    return this.database.publicRead(async (db) => {
      const place = await siteBySlug(db, slug);
      const [row] = await db
        .select()
        .from(publicDate)
        .where(and(eq(publicDate.occurrenceId, dateId), eq(publicDate.mosqueId, place.mosqueId)));
      if (!row) throw notFound('This event');
      return eventDate(row, language);
    });
  }

  // What staff prepare

  list(credential: Credential, mosqueId: string, paging: Paging) {
    return this.database.withSite(
      credential,
      mosqueId,
      'content:read',
      async (tx) => {
        const before = decodeCursor(paging.cursor, UUID);
        const found = await tx.db
          .select()
          .from(event)
          .where(and(eq(event.mosqueId, mosqueId), before ? lt(event.id, before) : undefined))
          .orderBy(desc(event.id))
          .limit(paging.limit + 1);
        const { rows, nextCursor } = pageOf(found, paging.limit);
        return { items: await views(tx, rows), nextCursor };
      },
      'community',
    );
  }

  get(credential: Credential, mosqueId: string, eventId: string) {
    return this.database.withSite(
      credential,
      mosqueId,
      'content:read',
      async (tx) => view(tx, await find(tx, eventId)),
      'community',
    );
  }

  create(credential: Credential, mosqueId: string, key: string, input: Input) {
    return this.database.withSite(
      credential,
      mosqueId,
      'content:draft',
      async (tx) => {
        const result = await once(tx, { key, route: 'createEvent', body: input }, async () => {
          const me = tx.actor.personId;
          const [row] = await tx.db
            .insert(event)
            .values({
              orgId: tx.orgId,
              mosqueId,
              version: 1,
              ...checked(input, tx.now),
              authorId: me,
              writers: [me],
              savedAt: tx.now,
            })
            .returning({ id: event.id });
          if (!row) throw new Error('The event was not stored');
          await tx.audit('event.drafted', row.id);
          return { status: 201, body: row };
        });
        return view(tx, await find(tx, result.body.id));
      },
      'community',
    );
  }

  update(
    credential: Credential,
    mosqueId: string,
    eventId: string,
    input: { from: number; event: Input },
  ) {
    return this.database.withSite(
      credential,
      mosqueId,
      'content:draft',
      async (tx) => {
        const row = await openDraft(tx, eventId, input.from);
        const [saved] = await tx.db
          .update(event)
          .set({
            ...checked(input.event, tx.now),
            version: row.version + 1,
            writers: [...new Set([...row.writers, tx.actor.personId])],
            savedAt: tx.now,
          })
          .where(eq(event.id, eventId))
          .returning();
        if (!saved) throw new Error('The event was not stored');
        await tx.audit('event.saved', eventId, { version: saved.version });
        return view(tx, saved);
      },
      'community',
    );
  }

  drop(credential: Credential, mosqueId: string, eventId: string) {
    return this.database.withSite(
      credential,
      mosqueId,
      'content:draft',
      async (tx) => {
        const row = await find(tx, eventId, true);
        if (row.status === 'approved') throw approved();
        if (row.status === 'draft') {
          await tx.db.update(event).set({ status: 'dropped' }).where(eq(event.id, eventId));
          await tx.audit('event.dropped', eventId);
        }
        return { ok: true as const };
      },
      'community',
    );
  }

  /** Publishes exactly the version the approver read, in every language, with every date. */
  approve(credential: Credential, mosqueId: string, eventId: string, version: number) {
    return this.database.withSite(
      credential,
      mosqueId,
      'content:approve',
      async (tx) => {
        const me = tx.actor.personId;
        const row = await find(tx, eventId, true);
        // The same approval sent twice is answered, not repeated.
        if (row.status === 'approved' && row.approvedBy === me && row.version === version)
          return view(tx, row);
        requireDraft(row, version);
        if (row.writers.includes(me))
          throw new ApiProblem(
            403,
            'own_text',
            'You wrote part of this event. Another person must approve it.',
          );
        const dates = datesOf(row).filter((d) => new Date(d.startsAt.instant) > tx.now);
        if (dates.length === 0) throw inThePast();
        const [saved] = await tx.db
          .update(event)
          .set({ status: 'approved', approvedBy: me, approvedAt: tx.now })
          .where(eq(event.id, eventId))
          .returning();
        if (!saved) throw new Error('The approval was not stored');
        await tx.db.insert(occurrence).values(
          dates.map((d) => ({
            orgId: tx.orgId,
            mosqueId,
            eventId,
            localDate: d.date,
            startsAt: new Date(d.startsAt.instant),
            endsAt: new Date(d.endsAt),
          })),
        );
        await tx.audit('event.approved', eventId, { version, dates: dates.length });
        return view(tx, saved);
      },
      'community',
    );
  }

  /** Bookings stay, so that people can read what happened to theirs. */
  cancelDates(credential: Credential, mosqueId: string, dateId: string, andLater: boolean) {
    return this.database.withSite(
      credential,
      mosqueId,
      'content:withdraw',
      async (tx) => {
        const [chosen] = await tx.db
          .select()
          .from(occurrence)
          .where(and(eq(occurrence.id, dateId), eq(occurrence.mosqueId, mosqueId)));
        if (!chosen) throw notFound('This date');
        if (chosen.endsAt <= tx.now)
          throw new ApiProblem(409, 'event_ended', 'This date is already over.');
        const gone = await tx.db
          .update(occurrence)
          .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
          .where(
            and(
              eq(occurrence.eventId, chosen.eventId),
              isNull(occurrence.cancelledAt),
              andLater ? gte(occurrence.startsAt, chosen.startsAt) : eq(occurrence.id, dateId),
            ),
          )
          .returning({ id: occurrence.id });
        for (const { id } of gone)
          await tx.audit('event.date_cancelled', id, { eventId: chosen.eventId });
        return view(tx, await find(tx, chosen.eventId));
      },
      'community',
    );
  }
}

const approved = () =>
  new ApiProblem(
    409,
    'already_approved',
    'This event is approved and cannot change. Cancel its dates and prepare a new one.',
  );
const inThePast = () =>
  new ApiProblem(422, 'invalid_dates', 'Every date of this event has passed.', [
    { path: 'startDate', message: 'Choose a date that is still to come.' },
  ]);

async function find(tx: SiteTx, eventId: string, hold = false): Promise<EventRow> {
  const query = tx.db
    .select()
    .from(event)
    .where(and(eq(event.id, eventId), eq(event.mosqueId, tx.mosqueId)));
  const [row] = hold ? await query.for('update') : await query;
  if (!row) throw notFound('This event');
  return row;
}
function requireDraft(row: EventRow, version: number) {
  if (row.status === 'approved') throw approved();
  if (row.status === 'dropped')
    throw new ApiProblem(409, 'event_dropped', 'This draft was given up. Prepare a new one.');
  if (row.version !== version)
    throw new ApiProblem(
      412,
      'changed_first',
      'This event changed. Read the latest version first.',
    );
}
async function openDraft(tx: SiteTx, eventId: string, version: number) {
  const row = await find(tx, eventId, true);
  requireDraft(row, version);
  return row;
}

function issueOf(p: EventProblem): Issue {
  switch (p.code) {
    case 'series_ends_first':
      return { path: 'weeklyUntil', code: p.code, message: 'The last date is before the first.' };
    case 'series_too_long':
      return { path: 'weeklyUntil', code: p.code, message: 'Plan at most one year at a time.' };
    case 'not_in_series':
      return {
        path: 'except',
        code: p.code,
        message: `${p.date} is not one of the dates of this event.`,
      };
    case 'nothing_left':
      return { path: 'except', code: p.code, message: 'No date is left.' };
    case 'time':
      return {
        path: p.problem.code === 'time_does_not_exist' ? 'time' : 'time.offset',
        code: p.problem.code,
        message:
          p.problem.code === 'time_does_not_exist'
            ? `The clocks go forward on ${p.date}, so this time does not exist on that day.`
            : p.problem.code === 'offset_required'
              ? `The clocks go back on ${p.date}, so this time happens twice. Say which one.`
              : `This time cannot be used on ${p.date}.`,
      };
  }
}

const ruleOf = (input: Input) => ({
  startDate: input.startDate,
  time: input.time,
  minutes: input.minutes,
  weeklyUntil: input.weeklyUntil ?? undefined,
  except: input.except,
});
/** Refuse a rule that cannot be kept, before anyone is asked to approve it. */
function checked(input: Input, now: Date) {
  const found = eventDates(ruleOf(input));
  if (!found.ok)
    throw new ApiProblem(
      422,
      'invalid_dates',
      'Check the dates of this event.',
      found.problems.map(issueOf),
    );
  if (!found.dates.some((d) => new Date(d.startsAt.instant) > now)) throw inThePast();
  return {
    kind: input.kind,
    audience: input.audience,
    words: Object.fromEntries(Object.entries(input.words).filter(([, w]) => w)),
    venue: input.venue,
    access: input.access,
    startDate: input.startDate,
    time: input.time.time,
    offset: input.time.offset ?? null,
    minutes: input.minutes,
    weeklyUntil: input.weeklyUntil,
    skipDates: [...new Set(input.except)].sort(),
    capacity: input.booking?.capacity ?? null,
    maxSeats: input.booking?.maxSeats ?? 1,
    offerMinutes: input.booking?.offerMinutes ?? 120,
  };
}

function inputOf(row: EventRow): Input {
  const { en, ...others } = row.words;
  if (!en) throw new Error('An event has no English text');
  return {
    kind: row.kind,
    audience: row.audience,
    words: { en, ...others },
    venue: row.venue,
    access: row.access,
    startDate: row.startDate,
    time: { time: row.time, ...(row.offset ? { offset: row.offset } : {}) },
    minutes: row.minutes,
    weeklyUntil: row.weeklyUntil,
    except: row.skipDates,
    booking:
      row.capacity === null
        ? null
        : { capacity: row.capacity, maxSeats: row.maxSeats, offerMinutes: row.offerMinutes },
  };
}
const datesOf = (row: EventRow) => {
  const found = eventDates(ruleOf(inputOf(row)));
  if (!found.ok)
    throw new ApiProblem(
      422,
      'invalid_dates',
      'Check the dates of this event.',
      found.problems.map(issueOf),
    );
  return found.dates;
};

async function view(tx: SiteTx, row: EventRow) {
  const [found] = await views(tx, [row]);
  if (!found) throw notFound('This event');
  return found;
}
async function views(tx: SiteTx, rows: EventRow[]) {
  if (rows.length === 0) return [];
  const made = await tx.db
    .select()
    .from(occurrence)
    .where(
      inArray(
        occurrence.eventId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(occurrence.startsAt));
  const people = await tx.db
    .select({ id: person.id, name: person.displayName })
    .from(person)
    .where(inArray(person.id, [...new Set(rows.map((r) => r.authorId))]));
  const names = new Map(people.map((p) => [p.id, p.name]));
  return rows.map((row) => ({
    id: row.id,
    version: row.version,
    status: row.status,
    event: inputOf(row),
    author: names.get(row.authorId) ?? 'Former colleague',
    mine: row.writers.includes(tx.actor.personId),
    dates:
      row.status === 'approved'
        ? made.filter((d) => d.eventId === row.id).map(madeDate)
        : datesOf(row).map((d) => ({
            id: null,
            date: d.date,
            startsAt: d.startsAt.instant,
            endsAt: d.endsAt,
            cancelled: false,
          })),
  }));
}
const madeDate = (d: DateRow) => ({
  id: d.id,
  date: d.localDate,
  startsAt: d.startsAt.toISOString(),
  endsAt: d.endsAt.toISOString(),
  cancelled: d.cancelledAt !== null,
});
