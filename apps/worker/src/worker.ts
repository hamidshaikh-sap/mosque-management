import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  AccessError,
  ROUNDS,
  ruleOf,
  WorkerDatabase,
  type EventTx,
  type JobTx,
  type Module,
} from '@mosque/db';
import { Payments, PaymentsUnavailable } from '@mosque/payments';
import { Telemetry } from '@mosque/telemetry';
import { SIGNED_WAIT_DAYS } from '@mosque/domain';
import { sql } from 'drizzle-orm';
import { fromDrizzle, PgBoss } from 'pg-boss';
import type { Logger } from 'pino';
import { z } from 'zod';
import {
  callsOverdue,
  helpAsked,
  helpAssigned,
  helpReviewAsked,
  nobodyArranges,
  nobodyReviews,
  reviewsOverdue,
} from './care.js';
import { communityRound, shiftGap } from './community.js';
import type { Config } from './config.js';
import { deliver, TryAgain, type Door, type Plan, type Tally } from './deliver.js';
import type { Mailer } from './mail.js';
import { Money, moneyToCheck, moneyToExplain } from './money.js';
import type { Pusher } from './push.js';
import { draftRejected, draftSubmitted, timetableRunningOut } from './timetable.js';

/** A job names a stored event and nothing else. The site always comes from that event. */
const Job = z.strictObject({ event: z.uuid() });

type Handler = (tx: EventTx, staffOrigin: string) => Promise<Plan | null>;
/** Events with work to do. Others are marked as handed over and make no job. */
const HANDLERS: Partial<Record<string, Handler>> = {
  'draft.submitted': draftSubmitted,
  'draft.rejected': draftRejected,
  'shift.gap': shiftGap,
  'help.asked': helpAsked,
  'help.assigned': helpAssigned,
  'help.review_asked': helpReviewAsked,
};

type Check = (tx: JobTx, staffOrigin: string) => Promise<Plan | null>;
/** Looked at every hour. Each names the thing that is late and never sends the same twice. */
const CHECKS: { find: Check; services: Module[] }[] = [
  { find: timetableRunningOut, services: [] },
  { find: callsOverdue, services: ['care'] },
  { find: reviewsOverdue, services: ['care'] },
  { find: nobodyArranges, services: ['care'] },
  { find: nobodyReviews, services: ['care'] },
  // Refunds, deposits and claims go on after giving is switched off.
  { find: moneyToCheck, services: [] },
  { find: moneyToExplain, services: [] },
];
/** Money moves while giving is off or a mosque is suspended, so these use a door of their own. */
const MONEY_TOPICS = ['money.arrived', 'money.changed'];

const RELAY_EVERY_MS = 1000;
const RELAY_BATCH = 100;
/** A relay that has not finished a round for this long means the worker needs a restart. */
const STALE_MS = 60_000;

export interface WorkerParts {
  config: Config;
  log: Logger;
  mailer: Mailer;
  /** Null when browser messages are not set up. */
  pusher?: Pusher | null;
  now?: () => Date;
  telemetry?: Telemetry;
}

export class Worker {
  readonly database: WorkerDatabase;
  readonly boss: PgBoss;
  readonly money: Money;
  private readonly payments: Payments;
  private readonly server: Server;
  private readonly telemetry: Telemetry;
  private stopping = false;
  private looping: Promise<void> = Promise.resolve();
  private wake: () => void = () => undefined;
  private relayedAt = 0;

