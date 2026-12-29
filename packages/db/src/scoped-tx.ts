import { createHash } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase, type NodePgTransaction } from 'drizzle-orm/node-postgres';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type pg from 'pg';
import {
  isAllowed,
  STEP_UP_PERMISSIONS,
  type AuditAction,
  type Grant,
  type Permission,
  type Role,
  type Target,
} from '@mosque/domain';
import { AccessError } from './errors.js';
import { openPool } from './pool.js';
import { recipient } from './schema/finance.js';
import { audit, idempotencyKey, outbox } from './schema/ops.js';
import {
  moduleState,
  mosque,
  organisation,
  person,
  roleGrant,
  session,
} from './schema/registry.js';

type NoSchema = Record<string, never>;
export type Tx = NodePgTransaction<NoSchema, ExtractTablesWithRelations<NoSchema>>;
export type Module = (typeof moduleState.$inferSelect)['module'];

export const STEP_UP_MS = 10 * 60_000;
export const IDLE_MS = 30 * 60_000;

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export interface Credential {
  /** Raw cookie value; only its hash reaches the database. */
  token: string | null;
  host: 'public' | 'staff';
  requestId?: string | undefined;
}

export interface Actor {
  personId: string;
  displayName: string;
  mfa: boolean;
  authenticatedAt: Date;
}

export interface OutboxEvent {
  topic: string;
  payload: Record<string, unknown>;
}

/** What a handler receives once access has been proved for one mosque. */
export interface SiteTx {
  db: Tx;
  orgId: string;
  mosqueId: string;
  actor: Actor;
  now: Date;
  /** Record what happened. Identifiers and codes only. */
  audit(action: AuditAction, subject: string, detail?: Record<string, unknown>): Promise<void>;
  /** Queue work that must happen if, and only if, this transaction commits. */
  emit(event: OutboxEvent): Promise<void>;
}

/** One request for private help, opened by its reference. Nobody is signed in. */
export type HelpTx = Omit<SiteTx, 'actor' | 'audit'>;

/** One gift, opened by its reference. Nobody is signed in. */
export type GiftTx = Pick<SiteTx, 'db' | 'orgId' | 'mosqueId' | 'now'>;
/** What the payment company signed for one account. Nobody is signed in. */
export type ProviderTx = Omit<SiteTx, 'actor' | 'audit'>;

export interface WideTx {
  db: Tx;
  actor: Actor;
  now: Date;
  audit(action: AuditAction, subject: string, detail?: Record<string, unknown>): Promise<void>;
}

/** Permissions that still work while a site is suspended. They change nothing. */
const READ_ONLY: ReadonlySet<Permission> = new Set<Permission>([
  'site:read',
  'site:audit',
  'timetable:read',
  'content:read',
  'finance:read',
  'reports:read',
]);

export interface DatabaseOptions {
  /** Connection for the non-owner application role. */
  url: string;
  /** Connection for the read-only public role. */
  publicUrl: string;
  now?: () => Date;
  poolSize?: number;
  onError?: (error: Error) => void;
  /** Measures each transaction by the door it came through. */
  timed?: Timed;
}
export type Timed = <T>(door: string, work: () => Promise<T>) => Promise<T>;

/**
 * Every query in the API goes through one of these doors. Each door opens a
 * transaction, proves who is asking, and sets a context that ends with it.
 */
export class Database {
  private readonly pool: pg.Pool;
  private readonly publicPool: pg.Pool;
  private readonly root: NodePgDatabase<NoSchema>;
  private readonly publicRoot: NodePgDatabase<NoSchema>;
  private readonly timed: Timed;
  readonly now: () => Date;

  constructor(options: DatabaseOptions) {
    const max = options.poolSize ?? 10;
    const { onError } = options;
    this.pool = openPool({ url: options.url, role: 'mosque_api', max, onError });
    this.publicPool = openPool({ url: options.publicUrl, role: 'mosque_public', max, onError });
    this.root = drizzle(this.pool);
    this.publicRoot = drizzle(this.publicPool);
    this.now = options.now ?? (() => new Date());
    this.timed = options.timed ?? ((_door, work) => work());
  }

  private transact<T>(door: string, fn: (db: Tx) => Promise<T>): Promise<T> {
    return this.timed(door, () => this.root.transaction(fn));
  }

  async close(): Promise<void> {
    await Promise.all([this.pool.end(), this.publicPool.end()]);
  }

