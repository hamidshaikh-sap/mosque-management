import { AUDIENCES, EVENT_KINDS } from '@mosque/domain';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { mosque, person } from './registry.js';

/** Content module: notices, events and their reviewed words. */
export const content = pgSchema('content');
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const notice = content.table(
  'notice',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    urgent: boolean('urgent').notNull(),
    validFrom: at('valid_from').notNull(),
    validUntil: at('valid_until').notNull(),
    /** Who answers for this notice at the mosque. */
    owner: text('owner').notNull(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => person.id),
    createdAt: at('created_at').notNull(),
    withdrawnAt: at('withdrawn_at'),
    withdrawnBy: uuid('withdrawn_by').references(() => person.id),
  },
  (t) => [
    foreignKey({
      name: 'notice_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('notice_scope').on(t.orgId, t.mosqueId, t.id),
    index('notice_list').on(t.mosqueId, t.id),
    check('notice_window', sql`${t.validFrom} < ${t.validUntil}`),
    check('notice_withdrawal', sql`(${t.withdrawnAt} is null) = (${t.withdrawnBy} is null)`),
  ],
);

/** One language of one notice. Editable until a different person approves it, then fixed. */
export const noticeText = content.table(
  'notice_text',
  {
    noticeId: uuid('notice_id').notNull(),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    language: text('language', { enum: ['en', 'ar', 'ur', 'bn'] }).notNull(),
    /** Rises with every edit, so an approval names exactly what was read. */
    version: integer('version').notNull(),
    /** The English version this translation was written from. Null for English itself. */
    basis: integer('basis'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    status: text('status', { enum: ['draft', 'approved'] })
      .notNull()
      .default('draft'),
    /** The last person who changed the words. */
    authorId: uuid('author_id')
      .notNull()
      .references(() => person.id),
    /** Everyone who changed the words. None of them may approve the text. */
    writers: uuid('writers').array().notNull(),
    savedAt: at('saved_at').notNull(),
    approvedBy: uuid('approved_by').references(() => person.id),
    approvedAt: at('approved_at'),
  },
  (t) => [
    primaryKey({ columns: [t.noticeId, t.language] }),
    foreignKey({
      name: 'notice_text_of',
      columns: [t.orgId, t.mosqueId, t.noticeId],
      foreignColumns: [notice.orgId, notice.mosqueId, notice.id],
    }),
    check('notice_text_basis', sql`(${t.language} = 'en') = (${t.basis} is null)`),
    check(
      'notice_text_approval',
      sql`(${t.status} = 'approved') = (${t.approvedBy} is not null and ${t.approvedAt} is not null)`,
    ),
    check('notice_text_writers', sql`${t.authorId} = any(${t.writers})`),
    check(
      'notice_text_two_people',
      sql`${t.approvedBy} is null or ${t.approvedBy} <> all(${t.writers})`,
    ),
  ],
);

/** What visitors read, by language. English is always there. */
export type EventWords = Partial<
  Record<'en' | 'ar' | 'ur' | 'bn', { title: string; about: string }>
>;

/**
 * An event and the rule for its dates. A second person approves all of it together: the words in
 * every language, the dates, the places and the waiting-list time. After that it is fixed.
 */
export const event = content.table(
  'event',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    version: integer('version').notNull(),
    kind: text('kind', { enum: EVENT_KINDS }).notNull(),
    audience: text('audience', { enum: AUDIENCES }).notNull(),
    words: jsonb('words').$type<EventWords>().notNull(),
    venue: text('venue').notNull(),
    /** Steps, seating, hearing loop, interpreter. What a person needs to know before coming. */
    access: text('access').notNull(),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    time: text('time').notNull(),
    /** Only for a date on which the time happens twice. */
    offset: text('offset'),
    minutes: integer('minutes').notNull(),
    weeklyUntil: date('weekly_until', { mode: 'string' }),
    skipDates: date('skip_dates', { mode: 'string' }).array().notNull().default([]),
    /** Null means that nobody needs to book. */
    capacity: integer('capacity'),
    maxSeats: integer('max_seats').notNull(),
    offerMinutes: integer('offer_minutes').notNull(),
    status: text('status', { enum: ['draft', 'approved', 'dropped'] })
      .notNull()
      .default('draft'),
    authorId: uuid('author_id')
      .notNull()
      .references(() => person.id),
    writers: uuid('writers').array().notNull(),
    savedAt: at('saved_at').notNull(),
    approvedBy: uuid('approved_by').references(() => person.id),
    approvedAt: at('approved_at'),
  },
  (t) => [
    foreignKey({
      name: 'event_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('event_scope').on(t.orgId, t.mosqueId, t.id),
    index('event_list').on(t.mosqueId, t.id),
    check('event_minutes', sql`${t.minutes} between 5 and 1440`),
    check('event_capacity', sql`${t.capacity} is null or ${t.capacity} between 1 and 5000`),
    check('event_seats', sql`${t.maxSeats} between 1 and least(20, coalesce(${t.capacity}, 20))`),
    check('event_offer', sql`${t.offerMinutes} between 30 and 2880`),
    check('event_english', sql`${t.words} ? 'en'`),
    check(
      'event_approval',
      sql`(${t.status} = 'approved') = (${t.approvedBy} is not null and ${t.approvedAt} is not null)`,
    ),
    check('event_writers', sql`${t.authorId} = any(${t.writers})`),
    check('event_two_people', sql`${t.approvedBy} is null or ${t.approvedBy} <> all(${t.writers})`),
  ],
);

/** One date of an approved event. It can be cancelled, and never moved. */
export const occurrence = content.table(
  'occurrence',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    eventId: uuid('event_id').notNull(),
    localDate: date('local_date', { mode: 'string' }).notNull(),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at').notNull(),
    cancelledAt: at('cancelled_at'),
    cancelledBy: uuid('cancelled_by').references(() => person.id),
  },
  (t) => [
    foreignKey({
      name: 'occurrence_of',
      columns: [t.orgId, t.mosqueId, t.eventId],
      foreignColumns: [event.orgId, event.mosqueId, event.id],
    }),
    unique('occurrence_scope').on(t.orgId, t.mosqueId, t.id),
    unique('occurrence_date').on(t.eventId, t.localDate),
    index('occurrence_soon').on(t.mosqueId, t.startsAt),
    check('occurrence_window', sql`${t.startsAt} < ${t.endsAt}`),
    check('occurrence_cancelled', sql`(${t.cancelledAt} is null) = (${t.cancelledBy} is null)`),
  ],
);
