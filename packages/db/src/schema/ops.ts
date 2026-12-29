import type { AuditAction } from '@mosque/domain';
import { sql } from 'drizzle-orm';
import {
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
import { mosque } from './registry.js';

/** Operations records written in the same transaction as the change they describe. */
export const ops = pgSchema('ops');
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Append-only. Detail holds identifiers and codes, never names or case text. */
export const audit = ops.table(
  'audit',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id'),
    mosqueId: uuid('mosque_id'),
    actorId: uuid('actor_id'),
    action: text('action').$type<AuditAction>().notNull(),
    subject: text('subject').notNull(),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    requestId: text('request_id'),
    at: at('at').notNull(),
  },
  (t) => [index('audit_site_time').on(t.mosqueId, t.at)],
);

export const outbox = ops.table(
  'outbox',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    topic: text('topic').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: at('created_at').notNull(),
    dispatchedAt: at('dispatched_at'),
  },
  (t) => [
    foreignKey({
      name: 'outbox_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    index('outbox_waiting')
      .on(t.mosqueId, t.id)
      .where(sql`${t.dispatchedAt} is null`),
  ],
);

const DELIVERY_STATUS = ['sending', 'sent', 'skipped', 'failed', 'unknown'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUS)[number];

/** One row per intended message. The unique key stops a retry from sending twice. */
export const delivery = ops.table(
  'delivery',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    channel: text('channel', { enum: ['email', 'push'] }).notNull(),
    topic: text('topic').notNull(),
    personId: uuid('person_id'),
    status: text('status', { enum: DELIVERY_STATUS }).notNull(),
    reason: text('reason'),
    attempts: integer('attempts').notNull().default(0),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    unique('delivery_dedupe').on(t.mosqueId, t.dedupeKey),
    foreignKey({
      name: 'delivery_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
  ],
);

export const idempotencyKey = ops.table(
  'idempotency_key',
  {
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    actorId: uuid('actor_id').notNull(),
    key: text('key').notNull(),
    route: text('route').notNull(),
    requestHash: text('request_hash').notNull(),
    status: integer('status'),
    response: jsonb('response').$type<unknown>(),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mosqueId, t.actorId, t.key] }),
    foreignKey({
      name: 'idempotency_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
  ],
);

/**
 * What was erased on purpose, by record number only. A restore reads this list, so a record that a
 * person asked to have erased does not come back from a backup.
 */
export const erased = ops.table(
  'erased',
  {
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    /** Such as "content.notice/<number>". Never a name. */
    record: text('record').notNull(),
    reason: text('reason').notNull(),
    erasedBy: uuid('erased_by'),
    erasedAt: at('erased_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mosqueId, t.record] }),
    foreignKey({
      name: 'erased_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
  ],
);