  async ping(): Promise<void> {
    await Promise.all([this.pool.query('select 1'), this.publicPool.query('select 1')]);
  }

  /** Published information only, through a role that cannot see anything else. */
  publicRead<T>(fn: (db: Tx) => Promise<T>): Promise<T> {
    return this.timed('public', () => this.publicRoot.transaction(fn, { accessMode: 'read only' }));
  }

  /** The signed-in person and their own live grants. */
  withPerson<T>(
    credential: Credential,
    fn: (tx: { db: Tx; actor: Actor; now: Date; grants: Grant[] }) => Promise<T>,
  ): Promise<T> {
    return this.transact('person', async (db) => {
      const now = this.now();
      const actor = await this.authenticate(db, credential, now);
      const grants = await ownGrants(db, actor.personId);
      return fn({ db, actor, now, grants });
    });
  }

  /** Staff work at one mosque. The grant is checked on every call. */
  withSite<T>(
    credential: Credential,
    mosqueId: string,
    permission: Permission,
    fn: (tx: SiteTx) => Promise<T>,
    module?: Module,
  ): Promise<T> {
    return this.transact('site', async (db) => {
      const now = this.now();
      const actor = await this.authenticate(db, credential, now);
      requireStaff(credential, actor);
      const grants = await ownGrants(db, actor.personId, mosqueId);
      const orgId = grants[0]?.orgId;
      if (!orgId) throw new AccessError('forbidden');
      const target: Target = { level: 'mosque', orgId, mosqueId };
      if (!isAllowed(grants, permission, target, now.getTime())) throw new AccessError('forbidden');
      requireStepUp(permission, actor, now);
      await setContext(db, {
        scope: 'staff',
        orgId,
        mosqueId,
        actorId: actor.personId,
        purpose: permission,
        now,
      });
      if (READ_ONLY.has(permission)) {
        await db.execute(sql`set transaction read only`);
      } else {
        // Hold the site and the grant until this commits. A suspension or a revocation
        // already under way finishes first and stops us; a later one waits for us.
        await holdSite(db, mosqueId, permission === 'site:profile');
        // Someone changing access takes their own grant fully, so two requests to end it wait.
        const held = await ownGrants(
          db,
          actor.personId,
          mosqueId,
          permission === 'site:grants' ? 'update' : 'share',
        );
        if (!isAllowed(held, permission, target, now.getTime())) throw new AccessError('forbidden');
      }
      await requireOpenSite(db, mosqueId, READ_ONLY.has(permission));
      if (module) await requireModule(db, mosqueId, module);
      return fn(this.siteTx(db, { orgId, mosqueId, actor, now, credential }));
    });
  }

  /** A member acting for themselves at one listed mosque. No staff rights. */
  withSelf<T>(
    credential: Credential,
    mosqueId: string,
    module: Module,
    fn: (tx: SiteTx) => Promise<T>,
  ): Promise<T> {
    return this.transact('self', async (db) => {
      const now = this.now();
      const actor = await this.authenticate(db, credential, now);
      await setContext(db, { scope: 'enter', mosqueId, actorId: actor.personId });
      const [found] = await db
        .select({ orgId: mosque.orgId })
        .from(mosque)
        .where(eq(mosque.id, mosqueId));
      if (!found) throw new AccessError('forbidden');
      await setContext(db, {
        scope: 'self',
        orgId: found.orgId,
        mosqueId,
        actorId: actor.personId,
        now,
      });
      await holdSite(db, mosqueId, false);
      await requireOpenSite(db, mosqueId, false);
      await requireModule(db, mosqueId, module);
      return fn(this.siteTx(db, { orgId: found.orgId, mosqueId, actor, now, credential }));
    });
  }

  /** Operator policy work. Site records stay closed. */
  withOperator<T>(
    credential: Credential,
    orgId: string,
    permission: Permission,
    fn: (tx: WideTx & { orgId: string }) => Promise<T>,
  ): Promise<T> {
    return this.transact('operator', async (db) => {
      const now = this.now();
      const actor = await this.authenticate(db, credential, now);
      requireStaff(credential, actor);
      const grants = await ownGrants(db, actor.personId);
      if (!isAllowed(grants, permission, { level: 'operator', orgId }, now.getTime())) {
        throw new AccessError('forbidden');
      }
      requireStepUp(permission, actor, now);
      await setContext(db, { scope: 'operator', orgId, actorId: actor.personId });
      // As at a site: a suspension or a removal already under way finishes first and stops us.
      const [org] = await db
        .select({ status: organisation.status })
        .from(organisation)
        .where(eq(organisation.id, orgId))
        .for('share');
      if (org?.status === 'suspended') throw new AccessError('suspended');
      const held = await ownGrants(db, actor.personId, undefined, 'share');
      if (!isAllowed(held, permission, { level: 'operator', orgId }, now.getTime()))
        throw new AccessError('forbidden');
      return fn({
        db,
        actor,
        now,
        orgId,
        audit: auditor(db, { orgId, mosqueId: null, actor, now, credential }),
      });
    });
  }

