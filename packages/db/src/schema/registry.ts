import { MESSAGE_CHANNELS, MESSAGE_TOPICS } from '@mosque/domain';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** Registry module: who operates each mosque, and who may act there. */
export const registry = pgSchema('registry');
export const identity = pgSchema('identity');

const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** yes, no or unknown. Unknown is shown to visitors as "not confirmed". */
export type Confirmed = 'yes' | 'no' | 'unknown';
export interface Facilities {
  womensSpace: Confirmed;
  familySpace: Confirmed;
  stepFreeAccess: Confirmed;
  accessibleWashroom: Confirmed;
  parking: Confirmed;
  wudu: Confirmed;
}
export interface VisitInfo {
  mainEntrance?: string | undefined;
  womensEntrance?: string | undefined;
  stepFreeRoute?: string | undefined;
  parking?: string | undefined;
  firstVisit?: string | undefined;
  urgentContact?: string | undefined;
}

export const person = identity.table(
  'person',
  {
    id: id(),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    displayName: text('display_name').notNull(),
    email: text('email'),
    createdAt: at('created_at').notNull().defaultNow(),
    disabledAt: at('disabled_at'),
  },
  (t) => [unique('person_issuer_subject').on(t.issuer, t.subject)],
);

export const session = identity.table(
  'session',
  {
    /** SHA-256 of the cookie value. The cookie itself is never stored. */
    tokenHash: text('token_hash').primaryKey(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    host: text('host', { enum: ['public', 'staff'] }).notNull(),
    mfa: boolean('mfa').notNull(),
    authenticatedAt: at('authenticated_at').notNull(),
    createdAt: at('created_at').notNull(),
    idleExpiresAt: at('idle_expires_at').notNull(),
    absoluteExpiresAt: at('absolute_expires_at').notNull(),
    revokedAt: at('revoked_at'),
    idToken: text('id_token'),
  },
  (t) => [index('session_person').on(t.personId)],
);

export const loginAttempt = identity.table('login_attempt', {
  idHash: text('id_hash').primaryKey(),
  state: text('state').notNull(),
  nonce: text('nonce').notNull(),
  verifier: text('verifier').notNull(),
  host: text('host', { enum: ['public', 'staff'] }).notNull(),
  returnTo: text('return_to').notNull(),
  invitationHash: text('invitation_hash'),
  expiresAt: at('expires_at').notNull(),
});

export const organisation = registry.table(
  'organisation',
  {
    id: id(),
    name: text('name').notNull(),
    legalName: text('legal_name').notNull(),
    nation: text('nation', { enum: ['england_wales', 'scotland', 'northern_ireland'] }).notNull(),
    /** Entry in the nation's charity register. Empty means "needs further checks". */
    registerNumber: text('register_number'),
    privacyContact: text('privacy_contact').notNull(),
    status: text('status', { enum: ['pending', 'verified', 'suspended'] })
      .notNull()
      .default('pending'),
    verifiedBy: uuid('verified_by').references(() => person.id),
    verifiedAt: at('verified_at'),
    verificationNote: text('verification_note'),
    /** Why the status last changed. Editable, so personal details can be corrected or removed. */
    statusNote: text('status_note'),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'organisation_verified_has_evidence',
      sql`${t.status} <> 'verified' or (${t.verifiedBy} is not null and ${t.verifiedAt} is not null and ${t.verificationNote} is not null)`,
    ),
  ],
);

export const mosque = registry.table(
  'mosque',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    slug: text('slug').notNull().unique('mosque_slug'),
    name: text('name').notNull(),
    locality: text('locality').notNull(),
    outward: text('outward').notNull(),
    address: text('address').notNull(),
    phone: text('phone').notNull(),
    zone: text('zone').notNull().default('Europe/London'),
    languages: text('languages')
      .array()
      .notNull()
      .default(sql`'{en}'`),
    facilities: jsonb('facilities').$type<Facilities>().notNull(),
    visit: jsonb('visit').$type<VisitInfo>().notNull().default({}),
    status: text('status', { enum: ['pending', 'listed', 'suspended'] })
      .notNull()
      .default('pending'),
    statusNote: text('status_note'),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('mosque_org_id').on(t.orgId, t.id),
    check('mosque_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('mosque_uk_zone', sql`${t.zone} = 'Europe/London'`),
  ],
);