  constructor(private readonly parts: WorkerParts) {
    const { config, log } = parts;
    const url = config.DATABASE_WORKER_URL;
    this.telemetry = parts.telemetry ?? new Telemetry('worker', { traceShare: 0 });
    this.telemetry.watch(
      'event.oldest_waiting',
      async () => (await this.database.oldestWaiting()) / 1000,
    );
    this.database = new WorkerDatabase({
      url,
      onError: (e) => log.warn({ error: e.name }, 'database connection lost'),
      ...(parts.now ? { now: parts.now } : {}),
    });
    this.payments = new Payments(config);
    this.money = new Money({
      database: this.database,
      payments: this.payments,
      now: parts.now ?? (() => new Date()),
      settled: (outcome) => this.telemetry.count('money.settled', { outcome }),
      trouble: ({ mosqueId }, what, error) =>
        log.error(
          {
            mosqueId,
            what,
            error: nameOf(error),
            ...(error instanceof PaymentsUnavailable
              ? { code: error.code, providerRequest: error.requestId }
              : { rule: ruleOf(error) }),
          },
          'money needs another try or a person',
        ),
    });
    // The owner role creates the job tables when it migrates. This role only uses them.
    this.boss = new PgBoss({
      connectionString: url,
      schema: 'jobs',
      migrate: false,
      createSchema: false,
      reindex: false,
      max: 4,
    });
    this.boss.on('error', (e) => log.warn({ error: e.name }, 'job queue error'));
    this.server = createServer((request, response) => {
      const check = request.url === '/healthz' ? Promise.resolve(true) : this.ready();
      void check.then((ok) => {
        response.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ ok }));
      });
    });
  }

  async start(): Promise<void> {
    const { config, log } = this.parts;
    // Also refuses a database login that could see past the row rules.
    await this.database.ping();
    await this.boss.start();
    await this.boss.work<unknown>('site-event', { pollingIntervalSeconds: 1 }, async (jobs) => {
      for (const job of jobs) await this.run('site-event', () => this.handle(job.data));
    });
    await this.boss.work('maintenance', { pollingIntervalSeconds: 10 }, async () => {
      await this.run('maintenance', () => this.round());
    });
    await this.boss.schedule('maintenance', '17 * * * *', null, { tz: 'Europe/London' });
    await this.boss.work(ROUNDS, { pollingIntervalSeconds: 5 }, async () => {
      await this.run(ROUNDS, () => this.communityRounds());
      await this.run(ROUNDS, () => this.moneyRounds());
    });
    await this.boss.schedule(ROUNDS, '* * * * *', null, { tz: 'Europe/London' });
    this.looping = this.loop();
    await new Promise<void>((done) =>
      this.server.listen(config.WORKER_PORT, config.WORKER_HOST, done),
    );
    log.info({ port: this.port }, 'worker started');
  }

  get port(): number {
    return (this.server.address() as AddressInfo | null)?.port ?? 0;
  }

  /** Finish the messages already under way, then let go of the database. */
  async stop(): Promise<void> {
    this.stopping = true;
    this.wake();
    await this.looping;
    await this.boss.stop({ graceful: true, timeout: 25_000 });
    await new Promise<void>((done) => this.server.close(() => done()));
    // Send the last measurements while the database can still answer.
    await this.telemetry.stop();
    await this.database.close();
    this.parts.mailer.close();
  }

  private async ready(): Promise<boolean> {
    if (Date.now() - this.relayedAt > STALE_MS) return false;
    return this.database.ping().then(
      () => true,
      () => false,
    );
  }

  private async loop(): Promise<void> {
    while (!this.stopping) {
      let moved = 0;
      try {
        moved = await this.relay();
        this.relayedAt = Date.now();
      } catch (error) {
        this.parts.log.warn({ error: nameOf(error) }, 'could not hand events over');
      }
      if (moved < RELAY_BATCH && !this.stopping)
        await new Promise<void>((done) => {
          this.wake = done;
          setTimeout(done, RELAY_EVERY_MS);
        });
    }
  }

  /** One transaction makes the jobs and marks the events, so neither can happen alone. */
  relay(): Promise<number> {
    return this.database.relay(RELAY_BATCH, async (db, events) => {
      const jobs = events
        .filter((e) => HANDLERS[e.topic] ?? MONEY_TOPICS.includes(e.topic))
        // The job takes the event's own number, so one event can never become two jobs.
        .map((e) => ({ id: e.id, data: { event: e.id } }));
      if (jobs.length > 0) await this.boss.insert('site-event', jobs, { db: fromDrizzle(db, sql) });
    });
  }

  /** Carry out one event. */
  async handle(data: unknown): Promise<unknown> {
    const job = Job.safeParse(data);
    if (!job.success) return { skipped: 'not_a_job' };
    const id = job.data.event;
    const at = await this.database.eventSite(id);
    if (at && MONEY_TOPICS.includes(at.topic)) {
      const ours = await this.moneySites();
      return ours.some((s) => s.mosqueId === at.mosqueId)
        ? this.moneyAt(at)
        : { skipped: 'nothing_to_do' };
    }
    const plan = await this.database.withEvent(id, async (tx) => {
      const handler = HANDLERS[tx.event.topic];
      return handler ? handler(tx, this.parts.config.STAFF_ORIGIN) : null;
    });
    if (!plan) return { skipped: 'nothing_to_do' };
    return this.send((fn) => this.database.withEvent(id, fn), plan);
  }

  private send(door: Door, plan: Plan): Promise<Tally> {
    return deliver(door, this.parts.mailer, plan, (outcome) =>
      this.telemetry.count('message.settled', { topic: plan.topic, outcome }),
    );
  }

  /** Hourly: clear old records, then look for what is late or about to run out. */
  async round(): Promise<unknown> {
    const removed = await this.database.cleanUp();
    const money = await this.catchUp();
    let waiting = 0;
    let failed = money.failed;
    for (const { find, services } of CHECKS)
      for (const site of await this.database.sites(...services)) {
        try {
          const plan = await this.database.withRound(site, (tx) =>
            find(tx, this.parts.config.STAFF_ORIGIN),
          );
          if (!plan) continue;
          if (find === timetableRunningOut) this.telemetry.count('timetable.gap');
          await this.send((fn) => this.database.withRound(site, fn), plan);
        } catch (error) {
          // One site's trouble must not hide a gap at the next one.
          if (error instanceof TryAgain) waiting += error.waiting;
          else if (!isClosed(error)) {
            failed += 1;
            this.parts.log.error({ mosqueId: site.mosqueId, error: nameOf(error) }, 'check failed');
          }
        }
      }
    if (waiting > 0) throw new TryAgain(waiting);
    return { removed, failed, foundPayments: money.found };
  }

  /** Every minute: free places go to the next person, and messages that are due go out. */
  async communityRounds(): Promise<Record<string, number>> {
    const total: Record<string, number> = { failed: 0 };
    for (const site of await this.database.sites('community', 'operations')) {
      if (this.stopping) break;
      try {
        const result = await communityRound(
          {
            database: this.database,
            mailer: this.parts.mailer,
            pusher: this.parts.pusher ?? null,
            publicOrigin: this.parts.config.PUBLIC_ORIGIN,
            settled: (topic, outcome) =>
              this.telemetry.count('message.settled', { topic, outcome }),
          },
          site,
        );
        for (const [k, n] of Object.entries(result)) total[k] = (total[k] ?? 0) + n;
      } catch (error) {
        // One site's trouble must not stop the others. The next minute tries again.
        if (isClosed(error)) continue;
        total.failed = (total.failed ?? 0) + 1;
        this.parts.log.error({ mosqueId: site.mosqueId, error: nameOf(error) }, 'round failed');
      }
    }
    return total;
  }

  /** The other mode has other keys, and nothing of it may enter the book now. */
  private moneySites() {
    return this.database.moneySites(this.payments.test);
  }

  /** Every minute: what waits in the book, and payment pages that should not be open. */
  async moneyRounds(): Promise<Record<string, number>> {
    const total: Record<string, number> = {};
    const sites = await this.moneySites();
    for (const mosqueId of new Set(sites.map((s) => s.mosqueId))) {
      const site = sites.find((s) => s.mosqueId === mosqueId);
      if (!site || this.stopping) break;
      try {
        for (const [k, n] of Object.entries(await this.moneyAt(site)))
          total[k] = (total[k] ?? 0) + n;
      } catch (error) {
        total.failed = (total.failed ?? 0) + 1;
        this.parts.log.error({ mosqueId, error: nameOf(error) }, 'money round failed');
      }
    }
    return total;
  }
  private async moneyAt(site: { orgId: string; mosqueId: string }) {
    const open = await this.database.sites('finance');
    const isOn = open.some((s) => s.mosqueId === site.mosqueId);
    // First what has been paid, which needs nobody's answer. Many open pages take a while to close.
    const posted = await this.money.post(site);
    const closed = await this.money.closePages(site, isOn);
    return { ...posted, ...(closed ? { closed } : {}) };
  }

  /**
   * Ask the payment company for the messages of the last days, in case one never arrived. Once a
   * day it looks back as far as the company allows, which also fills the gap after a restore.
   */
  private async catchUp(): Promise<{ found: number; failed: number }> {
    const now = this.parts.now?.() ?? new Date();
    const days = now.getUTCHours() === 3 ? 29 : SIGNED_WAIT_DAYS;
    let found = 0;
    let failed = 0;
    for (const site of await this.moneySites())
      try {
        found += await this.money.catchUp(site, days);
      } catch (error) {
        failed += 1;
        this.parts.log.error(
          { mosqueId: site.mosqueId, error: nameOf(error) },
          'could not ask the payment company',
        );
      }
    return { found, failed };
  }

  private async run(queue: string, work: () => Promise<unknown>): Promise<void> {
    const from = performance.now();
    const line = (outcome: unknown) => ({
      queue,
      outcome,
      durationMs: Math.round(performance.now() - from),
    });
    try {
      const outcome = await this.telemetry.time('job.duration', { queue }, work);
      this.parts.log.info(line(outcome), 'job');
    } catch (error) {
      if (isClosed(error)) {
        this.parts.log.info(line({ skipped: 'suspended' }), 'job');
        return;
      }
      this.parts.log.warn(line({ error: nameOf(error) }), 'job will be tried again');
      // The queue stores what it is given, and database errors can quote a row. Keep the name only.
      throw new Error(nameOf(error));
    }
  }
}

/** A suspended site or a removed one: nothing to send, and nothing to try again. */
const isClosed = (error: unknown) => error instanceof AccessError;
const nameOf = (error: unknown) => (error instanceof Error ? error.name : 'unknown');
