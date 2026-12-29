import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { CARE_ENTRIES, CARE_OUTCOMES, CARE_STAGES, CARE_VOICES } from '@mosque/domain';
import { mosque, person } from './registry.js';

/** Care module: requests for a call, who has each case, its notes, decisions and reviews. */
export const care = pgSchema('care');
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const key = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const scope = { orgId: uuid('org_id').notNull(), mosqueId: uuid('mosque_id').notNull() };
const by = (name: string) => uuid(name).references(() => person.id);
const isClock = (column: AnyPgColumn) => sql`${column} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`;
const areDays = (column: AnyPgColumn) =>
  sql`cardinality(${column}) between 1 and 7 and ${column} <@ '{1,2,3,4,5,6,7}'::int[]`;

/** When somebody is at the phone, and how soon the mosque promises to call. One row per mosque. */
export const service = care.table(
  'service',
  {
    ...scope,
    mosqueId: uuid('mosque_id').primaryKey(),
    phone: text('phone').notNull(),
    weekdays: integer('weekdays').array().notNull(),
    opens: text('opens').notNull(),
    closes: text('closes').notNull(),
    /** Counted in days when somebody is there. */
    replyDays: integer('reply_days').notNull(),
    /** The lead closes the form when nobody can answer. The number stays on the page. */
    accepting: boolean('accepting').notNull(),
    changedBy: by('changed_by').notNull(),
    changedAt: at('changed_at').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'service_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    check('service_days', areDays(t.weekdays)),
    check(
      'service_hours',
      sql`${isClock(t.opens)} and ${isClock(t.closes)} and ${t.opens} < ${t.closes}`,
    ),
    check('service_reply', sql`${t.replyDays} between 1 and 5`),
  ],
);

/**
 * Somebody asked for a call. It never says why. The number has its own table, so that the care lead
 * can pass a request on without being able to read it.
 */