export const roleGrant = registry.table(
  'role_grant',
  {
    id: id(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    level: text('level', { enum: ['network', 'operator', 'mosque'] }).notNull(),
    orgId: uuid('org_id').references(() => organisation.id),
    mosqueId: uuid('mosque_id'),
    role: text('role').notNull(),
    reason: text('reason').notNull(),
    grantedBy: uuid('granted_by').references(() => person.id),
    grantedAt: at('granted_at').notNull().defaultNow(),
    expiresAt: at('expires_at').notNull(),
    revokedAt: at('revoked_at'),
    revokedBy: uuid('revoked_by').references(() => person.id),
  },
  (t) => [
    foreignKey({
      name: 'role_grant_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    check(
      'role_grant_level',
      sql`(${t.level} = 'network' and ${t.orgId} is null and ${t.mosqueId} is null)
      or (${t.level} = 'operator' and ${t.orgId} is not null and ${t.mosqueId} is null)
      or (${t.level} = 'mosque' and ${t.orgId} is not null and ${t.mosqueId} is not null)`,
    ),
    check('role_grant_not_self', sql`${t.grantedBy} is null or ${t.grantedBy} <> ${t.personId}`),
    index('role_grant_person').on(t.personId, t.mosqueId),
    uniqueIndex('role_grant_one_active')
      .on(
        t.personId,
        t.role,
        sql`coalesce(${t.orgId}, '00000000-0000-0000-0000-000000000000')`,
        sql`coalesce(${t.mosqueId}, '00000000-0000-0000-0000-000000000000')`,
      )
      .where(sql`${t.revokedAt} is null`),
  ],
);

/** A one-time link that lets a named person sign in and receive one grant. */
export const invitation = registry.table(
  'invitation',
  {
    id: id(),
    level: text('level', { enum: ['network', 'operator', 'mosque'] }).notNull(),
    orgId: uuid('org_id').references(() => organisation.id),
    mosqueId: uuid('mosque_id'),
    role: text('role').notNull(),
    email: text('email').notNull(),
    reason: text('reason').notNull(),
    tokenHash: text('token_hash').notNull().unique('invitation_token'),
    grantExpiresAt: at('grant_expires_at').notNull(),
    expiresAt: at('expires_at').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => person.id),
    createdAt: at('created_at').notNull().defaultNow(),
    acceptedAt: at('accepted_at'),
    acceptedBy: uuid('accepted_by').references(() => person.id),
    cancelledAt: at('cancelled_at'),
    cancelledBy: uuid('cancelled_by').references(() => person.id),
  },
  (t) => [
    foreignKey({
      name: 'invitation_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    check('invitation_one_end', sql`${t.acceptedAt} is null or ${t.cancelledAt} is null`),
  ],
);

/** Optional modules stay off until a named person records the evidence. */
export const moduleState = registry.table(
  'module_state',
  {
    orgId: uuid('org_id').notNull(),
    mosqueId: uuid('mosque_id').notNull(),
    module: text('module', {
      enum: ['community', 'operations', 'education', 'care', 'finance'],
    }).notNull(),
    enabled: boolean('enabled').notNull().default(false),
    approvedByName: text('approved_by_name'),
    approvedByRole: text('approved_by_role'),
    evidence: text('evidence'),
    reviewDue: at('review_due'),
    changedBy: uuid('changed_by').references(() => person.id),
    changedAt: at('changed_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.mosqueId, t.module] }),
    foreignKey({
      name: 'module_state_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    check(
      'module_state_evidence',
      sql`not ${t.enabled} or (${t.approvedByName} is not null and ${t.approvedByRole} is not null and ${t.evidence} is not null and ${t.reviewDue} is not null)`,
    ),
  ],
);

/**
 * A person's own choice to hear from one operator about one thing in one way. It starts off. The
 * row stays after they stop, so that nobody signs them up again by accident.
 */
export const consent = registry.table(
  'consent',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    topic: text('topic', { enum: MESSAGE_TOPICS }).notNull(),
    channel: text('channel', { enum: MESSAGE_CHANNELS }).notNull(),
    wanted: boolean('wanted').notNull(),
    /** Where the choice was made. */
    source: text('source', { enum: ['booking', 'settings', 'link'] }).notNull(),
    changedAt: at('changed_at').notNull(),
    /** In every message. It can end this one choice and nothing else, without signing in. */
    stopToken: text('stop_token').notNull().unique('consent_stop'),
  },
  (t) => [
    unique('consent_choice').on(t.orgId, t.personId, t.topic, t.channel),
    index('consent_person').on(t.personId),
  ],
);

/** A browser that asked for messages. The address is made by the browser's own push service. */
export const device = identity.table(
  'device',
  {
    id: id(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    endpoint: text('endpoint').notNull().unique('device_endpoint'),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: at('created_at').notNull(),
  },
  (t) => [index('device_person').on(t.personId)],
);
