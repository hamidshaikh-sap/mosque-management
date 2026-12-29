import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { occurrence } from './content.js';
import { mosque, person } from './registry.js';

/** Participation module: places at events, the waiting list and volunteer shifts. */
export const participation = pgSchema('participation');
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
/** A span of time that includes its start and not its end, so two shifts may touch. */
const span = customType<{ data: string }>({ dataType: () => 'tstzrange' });

const REGISTRATION_STATUS = ['waiting', 'offered', 'booked', 'cancelled', 'lapsed'] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUS)[number];

/**
 * One booking or one place in the queue. The database chooses between the two when the row is
 * added, so online and counter bookings follow the same rule and the last place goes out once.
 */
export const registration = participation.table(
  'registration',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    occurrenceId: uuid('occurrence_id').notNull(),
    /** Someone with an account. */
    personId: uuid('person_id').references(() => person.id),
    /** Someone the office helped. A name to call out, and a number only if they gave one. */
    guestName: text('guest_name'),
    guestPhone: text('guest_phone'),
    seats: integer('seats').notNull(),
    status: text('status', { enum: REGISTRATION_STATUS }).notNull(),
    joinedAt: at('joined_at').notNull(),
    offerEndsAt: at('offer_ends_at'),
    closedAt: at('closed_at'),
    /** When the event ends. Names and numbers are removed 90 days later. */
    until: at('until').notNull(),
    /** The member of staff who helped. */
    helpedBy: uuid('helped_by').references(() => person.id),
  },
  (t) => [
    foreignKey({
      name: 'registration_of',
      columns: [t.orgId, t.mosqueId, t.occurrenceId],
      foreignColumns: [occurrence.orgId, occurrence.mosqueId, occurrence.id],
    }),
    uniqueIndex('registration_once')
      .on(t.occurrenceId, t.personId)
      .where(sql`${t.status} in ('waiting','offered','booked')`),
    index('registration_queue').on(t.occurrenceId, t.status, t.joinedAt),
    index('registration_mine').on(t.personId),
    index('registration_until').on(t.until),
    check('registration_who', sql`(${t.personId} is null) <> (${t.guestName} is null)`),
    check('registration_guest', sql`${t.guestPhone} is null or ${t.guestName} is not null`),
    check('registration_seats', sql`${t.seats} between 1 and 20`),
    check('registration_offer', sql`(${t.status} <> 'offered') or ${t.offerEndsAt} is not null`),
    check(
      'registration_closed',
      sql`(${t.status} in ('cancelled','lapsed')) = (${t.closedAt} is not null)`,
    ),
  ],
);

/** A piece of work that needs people for a fixed time. */
export const shift = participation.table(
  'shift',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    role: text('role').notNull(),
    /** What a person must have or be able to do. */
    needs: text('needs'),
    meet: text('meet').notNull(),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at').notNull(),
    people: integer('people').notNull(),
    confirmed: integer('confirmed').notNull().default(0),
    /** Rises each time the coordinator asks for cover, so that each call goes out once. */
    calls: integer('calls').notNull().default(0),
    calledAt: at('called_at'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => person.id),
    createdAt: at('created_at').notNull(),
    cancelledAt: at('cancelled_at'),
    cancelledBy: uuid('cancelled_by').references(() => person.id),
  },
  (t) => [
    foreignKey({
      name: 'shift_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('shift_scope').on(t.orgId, t.mosqueId, t.id),
    index('shift_list').on(t.mosqueId, t.startsAt),
    check('shift_window', sql`${t.startsAt} < ${t.endsAt}`),
    check('shift_length', sql`${t.endsAt} - ${t.startsAt} <= interval '12 hours'`),
    check('shift_people', sql`${t.confirmed} between 0 and ${t.people}`),
    check('shift_cancelled', sql`(${t.cancelledAt} is null) = (${t.cancelledBy} is null)`),
  ],
);

/** `released` means that the shift was cancelled while this person was on it. */
const HELPER_STATUS = ['asked', 'confirmed', 'declined', 'withdrawn', 'released'] as const;
export type HelperStatus = (typeof HELPER_STATUS)[number];

/** One person on one shift. An exclusion rule in the migration refuses two that overlap. */
export const helper = participation.table(
  'helper',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    shiftId: uuid('shift_id').notNull(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    during: span('during').notNull(),
    status: text('status', { enum: HELPER_STATUS }).notNull(),
    askedAt: at('asked_at').notNull(),
    decidedAt: at('decided_at'),
    decidedBy: uuid('decided_by').references(() => person.id),
  },
  (t) => [
    foreignKey({
      name: 'helper_of',
      columns: [t.orgId, t.mosqueId, t.shiftId],
      foreignColumns: [shift.orgId, shift.mosqueId, shift.id],
    }),
    index('helper_list').on(t.shiftId, t.status),
    index('helper_mine').on(t.personId),
  ],
);