export const request = care.table(
  'request',
  {
    id: key(),
    ...scope,
    /** Only a fingerprint. The reference itself exists on the person's screen or paper. */
    referenceHash: text('reference_hash').notNull(),
    /** What to call them. Emptied when they take the request back. */
    callName: text('call_name'),
    language: text('language').notNull(),
    voice: text('voice', { enum: CARE_VOICES }).notNull(),
    safeDays: integer('safe_days').array().notNull(),
    safeFrom: text('safe_from').notNull(),
    safeTo: text('safe_to').notNull(),
    /** They called, and a lead wrote the request down for them. */
    byPhone: boolean('by_phone').notNull(),
    createdAt: at('created_at').notNull(),
    /** When the next call is due. Moved to the next safe day when nobody answered. */
    callBy: at('call_by').notNull(),
    /** The rest is kept by the database from the cases, calls, decisions and reviews. */
    stage: text('stage', { enum: CARE_STAGES }).notNull().default('waiting'),
    calledAt: at('called_at'),
    /** The volunteer who has the case now has spoken to them. Empty again with the next volunteer. */
    spokeAt: at('spoke_at'),
    /** Of a finished one: whether the person has heard the answer. */
    told: boolean('told'),
    closedAt: at('closed_at'),
    /** A reviewer let the last answer stand. */
    final: boolean('final').notNull().default(false),
    withdrawnAt: at('withdrawn_at'),
  },
  (t) => [
    foreignKey({
      name: 'request_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('request_scope').on(t.orgId, t.mosqueId, t.id),
    unique('request_reference').on(t.mosqueId, t.referenceHash),
    index('request_queue').on(t.mosqueId, t.stage, t.callBy),
    check('request_name', sql`(${t.callName} is null) = (${t.withdrawnAt} is not null)`),
    check('request_name_length', sql`char_length(${t.callName}) between 1 and 40`),
    check('request_days', areDays(t.safeDays)),
    check(
      'request_times',
      sql`${isClock(t.safeFrom)} and ${isClock(t.safeTo)} and ${t.safeFrom} < ${t.safeTo}`,
    ),
    check('request_later', sql`${t.callBy} > ${t.createdAt}`),
    check('request_closed', sql`(${t.stage} = 'closed') = (${t.closedAt} is not null)`),
    check('request_withdrawn', sql`(${t.stage} = 'withdrawn') = (${t.withdrawnAt} is not null)`),
    check('request_final', sql`not ${t.final} or ${t.stage} = 'closed'`),
    check('request_told', sql`${t.told} is null or ${t.stage} = 'closed'`),
  ],
);

const ofRequest = (
  name: string,
  t: { orgId: AnyPgColumn; mosqueId: AnyPgColumn; requestId: AnyPgColumn },
) =>
  foreignKey({
    name,
    columns: [t.orgId, t.mosqueId, t.requestId],
    foreignColumns: [request.orgId, request.mosqueId, request.id],
  }).onDelete('cascade');

/** The number to call. Only the volunteer with the case and its reviewer can read it. */
export const contact = care.table(
  'contact',
  {
    requestId: uuid('request_id').primaryKey(),
    ...scope,
    phone: text('phone').notNull(),
  },
  (t) => [ofRequest('contact_of', t), unique('contact_scope').on(t.orgId, t.mosqueId, t.requestId)],
);

/** Who has the case. One person at a time, and nobody reads a case without this. */
export const assignment = care.table(
  'assignment',
  {
    id: key(),
    ...scope,
    requestId: uuid('request_id').notNull(),
    personId: by('person_id').notNull(),
    assignedBy: by('assigned_by').notNull(),
    assignedAt: at('assigned_at').notNull(),
    endedAt: at('ended_at'),
  },
  (t) => [
    ofRequest('assignment_of', t),
    uniqueIndex('assignment_once')
      .on(t.requestId)
      .where(sql`${t.endedAt} is null`),
    index('assignment_mine').on(t.personId),
  ],
);

/** A call or a note. It never changes: a correction is another note. */
export const entry = care.table(
  'entry',
  {
    id: key(),
    ...scope,
    requestId: uuid('request_id').notNull(),
    kind: text('kind', { enum: CARE_ENTRIES }).notNull(),
    body: text('body'),
    writtenBy: by('written_by').notNull(),
    writtenAt: at('written_at').notNull(),
    /** With `no_answer`: when the next try is due, given to the request by the database. */
    callBy: at('call_by'),
  },
  (t) => [
    ofRequest('entry_of', t),
    index('entry_list').on(t.requestId, t.id),
    check('entry_body', sql`char_length(${t.body}) between 1 and 2000`),
    check('entry_note', sql`${t.kind} <> 'note' or ${t.body} is not null`),
    check(
      'entry_again',
      sql`${t.callBy} is null or (${t.kind} = 'no_answer' and ${t.callBy} > ${t.writtenAt})`,
    ),
  ],
);

export const decision = care.table(
  'decision',
  {
    id: key(),
    ...scope,
    requestId: uuid('request_id').notNull(),
    /** Counted by the database. */
    round: integer('round').notNull().default(0),
    outcome: text('outcome', { enum: CARE_OUTCOMES }).notNull(),
    reason: text('reason').notNull(),
    /** Whether the person has heard it. The reviewer needs to know. */
    told: boolean('told').notNull(),
    decidedBy: by('decided_by').notNull(),
    decidedAt: at('decided_at').notNull(),
  },
  (t) => [
    ofRequest('decision_of', t),
    unique('decision_round').on(t.requestId, t.round),
    unique('decision_scope').on(t.orgId, t.mosqueId, t.requestId, t.id),
    check('decision_reason', sql`char_length(${t.reason}) between 1 and 2000`),
  ],
);

/** Somebody else looks at a decision. Whoever had the case can never take it. */
export const review = care.table(
  'review',
  {
    id: key(),
    ...scope,
    requestId: uuid('request_id').notNull(),
    /** Filled in by the database: always the latest one. */
    decisionId: uuid('decision_id').notNull(),
    byPhone: boolean('by_phone').notNull(),
    askedAt: at('asked_at').notNull(),
    /** The lead who wrote it down, filled in by the database. They cannot take it themselves. */
    askedBy: by('asked_by'),
    takenBy: by('taken_by'),
    takenAt: at('taken_at'),
    result: text('result', { enum: ['stands', 'again'] }),
    reason: text('reason'),
    decidedAt: at('decided_at'),
    /** With `stands`: whether the person has heard it. */
    told: boolean('told'),
    /** With `again`: the new promise, given to the request by the database. */
    callBy: at('call_by'),
  },
  (t) => [
    ofRequest('review_of', t),
    foreignKey({
      name: 'review_decision',
      columns: [t.orgId, t.mosqueId, t.requestId, t.decisionId],
      foreignColumns: [decision.orgId, decision.mosqueId, decision.requestId, decision.id],
    }).onDelete('cascade'),
    unique('review_once').on(t.decisionId),
    index('review_mine').on(t.takenBy),
    check('review_taken', sql`(${t.takenBy} is null) = (${t.takenAt} is null)`),
    check(
      'review_decided',
      sql`num_nonnulls(${t.result}, ${t.reason}, ${t.decidedAt}) in (0, 3) and (${t.result} is null or ${t.takenBy} is not null)`,
    ),
    check('review_reason', sql`char_length(${t.reason}) between 1 and 2000`),
    check('review_told', sql`${t.told} is null or ${t.result} = 'stands'`),
    check('review_again', sql`(${t.callBy} is not null) = coalesce(${t.result} = 'again', false)`),
  ],
);
