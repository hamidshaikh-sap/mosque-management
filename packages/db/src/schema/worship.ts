import { sql } from 'drizzle-orm';
import {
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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { DayIssue, ResolvedDay } from '@mosque/domain';
import { mosque, person } from './registry.js';

/** Timetable module: what was proposed, who approved it, and which revision is live. */
export const worship = pgSchema('worship');
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const action = () => text('action', { enum: ['publish', 'withdraw'] }).notNull();

/** One proposal for one local day. Its content never changes; only its status moves on. */
export const draft = worship.table(
  'draft',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    localDate: date('local_date', { mode: 'string' }).notNull(),
    action: action(),
    status: text('status', { enum: ['submitted', 'published', 'rejected', 'superseded'] })
      .notNull()
      .default('submitted'),
    authorId: uuid('author_id')
      .notNull()
      .references(() => person.id),
    /** The live revision the author was looking at. */
    baseRevision: integer('base_revision').notNull(),
    day: jsonb('day').$type<ResolvedDay>(),
    issues: jsonb('issues').$type<DayIssue[]>().notNull(),
    sourceReference: text('source_reference'),
    sourceExpiresAt: at('source_expires_at'),
    note: text('note'),
    rejection: text('rejection'),
    decidedBy: uuid('decided_by').references(() => person.id),
    decidedAt: at('decided_at'),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'draft_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('draft_of_day').on(t.mosqueId, t.localDate, t.id),
    index('draft_queue').on(t.mosqueId, t.status, t.id),
    uniqueIndex('draft_one_open')
      .on(t.mosqueId, t.localDate, t.authorId)
      .where(sql`${t.status} = 'submitted'`),
    check(
      'draft_content',
      sql`(${t.action} = 'publish' and ${t.day} is not null and ${t.day}->>'date' = ${t.localDate}::text and ${t.sourceReference} is not null)
      or (${t.action} = 'withdraw' and ${t.day} is null and ${t.note} is not null)`,
    ),
    check(
      'draft_decision',
      sql`${t.status} in ('submitted','superseded') or (${t.decidedBy} is not null and ${t.decidedAt} is not null)`,
    ),
  ],
);

/** Exactly one row per mosque and date. Publication locks it first. */
export const dayHead = worship.table(
  'day_head',
  {
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    localDate: date('local_date', { mode: 'string' }).notNull(),
    revision: integer('revision').notNull(),
    status: text('status', { enum: ['empty', 'live', 'withdrawn'] }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mosqueId, t.localDate] }),
    foreignKey({
      name: 'day_head_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    check('day_head_revision', sql`(${t.status} = 'empty') = (${t.revision} = 0)`),
  ],
);

/** What was live, from whom, and who approved it. Append-only. */
export const dayRevision = worship.table(
  'day_revision',
  {
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    localDate: date('local_date', { mode: 'string' }).notNull(),
    revision: integer('revision').notNull(),
    action: action(),
    draftId: uuid('draft_id').notNull().unique('day_revision_draft'),
    day: jsonb('day').$type<ResolvedDay>(),
    sourceReference: text('source_reference'),
    sourceExpiresAt: at('source_expires_at'),
    note: text('note'),
    authorId: uuid('author_id')
      .notNull()
      .references(() => person.id),
    approverId: uuid('approver_id')
      .notNull()
      .references(() => person.id),
    publishedAt: at('published_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mosqueId, t.localDate, t.revision] }),
    foreignKey({
      name: 'day_revision_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    foreignKey({
      name: 'day_revision_of_draft',
      columns: [t.mosqueId, t.localDate, t.draftId],
      foreignColumns: [draft.mosqueId, draft.localDate, draft.id],
    }),
    check('day_revision_two_people', sql`${t.authorId} <> ${t.approverId}`),
    check('day_revision_positive', sql`${t.revision} > 0`),
    check('day_revision_content', sql`(${t.action} = 'publish') = (${t.day} is not null)`),
  ],
);

/** The times of one revision as columns, so the database can refuse duplicates and bad order. */
export const slot = worship.table(
  'slot',
  {
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    localDate: date('local_date', { mode: 'string' }).notNull(),
    revision: integer('revision').notNull(),
    kind: text('kind', {
      enum: ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah', 'eid', 'taraweeh'],
    }).notNull(),
    seq: integer('seq').notNull(),
    adhanAt: at('adhan_at'),
    khutbahAt: at('khutbah_at'),
    congregationAt: at('congregation_at'),
    venue: text('venue'),
  },
  (t) => [
    primaryKey({ columns: [t.mosqueId, t.localDate, t.revision, t.kind, t.seq] }),
    foreignKey({
      name: 'slot_revision',
      columns: [t.mosqueId, t.localDate, t.revision],
      foreignColumns: [dayRevision.mosqueId, dayRevision.localDate, dayRevision.revision],
    }),
    foreignKey({
      name: 'slot_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    check(
      'slot_order',
      sql`(${t.adhanAt} is null or ${t.congregationAt} is null or ${t.adhanAt} <= ${t.congregationAt})
      and (${t.khutbahAt} is null or ${t.congregationAt} is null
        or case when ${t.kind} = 'eid' then ${t.congregationAt} <= ${t.khutbahAt} else ${t.khutbahAt} <= ${t.congregationAt} end)`,
    ),
    check('slot_friday', sql`${t.kind} <> 'jumuah' or extract(isodow from ${t.localDate}) = 5`),
  ],
);
