import { and, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { openPool } from './pool.js';
import type { DeliveryStatus } from './schema/ops.js';
import { delivery, idempotencyKey, outbox } from './schema/ops.js';
import { request } from './schema/care.js';
import { child, introduction } from './schema/education.js';
import { appointment, loan } from './schema/facilities.js';
import { declaration, event as moneyEvent, gift, recipient } from './schema/finance.js';
import { helper, registration } from './schema/participation.js';
import {
  invitation,
  loginAttempt,
  moduleState,
  mosque,
  organisation,
  session,
} from './schema/registry.js';
import { requireOpenSite, setContext, type Module, type Tx } from './scoped-tx.js';

export interface WaitingEvent {
  id: string;
  topic: string;
}

/** What a job receives: one open site, and the event that caused it when there is one. */
export interface JobTx {
  db: Tx;
  orgId: string;
  mosqueId: string;
  now: Date;
}
export interface EventTx extends JobTx {
  event: { id: string; topic: string; payload: unknown };
}
export type { DeliveryStatus };
/** One mosque and one payment account that two people have approved for it, now or in the past. */
export interface MoneySite {
  orgId: string;
  mosqueId: string;
  account: string;
}

export interface WorkerDatabaseOptions {
  url: string;
  poolSize?: number;
  now?: () => Date;
  onError?: (error: Error) => void;
}

const DAY_MS = 86_400_000;

/**
 * Every query in the worker goes through one of these doors. A job never says which mosque it is
 * for: the site comes from the stored event, so a forged job cannot name another one.
 */
export class WorkerDatabase {
  private readonly pool: pg.Pool;
  private readonly root: NodePgDatabase<Record<string, never>>;
  readonly now: () => Date;

  constructor(options: WorkerDatabaseOptions) {
    this.pool = openPool({
      url: options.url,
      role: 'mosque_worker',
      max: options.poolSize ?? 5,
      onError: options.onError,
    });
    this.root = drizzle(this.pool);
    this.now = options.now ?? (() => new Date());
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async ping(): Promise<void> {
    await this.pool.query('select 1');
  }

  /**
   * Hand waiting events over inside one transaction. If `handOver` or the commit fails, every event
   * stays waiting. Two workers never take the same row.
   */
  relay(
    limit: number,
    handOver: (db: Tx, events: WaitingEvent[]) => Promise<void>,
  ): Promise<number> {
    return this.root.transaction(async (db) => {
      await setContext(db, { scope: 'relay' });
      const events = await db
        .select({ id: outbox.id, topic: outbox.topic })
        .from(outbox)
        .where(isNull(outbox.dispatchedAt))
        .orderBy(outbox.id)
        .limit(limit)
        .for('update', { skipLocked: true });
      if (events.length === 0) return 0;
      await handOver(db, events);
      await db
        .update(outbox)
        .set({ dispatchedAt: this.now() })
        .where(
          inArray(
            outbox.id,
            events.map((e) => e.id),
          ),
        );
      return events.length;
    });
  }

  /** How long the oldest event has waited, in milliseconds. */
  async oldestWaiting(): Promise<number> {
    const [row] = await this.root.transaction(async (db) => {
      await setContext(db, { scope: 'relay' });
      return db
        .select({ at: sql<string | null>`min(${outbox.createdAt})` })
        .from(outbox)
        .where(isNull(outbox.dispatchedAt));
    });
    return row?.at ? Math.max(0, this.now().getTime() - new Date(row.at).getTime()) : 0;
  }

  /** Work for one event. Null when the event is gone. Refuses a suspended site. */
  withEvent<T>(eventId: string, fn: (tx: EventTx) => Promise<T>): Promise<T | null> {
    return this.root.transaction(async (db) => {
      await setContext(db, { scope: 'relay' });
      const [event] = await db.select().from(outbox).where(eq(outbox.id, eventId));
      if (!event) return null;
      const { orgId, mosqueId, id, topic, payload } = event;
      await this.enter(db, orgId, mosqueId);
      return fn({ db, orgId, mosqueId, now: this.now(), event: { id, topic, payload } });
    });
  }

  /**
   * Every open site, or every one with one of these services switched on, for a round of checks.
   * Each check then opens its own transaction.
   */
  sites(...services: Module[]): Promise<{ orgId: string; mosqueId: string }[]> {
    return this.root.transaction(async (db) => {
      await setContext(db, { scope: 'relay' });
      return db
        .select({ orgId: mosque.orgId, mosqueId: mosque.id })
        .from(mosque)
        .innerJoin(organisation, eq(organisation.id, mosque.orgId))
        .where(
          and(
            eq(mosque.status, 'listed'),
            eq(organisation.status, 'verified'),
            services.length
              ? sql`exists (select from ${moduleState} where ${moduleState.mosqueId} = ${mosque.id}
                  and ${inArray(moduleState.module, services)} and ${moduleState.enabled})`
              : undefined,
          ),
        )
        .orderBy(mosque.id);
    });
  }

  /** Scheduled work at one site from `sites()`. Refuses a suspended site. */
  withRound<T>(
    site: { orgId: string; mosqueId: string },
    fn: (tx: JobTx) => Promise<T>,
  ): Promise<T> {
    return this.root.transaction(async (db) => {
      await this.enter(db, site.orgId, site.mosqueId);
      return fn({ db, ...site, now: this.now() });
    });
  }

  /** Where an event belongs, before it is known whether that mosque is open. */
  eventSite(
    eventId: string,
  ): Promise<{ orgId: string; mosqueId: string; topic: string } | undefined> {
    return this.root.transaction(async (db) => {
      await setContext(db, { scope: 'relay' });
      const [event] = await db
        .select({ orgId: outbox.orgId, mosqueId: outbox.mosqueId, topic: outbox.topic })
        .from(outbox)
        .where(eq(outbox.id, eventId));
      return event;
    });
  }

  /**
   * Every payment account that was ever approved, in test mode or for real money. An old one still
   * sends refunds and deposits.
   */
  moneySites(test: boolean): Promise<MoneySite[]> {
    return this.root.transaction(async (db) => {
      await setContext(db, { scope: 'relay' });
      return db
        .selectDistinct({
          orgId: recipient.orgId,
          mosqueId: recipient.mosqueId,
          account: recipient.providerAccount,
        })
        .from(recipient)
        .where(and(eq(recipient.result, 'approved'), eq(recipient.test, test)))
        .orderBy(recipient.mosqueId, recipient.providerAccount);
    });
  }

  /**
   * The book of one mosque. It opens while the mosque is suspended or giving is switched off,
   * because refunds and deposits do not stop. Nothing here can send a message or see a donor.
   */
  withMoney<T>(
    site: { orgId: string; mosqueId: string },
    fn: (tx: JobTx) => Promise<T>,
  ): Promise<T> {
    const { orgId, mosqueId } = site;
    return this.root.transaction(async (db) => {
      const now = this.now();
      await setContext(db, { scope: 'money', orgId, mosqueId, now });
      return fn({ db, orgId, mosqueId, now });
    });
  }

  private async enter(db: Tx, orgId: string, mosqueId: string): Promise<void> {
    await setContext(db, { scope: 'job', orgId, mosqueId });
    await requireOpenSite(db, mosqueId, false);
  }

  /** Delete records past their retention time. See docs/privacy/retention.md. */
  cleanUp(): Promise<Record<string, number>> {
    const before = (days: number) => new Date(this.now().getTime() - days * DAY_MS);
    return this.root.transaction(async (db) => {
      await setContext(db, { scope: 'cleanup' });
      const ended = before(1);
      const closed = before(90);
      const gone = {
        sessions: await db
          .delete(session)
          .where(
            or(
              lt(session.idleExpiresAt, ended),
              lt(session.absoluteExpiresAt, ended),
              lt(session.revokedAt, ended),
            ),
          ),
        signIns: await db.delete(loginAttempt).where(lt(loginAttempt.expiresAt, ended)),
        invitations: await db
          .delete(invitation)
          .where(
            or(
              lt(invitation.expiresAt, closed),
              lt(invitation.acceptedAt, closed),
              lt(invitation.cancelledAt, closed),
            ),
          ),
        replays: await db.delete(idempotencyKey).where(lt(idempotencyKey.createdAt, before(2))),
        events: await db.delete(outbox).where(lt(outbox.dispatchedAt, before(30))),
        deliveries: await db.delete(delivery).where(lt(delivery.updatedAt, before(180))),
        bookings: await db.delete(registration).where(lt(registration.until, closed)),
        helpers: await db.delete(helper).where(sql`upper(${helper.during}) < ${closed}`),
        appointments: await db.delete(appointment).where(lt(appointment.until, closed)),
        loans: await db.delete(loan).where(lt(loan.returnedAt, closed)),
        introductions: await db.delete(introduction).where(lt(introduction.expiresAt, ended)),
        // Links, places in a class, attendance and notes go with the child.
        children: await db.delete(child).where(lt(child.leftAt, before(365))),
        // The number, calls, notes, decisions and reviews go with the request.
        requests: await db.delete(request).where(
          or(
            lt(request.closedAt, before(365)),
            lt(request.withdrawnAt, before(28)),
            // Nobody ever took it up, and the lead was told every day.
            and(eq(request.stage, 'waiting'), lt(request.callBy, before(365))),
          ),
        ),
        // Never paid, so there is nothing in the book. Its declaration goes with it.
        gifts: await db
          .delete(gift)
          .where(and(ne(gift.status, 'paid'), lt(gift.createdAt, before(30)))),
        // The database keeps every one that a claim still needs.
        declarations: await db.delete(declaration).where(lt(declaration.givenAt, before(5 * 366))),
        moneyEvents: await db
          .delete(moneyEvent)
          .where(
            and(
              inArray(moneyEvent.state, ['done', 'explained']),
              lt(moneyEvent.receivedAt, before(400)),
            ),
          ),
      };
      return Object.fromEntries(Object.entries(gone).map(([k, r]) => [k, r.rowCount ?? 0]));
    });
  }
}

/**
 * Claim one message before it is sent, so the claim survives a crash. Returns true when this
 * caller must send it. A claim that was never settled means an earlier try stopped part-way:
 * nobody can tell whether that message left, so it is marked `unknown` and never sent again.
 */
export async function claimDelivery(
  tx: JobTx,
  message: { key: string; topic: string; personId: string; channel?: 'email' | 'push' },
  skip: string | null,
): Promise<boolean> {
  const at = { orgId: tx.orgId, mosqueId: tx.mosqueId };
  const status = skip ? ('skipped' as const) : ('sending' as const);
  const [claimed] = await tx.db
    .insert(delivery)
    .values({
      ...at,
      dedupeKey: message.key,
      channel: message.channel ?? 'email',
      topic: message.topic,
      personId: message.personId,
      status,
      reason: skip,
      attempts: skip ? 0 : 1,
      updatedAt: tx.now,
    })
    .onConflictDoUpdate({
      target: [delivery.mosqueId, delivery.dedupeKey],
      set: {
        status,
        reason: skip,
        attempts: sql`${delivery.attempts} + ${skip ? 0 : 1}`,
        updatedAt: tx.now,
      },
      setWhere: sql`${delivery.status} = 'failed' and ${delivery.reason} = 'temporary'`,
    })
    .returning({ id: delivery.id });
  if (claimed) return status === 'sending';
  await tx.db
    .update(delivery)
    .set({ status: 'unknown', reason: 'interrupted', updatedAt: tx.now })
    .where(
      and(
        eq(delivery.mosqueId, tx.mosqueId),
        eq(delivery.dedupeKey, message.key),
        eq(delivery.status, 'sending'),
      ),
    );
  return false;
}

export async function settleDelivery(
  tx: JobTx,
  key: string,
  result: { status: 'sent' | 'failed' | 'unknown'; reason: string | null },
): Promise<void> {
  // The slower of two workers may arrive after the other marked it unknown. A known result wins.
  const open: DeliveryStatus[] = result.status === 'sent' ? ['sending', 'unknown'] : ['sending'];
  await tx.db
    .update(delivery)
    .set({ ...result, updatedAt: tx.now })
    .where(
      and(
        eq(delivery.mosqueId, tx.mosqueId),
        eq(delivery.dedupeKey, key),
        inArray(delivery.status, open),
      ),
    );
}
