import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { mosque, person } from './registry.js';

/** Content module: notices and their reviewed translations. */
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
