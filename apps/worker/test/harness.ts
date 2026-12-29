import { randomUUID } from 'node:crypto';
import {
  createTestDatabase,
  IDS,
  insertGrant,
  insertNetwork,
  insertPerson,
  siteOf,
} from '@mosque/db/testing';
import type { Role } from '@mosque/domain';
import { mustResolve, ordinaryInput } from '@mosque/domain/testing';
import { pino } from 'pino';
import { readConfig } from '../src/config.js';
import type { Email, Mailer, SendResult } from '../src/mail.js';
import type { Pusher, PushResult } from '../src/push.js';
import { Worker } from '../src/worker.js';

export { IDS };
type SiteKey = 'a1' | 'a2' | 'b1';

export async function startWorld(at: Date, payments: Record<string, string> = {}) {
  const t = await createTestDatabase();
  await insertNetwork(t.admin);
  let clock = at;
  const logs: string[] = [];
  const outgoing: (Email & { key: string })[] = [];
  /** What the mail server does next. Replace it to make trouble. */
  const post: { send: (email: Email) => SendResult | Promise<SendResult> } = {
    send: () => 'sent',
  };
  const mailer: Mailer = {
    async send(email, key) {
      outgoing.push({ ...email, key });
      return post.send(email);
    },
    close: () => undefined,
  };
  const pushed: { endpoint: string; title: string; path: string; seconds: number }[] = [];
  const phone: { send: (endpoint: string) => PushResult } = { send: () => 'sent' };
  const pusher: Pusher = {
    send({ endpoint }, body, seconds) {
      pushed.push({ endpoint, ...body, seconds });
      return Promise.resolve(phone.send(endpoint));
    },
  };
  const make = () =>
    new Worker({
      config: readConfig({
        NODE_ENV: 'test',
        DATABASE_WORKER_URL: t.url('mosque_worker'),
        STAFF_ORIGIN: 'http://staff.localhost:3000',
        PUBLIC_ORIGIN: 'http://localhost:3000',
        SMTP_URL: 'smtp://127.0.0.1:1',
        MAIL_FROM: 'Example <no-reply@example.org>',
        WORKER_PORT: '0',
        ...payments,
      }),
      log: pino({ level: 'info', base: null }, { write: (l: string) => void logs.push(l) }),
      mailer,
      pusher,
      now: () => clock,
    });
  const worker = make();
  await worker.boss.start();

  const person = async (name: string, grants: [Role, SiteKey][]) => {
    const id = await insertPerson(t.admin, name, `Person ${name}`);
    const until = new Date(clock.getTime() + 90 * 86_400_000);
    for (const [role, site] of grants)
      await insertGrant(t.admin, id, role, siteOf(site), until, clock);
    return id;
  };

  return {
    t,
    worker,
    make,
    logs,
    outgoing,
    post,
    pushed,
    phone,
    person,
    now: () => clock,
    setNow: (d: Date) => {
      clock = d;
    },
    async draft(site: SiteKey, author: string, date = '2027-07-09'): Promise<string> {
      const { orgId, mosqueId } = siteOf(site);
      await t.admin.query(
        `insert into worship.day_head (org_id, mosque_id, local_date, revision, status) values ($1,$2,$3,0,'empty') on conflict do nothing`,
        [orgId, mosqueId, date],
      );
      const { rows } = await t.admin.query<{ id: string }>(
        `insert into worship.draft (org_id, mosque_id, local_date, action, author_id, base_revision, day, issues, source_reference, created_at)
         values ($1,$2,$3,'publish',$4,0,$5,'[]','Test',$6) returning id`,
        [orgId, mosqueId, date, author, mustResolve(ordinaryInput(date)), clock],
      );
      return rows[0]?.id ?? '';
    },
    async event(site: SiteKey, topic: string, payload: object): Promise<string> {
      const { orgId, mosqueId } = siteOf(site);
      const { rows } = await t.admin.query<{ id: string }>(
        `insert into ops.outbox (org_id, mosque_id, topic, payload, created_at) values ($1,$2,$3,$4,$5) returning id`,
        [orgId, mosqueId, topic, payload, clock],
      );
      return rows[0]?.id ?? randomUUID();
    },
    async deliveries() {
      const { rows } = await t.admin.query<{
        status: string;
        reason: string | null;
        attempts: number;
        person_id: string;
        mosque_id: string;
      }>(`select status, reason, attempts, person_id, mosque_id from ops.delivery order by id`);
      return rows;
    },
    async jobs() {
      const { rows } = await t.admin.query<{ id: string; data: unknown; state: string }>(
        `select id, data, state from jobs.job where name = 'site-event' order by id`,
      );
      return rows;
    },
    async stop() {
      await worker.boss.stop({ graceful: false });
      await worker.database.close();
      await t.drop();
    },
  };
}
export type World = Awaited<ReturnType<typeof startWorld>>;
