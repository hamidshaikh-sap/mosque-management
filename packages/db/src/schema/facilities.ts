import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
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
import { APPOINTMENT_KINDS } from '@mosque/domain';
import { mosque, person } from './registry.js';

/** Facilities module: rooms, equipment, repairs and appointments. */
export const facilities = pgSchema('facilities');
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
/** A span of time that includes its start and not its end, so two bookings may touch. */
const span = customType<{ data: string }>({ dataType: () => 'tstzrange' });
const key = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const scope = { orgId: uuid('org_id').notNull(), mosqueId: uuid('mosque_id').notNull() };
const by = (name: string) => uuid(name).references(() => person.id);

export const room = facilities.table(
  'room',
  {
    id: key(),
    ...scope,
    name: text('name').notNull(),
    /** How many people it holds. Null: nobody has checked. */
    holds: integer('holds'),
    notes: text('notes'),
    inUse: boolean('in_use').notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: 'room_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('room_scope').on(t.orgId, t.mosqueId, t.id),
    uniqueIndex('room_name').on(t.mosqueId, sql`lower(${t.name})`),
    check('room_holds', sql`${t.holds} is null or ${t.holds} between 1 and 20000`),
  ],
);

/** Blocked dates. The end is open while nobody knows when the room can be used again. */
export const closure = facilities.table(
  'closure',
  {
    id: key(),
    ...scope,
    roomId: uuid('room_id').notNull(),
    during: span('during').notNull(),
    reason: text('reason').notNull(),
    createdBy: by('created_by').notNull(),
    createdAt: at('created_at').notNull(),
    endedBy: by('ended_by'),
    endedAt: at('ended_at'),
  },
  (t) => [
    foreignKey({
      name: 'closure_of',
      columns: [t.orgId, t.mosqueId, t.roomId],
      foreignColumns: [room.orgId, room.mosqueId, room.id],
    }),
    index('closure_when').using('gist', t.roomId, t.during),
    check('closure_ended', sql`(${t.endedAt} is null) = (${t.endedBy} is null)`),
  ],
);

const RESERVATION_STATUS = ['asked', 'approved', 'declined', 'cancelled'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUS)[number];

/** A room for a fixed time. An exclusion rule in the migration refuses two that overlap. */
export const reservation = facilities.table(
  'reservation',
  {
    id: key(),
    ...scope,
    roomId: uuid('room_id').notNull(),
    purpose: text('purpose').notNull(),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at').notNull(),
    status: text('status', { enum: RESERVATION_STATUS }).notNull(),
    askedBy: by('asked_by').notNull(),
    askedAt: at('asked_at').notNull(),
    decidedBy: by('decided_by'),
    decidedAt: at('decided_at'),
  },
  (t) => [
    foreignKey({
      name: 'reservation_of',
      columns: [t.orgId, t.mosqueId, t.roomId],
      foreignColumns: [room.orgId, room.mosqueId, room.id],
    }),
    index('reservation_list').on(t.mosqueId, t.startsAt),
    check('reservation_window', sql`${t.startsAt} < ${t.endsAt}`),
    check('reservation_length', sql`${t.endsAt} - ${t.startsAt} <= interval '14 days'`),
    check('reservation_decided', sql`(${t.status} = 'asked') = (${t.decidedAt} is null)`),
    check('reservation_decider', sql`(${t.decidedAt} is null) = (${t.decidedBy} is null)`),
  ],
);

export const item = facilities.table(
  'item',
  {
    id: key(),
    ...scope,
    name: text('name').notNull(),
    keptAt: text('kept_at').notNull(),
    inUse: boolean('in_use').notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: 'item_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('item_scope').on(t.orgId, t.mosqueId, t.id),
    uniqueIndex('item_name').on(t.mosqueId, sql`lower(${t.name})`),
  ],
);

/** One item with one person. The rule below allows a single open loan for each item. */
export const loan = facilities.table(
  'loan',
  {
    id: key(),
    ...scope,
    itemId: uuid('item_id').notNull(),
    borrower: text('borrower').notNull(),
    phone: text('phone'),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    lentBy: by('lent_by').notNull(),
    lentAt: at('lent_at').notNull(),
    returnedTo: by('returned_to'),
    returnedAt: at('returned_at'),
  },
  (t) => [
    foreignKey({
      name: 'loan_of',
      columns: [t.orgId, t.mosqueId, t.itemId],
      foreignColumns: [item.orgId, item.mosqueId, item.id],
    }),
    uniqueIndex('loan_once')
      .on(t.itemId)
      .where(sql`${t.returnedAt} is null`),
    index('loan_returned').on(t.returnedAt),
    check('loan_returned_to', sql`(${t.returnedAt} is null) = (${t.returnedTo} is null)`),
  ],
);

