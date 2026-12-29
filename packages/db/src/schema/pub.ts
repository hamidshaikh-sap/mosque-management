import {
  boolean,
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
import type { ResolvedDay } from '@mosque/domain';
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