  /** Network registry work: status and listings, never site records. */
  withNetwork<T>(
    credential: Credential,
    permission: Permission,
    fn: (tx: WideTx) => Promise<T>,
  ): Promise<T> {
    return this.transact('network', async (db) => {
      const now = this.now();
      const actor = await this.authenticate(db, credential, now);
      requireStaff(credential, actor);
      const grants = await ownGrants(db, actor.personId);
      if (!isAllowed(grants, permission, { level: 'network' }, now.getTime()))
        throw new AccessError('forbidden');
      requireStepUp(permission, actor, now);
      await setContext(db, { scope: 'network', actorId: actor.personId });
      const held = await ownGrants(db, actor.personId, undefined, 'share');
      if (!isAllowed(held, permission, { level: 'network' }, now.getTime()))
        throw new AccessError('forbidden');
      return fn({
        db,
        actor,
        now,
        audit: auditor(db, { orgId: null, mosqueId: null, actor, now, credential }),
      });
    });
  }

  /** Sign-in only. `credential` is the exact row key the caller may touch. */
  withLogin<T>(
    context: { credential: string; actorId?: string; invitationHash?: string | null },
    fn: (db: Tx) => Promise<T>,
  ): Promise<T> {
    return this.transact('login', async (db) => {
      await setContext(db, { scope: 'login', ...context });
      return fn(db);
    });
  }

  /** The link in a message. It opens the one choice it was made for, without signing in. */
  withStopLink<T>(token: string, fn: (tx: { db: Tx; now: Date }) => Promise<T>): Promise<T> {
    return this.transact('stop', async (db) => {
      await setContext(db, { scope: 'stop', credential: token });
      return fn({ db, now: this.now() });
    });
  }

  /**
   * Somebody who asks for private help, without signing in. The fingerprint of their reference
   * opens that one request and nothing else.
   */
  withHelp<T>(mosqueId: string, referenceHash: string, fn: (tx: HelpTx) => Promise<T>): Promise<T> {
    return this.transact('help', async (db) => {
      const now = this.now();
      await setContext(db, { scope: 'enter', mosqueId });
      const [found] = await db
        .select({ orgId: mosque.orgId })
        .from(mosque)
        .where(eq(mosque.id, mosqueId));
      // Nobody is signed in here, so the reason can only be the mosque itself.
      if (!found) throw new AccessError('suspended');
      const { orgId } = found;
      await setContext(db, { scope: 'help', credential: referenceHash, orgId, mosqueId, now });
      await holdSite(db, mosqueId, false);
      await requireOpenSite(db, mosqueId, false);
      await requireModule(db, mosqueId, 'care');
      const emit = emitter(db, { orgId, mosqueId, now });
      return fn({ db, orgId, mosqueId, now, emit });
    });
  }

  /**
   * Somebody who gives, without signing in. The fingerprint of their reference opens that one gift
   * and nothing else. Looking it up works while the mosque is suspended or giving is switched off,
   * because the money has already moved.
   */
  withGift<T>(
    mosqueId: string,
    referenceHash: string,
    fn: (tx: GiftTx) => Promise<T>,
    o: { reading?: boolean } = {},
  ): Promise<T> {
    return this.transact('gift', async (db) => {
      const now = this.now();
      await setContext(db, { scope: 'gift_enter', mosqueId });
      const [found] = await db
        .select({ orgId: mosque.orgId })
        .from(mosque)
        .where(eq(mosque.id, mosqueId));
      if (!found) throw new AccessError('suspended');
      const { orgId } = found;
      await setContext(db, { scope: 'gift', credential: referenceHash, orgId, mosqueId, now });
      if (o.reading) await db.execute(sql`set transaction read only`);
      else {
        await holdSite(db, mosqueId, false);
        await requireOpenSite(db, mosqueId, false);
        await requireModule(db, mosqueId, 'finance');
      }
      return fn({ db, orgId, mosqueId, now });
    });
  }