const ISSUE_STATUS = ['open', 'assigned', 'closed'] as const;
export type IssueStatus = (typeof ISSUE_STATUS)[number];

/** Something that needs repair, from the report to the end. */
export const issue = facilities.table(
  'issue',
  {
    id: key(),
    ...scope,
    roomId: uuid('room_id'),
    itemId: uuid('item_id'),
    title: text('title').notNull(),
    detail: text('detail'),
    /** Somebody could be hurt. Shown first. */
    danger: boolean('danger').notNull(),
    /** It keeps someone from getting in or taking part, such as a broken lift or hearing loop. */
    barrier: boolean('barrier').notNull(),
    status: text('status', { enum: ISSUE_STATUS }).notNull().default('open'),
    reportedBy: by('reported_by').notNull(),
    reportedAt: at('reported_at').notNull(),
    /** A person or a firm. */
    assignedTo: text('assigned_to'),
    outcome: text('outcome'),
    closedBy: by('closed_by'),
    closedAt: at('closed_at'),
  },
  (t) => [
    foreignKey({
      name: 'issue_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    foreignKey({
      name: 'issue_room',
      columns: [t.orgId, t.mosqueId, t.roomId],
      foreignColumns: [room.orgId, room.mosqueId, room.id],
    }),
    foreignKey({
      name: 'issue_item',
      columns: [t.orgId, t.mosqueId, t.itemId],
      foreignColumns: [item.orgId, item.mosqueId, item.id],
    }),
    index('issue_list').on(t.mosqueId, t.status),
    check('issue_one_place', sql`${t.roomId} is null or ${t.itemId} is null`),
    check('issue_assigned', sql`${t.status} <> 'assigned' or ${t.assignedTo} is not null`),
    check(
      'issue_closed',
      sql`(${t.status} = 'closed') = (${t.closedAt} is not null and ${t.closedBy} is not null and ${t.outcome} is not null)`,
    ),
  ],
);

/** A time the office offers. It says nothing about who took it. */
export const slot = facilities.table(
  'slot',
  {
    id: key(),
    ...scope,
    kind: text('kind', { enum: APPOINTMENT_KINDS }).notNull(),
    place: text('place').notNull(),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at').notNull(),
    /** Kept by the database from the appointments. */
    taken: boolean('taken').notNull().default(false),
    createdBy: by('created_by').notNull(),
    createdAt: at('created_at').notNull(),
    cancelledBy: by('cancelled_by'),
    cancelledAt: at('cancelled_at'),
  },
  (t) => [
    foreignKey({
      name: 'slot_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('slot_scope').on(t.orgId, t.mosqueId, t.id),
    index('slot_list').on(t.mosqueId, t.startsAt),
    check('slot_window', sql`${t.startsAt} < ${t.endsAt}`),
    check('slot_length', sql`${t.endsAt} - ${t.startsAt} <= interval '12 hours'`),
    check('slot_cancelled', sql`(${t.cancelledAt} is null) = (${t.cancelledBy} is null)`),
  ],
);

/** `released` means that the office withdrew the time while this person had it. */
const APPOINTMENT_STATUS = ['booked', 'cancelled', 'released'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUS)[number];

/** Who comes at an offered time. It never says why: that is for the conversation itself. */
export const appointment = facilities.table(
  'appointment',
  {
    id: key(),
    ...scope,
    slotId: uuid('slot_id').notNull(),
    personId: by('person_id'),
    guestName: text('guest_name'),
    /** So that the office can ring about a change. */
    phone: text('phone'),
    people: integer('people').notNull(),
    status: text('status', { enum: APPOINTMENT_STATUS }).notNull(),
    bookedAt: at('booked_at').notNull(),
    closedAt: at('closed_at'),
    /** When the time ends. Names and numbers are removed 90 days later. */
    until: at('until').notNull(),
    helpedBy: by('helped_by'),
  },
  (t) => [
    foreignKey({
      name: 'appointment_of',
      columns: [t.orgId, t.mosqueId, t.slotId],
      foreignColumns: [slot.orgId, slot.mosqueId, slot.id],
    }),
    uniqueIndex('appointment_once')
      .on(t.slotId)
      .where(sql`${t.status} = 'booked'`),
    index('appointment_mine').on(t.personId),
    index('appointment_until').on(t.until),
    check('appointment_who', sql`(${t.personId} is null) <> (${t.guestName} is null)`),
    check('appointment_people', sql`${t.people} between 1 and 200`),
    check('appointment_closed', sql`(${t.status} = 'booked') = (${t.closedAt} is null)`),
  ],
);
