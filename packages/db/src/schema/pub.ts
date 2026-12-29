import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { AUDIENCES, EVENT_KINDS, type ResolvedDay } from '@mosque/domain';
import type { EventWords } from './content.js';
import type { Facilities, VisitInfo } from './registry.js';

/**
 * Public projections. The public database role can read this schema and nothing else.
 * Rows are written in the same transaction as the approval that allows them.
 */
export const pub = pgSchema('pub');
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const site = pub.table('site', {
  mosqueId: uuid('mosque_id').primaryKey(),
  orgId: uuid('org_id').notNull(),
  slug: text('slug').notNull().unique('pub_site_slug'),
  name: text('name').notNull(),
  operatorName: text('operator_name').notNull(),
  locality: text('locality').notNull(),
  outward: text('outward').notNull(),
  address: text('address').notNull(),
  phone: text('phone').notNull(),
  zone: text('zone').notNull(),
  languages: text('languages').array().notNull(),
  facilities: jsonb('facilities').$type<Facilities>().notNull(),
  visit: jsonb('visit').$type<VisitInfo>().notNull(),
  /** False while the site or its operator is suspended. Visitors then see nothing. */
  visible: boolean('visible').notNull().default(true),
  /** Optional services that are switched on. Visitors see nothing of the others. */
  services: text('services').array().notNull().default([]),
  updatedAt: at('updated_at').notNull(),
});

export const day = pub.table(
  'day',
  {
    mosqueId: uuid('mosque_id')
      .notNull()
      .references(() => site.mosqueId, { onDelete: 'cascade' }),
    orgId: uuid('org_id').notNull(),
    localDate: date('local_date', { mode: 'string' }).notNull(),
    revision: integer('revision').notNull(),
    /** Null once the day is withdrawn, so a screen learns to clear it. */
    day: jsonb('day').$type<ResolvedDay>(),
    sourceExpiresAt: at('source_expires_at'),
    publishedAt: at('published_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.mosqueId, t.localDate] })],
);

/** Only approved text inside a notice that has not been withdrawn. Validity is checked when read. */
export const notice = pub.table(
  'notice',
  {
    noticeId: uuid('notice_id').notNull(),
    language: text('language').notNull(),
    mosqueId: uuid('mosque_id')
      .notNull()
      .references(() => site.mosqueId, { onDelete: 'cascade' }),
    orgId: uuid('org_id').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    urgent: boolean('urgent').notNull(),
    validFrom: at('valid_from').notNull(),
    validUntil: at('valid_until').notNull(),
    publishedAt: at('published_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.noticeId, t.language] }),
    index('pub_notice_current').on(t.mosqueId, t.validUntil),
  ],
);

/**
 * One date of an approved event. It stays after a cancellation, so that visitors can read that.
 * The database fills it from the approved event and keeps the two counts from the bookings.
 */
export const occurrence = pub.table(
  'occurrence',
  {
    occurrenceId: uuid('occurrence_id').primaryKey(),
    eventId: uuid('event_id').notNull(),
    mosqueId: uuid('mosque_id')
      .notNull()
      .references(() => site.mosqueId, { onDelete: 'cascade' }),
    orgId: uuid('org_id').notNull(),
    kind: text('kind', { enum: EVENT_KINDS }).notNull(),
    audience: text('audience', { enum: AUDIENCES }).notNull(),
    words: jsonb('words').$type<EventWords>().notNull(),
    venue: text('venue').notNull(),
    access: text('access').notNull(),
    localDate: date('local_date', { mode: 'string' }).notNull(),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at').notNull(),
    cancelled: boolean('cancelled').notNull().default(false),
    /** Null means that nobody needs to book. */
    capacity: integer('capacity'),
    /** Booked, or held for someone who has been offered a place. */
    taken: integer('taken').notNull().default(0),
    /** Places that people on the waiting list hope for. */
    waiting: integer('waiting').notNull().default(0),
    maxSeats: integer('max_seats').notNull(),
    offerMinutes: integer('offer_minutes').notNull(),
  },
  (t) => [
    index('pub_occurrence_soon').on(t.mosqueId, t.endsAt, t.occurrenceId),
    check('occurrence_places', sql`${t.taken} between 0 and coalesce(${t.capacity}, 0)`),
    check('occurrence_waiting', sql`${t.waiting} >= 0`),
  ],
);

/** Raw bytes. Postgres keeps them as `bytea`; the driver hands back a Buffer. */
const bytes = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** Logo types a browser shows as an image and never runs. SVG can carry script, so it is left out. */
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** The largest logo kept, in bytes. A screen in the hall shows it a few centimetres high. */
export const LOGO_BYTES = 200 * 1024;

/** One logo per mosque, shown on its home page and its hall screen while the site is visible. */
export const siteLogo = pub.table(
  'site_logo',
  {
    mosqueId: uuid('mosque_id')
      .primaryKey()
      .references(() => site.mosqueId, { onDelete: 'cascade' }),
    orgId: uuid('org_id').notNull(),
    mediaType: text('media_type', { enum: LOGO_TYPES }).notNull(),
    image: bytes('image').notNull(),
    /** Goes up with each new logo, so a browser that kept the old one asks again. */
    version: integer('version').notNull().default(1),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    check('site_logo_type', sql`${t.mediaType} in ('image/png', 'image/jpeg', 'image/webp')`),
    check(
      'site_logo_size',
      sql`octet_length(${t.image}) between 1 and ${sql.raw(String(LOGO_BYTES))}`,
    ),
    check('site_logo_version', sql`${t.version} > 0`),
  ],
);