  /**
   * A signed message from the payment company. The account in its address says which mosque it is
   * for. It is taken in while a mosque is suspended as well: refunds and deposits do not stop.
   * Null when no mosque has ever had this account approved.
   */
  withProvider<T>(
    account: string,
    test: boolean,
    fn: (tx: ProviderTx) => Promise<T>,
  ): Promise<T | null> {
    return this.transact('provider', async (db) => {
      const now = this.now();
      await setContext(db, { scope: 'provider', credential: account });
      const [found] = await db
        .select({ orgId: recipient.orgId, mosqueId: recipient.mosqueId })
        .from(recipient)
        .where(and(eq(recipient.providerAccount, account), eq(recipient.test, test)))
        .limit(1);
      if (!found) return null;
      await setContext(db, { scope: 'provider', credential: account, ...found, now });
      return fn({ db, ...found, now, emit: emitter(db, { ...found, now }) });
    });
  }

  private async authenticate(db: Tx, credential: Credential, now: Date): Promise<Actor> {
    if (!credential.token) throw new AccessError('unauthenticated');
    const hash = sha256(credential.token);
    await setContext(db, { scope: 'session', credential: hash });
    const [row] = await db.select().from(session).where(eq(session.tokenHash, hash));
    if (
      !row ||
      row.revokedAt ||
      row.host !== credential.host ||
      row.idleExpiresAt <= now ||
      row.absoluteExpiresAt <= now
    ) {
      throw new AccessError('unauthenticated');
    }
    await setContext(db, { scope: 'session', credential: hash, actorId: row.personId, now });
    const [who] = await db.select().from(person).where(eq(person.id, row.personId));
    if (!who || who.disabledAt) throw new AccessError('unauthenticated');
    // Extend the idle limit at most once a minute to avoid a write per request.
    if (row.idleExpiresAt.getTime() - now.getTime() < IDLE_MS - 60_000) {
      await db
        .update(session)
        .set({ idleExpiresAt: new Date(now.getTime() + IDLE_MS) })
        .where(eq(session.tokenHash, hash));
    }
    return {
      personId: who.id,
      displayName: who.displayName,
      mfa: row.mfa,
      authenticatedAt: row.authenticatedAt,
    };
  }

  private siteTx(
    db: Tx,
    c: { orgId: string; mosqueId: string; actor: Actor; now: Date; credential: Credential },
  ): SiteTx {
    const { orgId, mosqueId, actor, now } = c;
    return {
      db,
      orgId,
      mosqueId,
      actor,
      now,
      audit: auditor(db, c),
      emit: emitter(db, c),
    };
  }
}

const emitter =
  (db: Tx, { orgId, mosqueId, now }: { orgId: string; mosqueId: string; now: Date }) =>
  async (event: OutboxEvent) => {
    await db.insert(outbox).values({ orgId, mosqueId, ...event, createdAt: now });
  };

interface Context {
  scope: string;
  credential?: string;
  orgId?: string;
  mosqueId?: string;
  actorId?: string;
  invitationHash?: string | null;
  /** The permission this work was opened with. Tables about people check it as well. */
  purpose?: Permission;
  /** The moment of the request. Without it, access that ends on a date is closed. */
  now?: Date;
}

/** Replace the whole context. Unset values are cleared, never left from before. */
export async function setContext(db: Tx, c: Context): Promise<void> {
  await db.execute(sql`select
    set_config('app.scope', ${c.scope}, true),
    set_config('app.credential', ${c.credential ?? ''}, true),
    set_config('app.org_id', ${c.orgId ?? ''}, true),
    set_config('app.mosque_id', ${c.mosqueId ?? ''}, true),
    set_config('app.actor_id', ${c.actorId ?? ''}, true),
    set_config('app.invitation', ${c.invitationHash ?? ''}, true),
    set_config('app.purpose', ${c.purpose ?? ''}, true),
    set_config('app.time', ${c.now?.toISOString() ?? ''}, true)`);
}

async function ownGrants(
  db: Tx,
  personId: string,
  mosqueId?: string,
  hold?: 'share' | 'update',
): Promise<Grant[]> {
  const query = db
    .select({
      role: roleGrant.role,
      orgId: roleGrant.orgId,
      mosqueId: roleGrant.mosqueId,
      expiresAt: roleGrant.expiresAt,
      revokedAt: roleGrant.revokedAt,
    })
    .from(roleGrant)
    .where(
      and(
        eq(roleGrant.personId, personId),
        isNull(roleGrant.revokedAt),
        mosqueId ? eq(roleGrant.mosqueId, mosqueId) : undefined,
      ),
    );
  const rows = hold ? await query.for(hold) : await query;
  return rows.map((r) => ({
    role: r.role as Role,
    orgId: r.orgId,
    mosqueId: r.mosqueId,
    expiresAt: r.expiresAt.getTime(),
    revokedAt: r.revokedAt?.getTime() ?? null,
  }));
}

function requireStaff(credential: Credential, actor: Actor) {
  if (credential.host !== 'staff') throw new AccessError('forbidden');
  if (!actor.mfa) throw new AccessError('mfa_required');
}

function requireStepUp(permission: Permission, actor: Actor, now: Date) {
  if (
    STEP_UP_PERMISSIONS.has(permission) &&
    now.getTime() - actor.authenticatedAt.getTime() > STEP_UP_MS
  ) {
    throw new AccessError('step_up_required');
  }
}

/** Suspending a site takes the opposite lock, so the two can never overlap. */
async function holdSite(db: Tx, mosqueId: string, editing: boolean) {
  await db
    .select({ id: mosque.id })
    .from(mosque)
    .where(eq(mosque.id, mosqueId))
    .for(editing ? 'no key update' : 'share');
}

export async function requireOpenSite(db: Tx, mosqueId: string, readOnly: boolean) {
  const [row] = await db
    .select({ site: mosque.status, org: organisation.status })
    .from(mosque)
    .innerJoin(organisation, eq(organisation.id, mosque.orgId))
    .where(eq(mosque.id, mosqueId));
  if (!row) throw new AccessError('forbidden');
  if (!readOnly && (row.site === 'suspended' || row.org === 'suspended'))
    throw new AccessError('suspended');
}

export async function requireModule(db: Tx, mosqueId: string, module: Module) {
  const [row] = await db
    .select({ enabled: moduleState.enabled })
    .from(moduleState)
    .where(and(eq(moduleState.mosqueId, mosqueId), eq(moduleState.module, module)));
  if (!row?.enabled) throw new AccessError('module_disabled');
}

function auditor(
  db: Tx,
  c: {
    orgId: string | null;
    mosqueId: string | null;
    actor: Actor;
    now: Date;
    credential: Credential;
  },
) {
  return async (action: AuditAction, subject: string, detail: Record<string, unknown> = {}) => {
    await db.insert(audit).values({
      orgId: c.orgId,
      mosqueId: c.mosqueId,
      actorId: c.actor.personId,
      action,
      subject,
      detail,
      requestId: c.credential.requestId ?? null,
      at: c.now,
    });
  };
}

export type IdempotentResult<T> = { status: number; body: T; replayed: boolean };

export class IdempotencyConflict extends Error {
  constructor() {
    super('This idempotency key was already used for a different request.');
    this.name = 'IdempotencyConflict';
  }
}

/**
 * Run a write once per key. The stored answer commits with the write, so after a
 * timeout the same request returns the original result instead of acting again.
 */
export async function once<T>(
  tx: SiteTx,
  request: { key: string; route: string; body: unknown },
  run: () => Promise<{ status: number; body: T }>,
): Promise<IdempotentResult<T>> {
  const requestHash = sha256(JSON.stringify([request.route, request.body]));
  const where = and(
    eq(idempotencyKey.mosqueId, tx.mosqueId),
    eq(idempotencyKey.actorId, tx.actor.personId),
    eq(idempotencyKey.key, request.key),
  );
  // A concurrent twin waits here until the first one commits or rolls back.
  const claimed = await tx.db
    .insert(idempotencyKey)
    .values({
      orgId: tx.orgId,
      mosqueId: tx.mosqueId,
      actorId: tx.actor.personId,
      key: request.key,
      route: request.route,
      requestHash,
      createdAt: tx.now,
    })
    .onConflictDoNothing()
    .returning({ key: idempotencyKey.key });
  if (claimed.length === 0) {
    const [previous] = await tx.db.select().from(idempotencyKey).where(where);
    if (!previous || previous.requestHash !== requestHash || previous.status === null)
      throw new IdempotencyConflict();
    return { status: previous.status, body: previous.response as T, replayed: true };
  }
  const result = await run();
  await tx.db
    .update(idempotencyKey)
    .set({ status: result.status, response: result.body })
    .where(where);
  return { ...result, replayed: false };
}
