import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
  type Request,
} from '@playwright/test';
import { createApp } from '@mosque/api/app';
import { readConfig } from '@mosque/api/config';
import { WorkerDatabase } from '@mosque/db';
import {
  createTestDatabase,
  enableModule,
  IDS,
  insertCare,
  insertEducation,
  insertEvent,
  insertFacilities,
  insertFinance,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertPublishedDay,
  insertSession,
  insertShift,
  insertSlot,
  siteOf,
  type EventFixture,
} from '@mosque/db/testing';
import { ROLES, type DayInput, type Role } from '@mosque/domain';
import { Payments } from '@mosque/payments';
import { startStandIn } from '@mosque/payments/stand-in';
import { Money } from '@mosque/worker/money';

export { expect, IDS };
export type SiteKey = 'a1' | 'a2' | 'b1';

const SERVER = fileURLToPath(
  new URL('../../apps/web/.next/standalone/apps/web/server.js', import.meta.url),
);
export async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

/** Start the built site as it runs in production. */
export async function startWeb(port: number, apiPort: number, drafts: boolean, more = {}) {
  const child = spawn(process.execPath, [SERVER], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      HOSTNAME: 'localhost',
      PORT: String(port),
      PUBLIC_ORIGIN: `http://localhost:${port}`,
      STAFF_ORIGIN: `http://staff.localhost:${port}`,
      API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`,
      SHOW_DRAFT_TRANSLATIONS: String(drafts),
      ...more,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines: string[] = [];
  child.stdout.on('data', (d: Buffer) => lines.push(d.toString()));
  child.stderr.on('data', (d: Buffer) => lines.push(d.toString()));
  const until = Date.now() + 15_000;
  // Ask by name, not by number: localhost is 127.0.0.1 on some machines and ::1 on others.
  while (!(await fetch(`http://localhost:${port}/manifest.webmanifest`).catch(() => null))) {
    if (child.exitCode !== null || Date.now() > until) {
      child.kill('SIGKILL');
      throw new Error(`The website did not start. ${lines.join('')}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    lines,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await once(child, 'exit');
    },
  };
}

/** A whole network of its own for one test: database, API, website and one shared clock. */
async function startWorld() {
  const t = await createTestDatabase();
  let offset = 0;
  const devices: BrowserContext[] = [];
  const now = () => new Date(Date.now() + offset);
  const [webPort, apiPort] = [await freePort(), await freePort()];
  const publicOrigin = `http://localhost:${webPort}`;
  const staffOrigin = `http://staff.localhost:${webPort}`;
  /** The payment company. Its signed messages come in through the website, as they do in life. */
  const company = await startStandIn({
    accounts: ['acct_Examplea1', 'acct_Exampleb1'],
    notify: `${publicOrigin}/v1/payments/{account}/events`,
    now,
  });
  const config = readConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    PUBLIC_ORIGIN: publicOrigin,
    STAFF_ORIGIN: staffOrigin,
    TRUST_PROXY: '127.0.0.1,::1',
    DATABASE_API_URL: t.url('mosque_api'),
    DATABASE_PUBLIC_URL: t.url('mosque_public'),
    OIDC_ISSUER: 'http://127.0.0.1:1',
    OIDC_CLIENT_ID: 'mosque-network',
    OIDC_MFA_AMR: 'mfa',
    ...company.settings,
  });
  const app = await createApp(config, { now, strictResponses: true });
  const http = app.getHttpServer();
  // The site and the phones read the time from this header, so it must follow the test's clock.
  http.prependListener('request', (_req, res) => res.setHeader('date', now().toUTCString()));
  await app.listen(apiPort, '127.0.0.1');
  await insertNetwork(t.admin, { listed: true });
  const author = await insertPerson(t.admin, 'fixture-author', 'Fixture Author');
  const approver = await insertPerson(t.admin, 'fixture-approver', 'Fixture Approver');
  const web = await startWeb(webPort, apiPort, true);
  const jobs = new WorkerDatabase({ url: t.url('mosque_worker'), now });
  const money = new Money({
    database: jobs,
    payments: new Payments(config),
    now,
    settled: () => undefined,
    trouble: (_site, what, error) => {
      throw new Error(`The book refused ${what}`, { cause: error });
    },
  });
  const find = async (name: string) =>
    (
      await t.admin.query<{ id: string }>(
        'select id from identity.person where display_name = $1',
        [name],
      )
    ).rows[0]?.id ?? '';

  return {
    t,
    web,
    apiPort,
    publicOrigin,
    staffOrigin,
    now,
    setNow(iso: string) {
      offset = Date.parse(iso) - Date.now();
    },
    advance(ms: number) {
      offset += ms;
    },
    publish: (
      site: SiteKey,
      day: DayInput | { withdraw: string },
      options: { sourceExpiresAt?: Date | null } = {},
    ) => insertPublishedDay(t.admin, site, day, { author, approver }, { at: now(), ...options }),
    async notice(
      site: SiteKey,
      n: { title: string; body: string; urgent?: boolean; language?: string; hours?: number },
    ) {
      const { orgId, mosqueId } = siteOf(site);
      const id = randomUUID();
      const until = new Date(now().getTime() + (n.hours ?? 24) * 3_600_000);
      const [language, urgent, at] = [n.language ?? 'en', n.urgent ?? false, now()];
      await t.admin.query(
        `insert into content.notice (id, org_id, mosque_id, urgent, valid_from, valid_until, owner, author_id, created_at)
         values ($1,$2,$3,$4,$5,$6,'Office',$7,$5)`,
        [id, orgId, mosqueId, urgent, at, until, author],
      );
      await t.admin.query(
        `insert into content.notice_text (notice_id, org_id, mosque_id, language, version, title, body, author_id, writers, saved_at)
         values ($1,$2,$3,$4,1,$5,$6,$7,array[$7]::uuid[],$8)`,
        [id, orgId, mosqueId, language, n.title, n.body, author, at],
      );
      await t.admin.query(
        `update content.notice_text set status = 'approved', approved_by = $2, approved_at = $3 where notice_id = $1`,
        [id, approver, at],
      );
      await t.admin.query(
        `insert into pub.notice (notice_id, language, mosque_id, org_id, title, body, urgent, valid_from, valid_until, published_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$8)`,
        [id, language, mosqueId, orgId, n.title, n.body, urgent, at, until],
      );
      return id;
    },
    /** A person with a live staff session. Returns the session token for the cookie. */
    async person(name: string, grants: { role: Role; at?: SiteKey | 'orgA' | 'orgB' }[]) {
      const id = await insertPerson(t.admin, randomUUID(), name);
      for (const g of grants) {
        const where =
          ROLES[g.role] === 'network'
            ? {}
            : g.at === 'orgA' || g.at === 'orgB'
              ? { orgId: IDS[g.at] }
              : siteOf(g.at as SiteKey);
        const until = new Date(now().getTime() + 90 * 86_400_000);
        await insertGrant(t.admin, id, g.role, where, until, now());
      }
      const token = randomUUID();
      await insertSession(t.admin, id, token, { at: now() });
      return token;
    },
    /** Somebody who is here already, on another day. */
    async again(name: string) {
      const token = randomUUID();
      await insertSession(t.admin, await find(name), token, { at: now() });
      return token;
    },
    /** A mosque with events and shifts switched on, as after a recorded decision. */
    community: (site: SiteKey) => enableModule(t.admin, site, 'community', approver),
    /** The same for rooms, equipment, repairs and appointments. */
    operations: (site: SiteKey) => enableModule(t.admin, site, 'operations', approver),
    facilities: (site: SiteKey) => insertFacilities(t.admin, site, author),
    /** The same for classes. */
    education: (site: SiteKey) => enableModule(t.admin, site, 'education', approver),
    /** The same for private help. */
    care: (site: SiteKey) => enableModule(t.admin, site, 'care', approver),
    /** Without these three people the form stays closed. */
    async helpers(site: SiteKey) {
      for (const role of ['care_lead', 'caseworker', 'care_reviewer'] as const) {
        const id = await insertPerson(t.admin, randomUUID(), `Fixture ${role}`);
        const until = new Date(now().getTime() + 90 * 86_400_000);
        await insertGrant(t.admin, id, role, siteOf(site), until, now());
      }
    },
    /** One open request, and one with an answer that waits for a review. */
    cases: async (site: SiteKey, volunteer: string) =>
      insertCare(t.admin, site, { lead: author, volunteer: await find(volunteer) }),
    company,
    /** Giving switched on, with a charity, two funds, a campaign, one gift and its whole way. */
    async finance(
      site: SiteKey,
      who: { treasurer?: string; reviewer?: string; realMoney?: boolean } = {},
    ) {
      await enableModule(t.admin, site, 'finance', approver);
      return insertFinance(t.admin, site, {
        treasurer: who.treasurer ? await find(who.treasurer) : author,
        reviewer: who.reviewer ? await find(who.reviewer) : approver,
        realMoney: who.realMoney,
      });
    },
    giving: (site: SiteKey) => enableModule(t.admin, site, 'finance', approver),
    /** What the worker does within a second after a signed message: it writes the book. */
    settle: (site: SiteKey) => money.post(siteOf(site)),
    /** One class with one child, for people who are here already. */
    async school(site: SiteKey, who: { teacher?: string; guardian: string }) {
      const teacher = who.teacher ? await find(who.teacher) : approver;
      return insertEducation(t.admin, site, {
        lead: author,
        teacher,
        guardian: await find(who.guardian),
      });
    },
    slot: (site: SiteKey, slot: Parameters<typeof insertSlot>[2]) =>
      insertSlot(t.admin, site, slot, author),
    event: (site: SiteKey, event: EventFixture) =>
      insertEvent(t.admin, site, event, { author, approver }),
    shift: (site: SiteKey, shift: Parameters<typeof insertShift>[2]) =>
      insertShift(t.admin, site, shift, author),
    /** Someone who is signed in to the public site. */
    async member(context: BrowserContext, name: string) {
      const token = randomUUID();
      const id = await insertPerson(t.admin, randomUUID(), name);
      await insertSession(t.admin, id, token, { at: now(), host: 'public' });
      await context.addCookies([
        {
          name: '__Host-public',
          value: token,
          // Browsers trust localhost with a secure cookie. The tool that sets it does not.
          url: publicOrigin.replace('http:', 'https:'),
          secure: true,
          httpOnly: true,
          sameSite: 'Lax',
        },
      ]);
      return id;
    },
    /** Closed with this world, so a failure never shows the page of another test. */
    devices,
    async stop() {
      await Promise.all(devices.map((d) => d.close()));
      await web.stop();
      await app.close();
      await company.close();
      await jobs.close();
      await t.drop();
    },
  };
}
export type World = Awaited<ReturnType<typeof startWorld>>;

export const test = base.extend<{ world: World }>({
  // Approved days can never be deleted, so each test gets a new network instead of a cleared one.

  world: async ({}, use) => {
    const world = await startWorld();
    await use(world);
    await world.stop();
  },
  baseURL: async ({ world }, use) => use(world.publicOrigin),
  // A script error, a failed hydration or a blocked resource fails the test it happened in.
  page: async ({ page }, use) => {
    const faults = watch(page);
    await use(page);
    expect(faults).toEqual([]);
  },
});

/** Collects what a visitor would never see but a developer should. */
export function watch(page: Page): string[] {
  const faults: string[] = [];
  page.on('pageerror', (e) => faults.push(e.message));
  page.on('console', (m) => {
    // The browser itself reports every unanswered request. Those are the point of some tests.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource'))
      faults.push(m.text());
  });
  return faults;
}

/** Give the page the world's clock, then let both run at normal speed. */
export async function sameClock(world: World, page: Page, iso: string) {
  world.setNow(iso);
  await page.clock.install({ time: world.now() });
  const open = new Set<Request>();
  waiting.set(page, open);
  page.on('request', (r) => open.add(r));
  page.on('requestfinished', (r) => open.delete(r));
  page.on('requestfailed', (r) => open.delete(r));
}
const waiting = new WeakMap<Page, Set<Request>>();

/** Ten pretend seconds take no real time, so let the network finish before the clock moves on. */
async function answered(page: Page) {
  await expect.poll(() => waiting.get(page)?.size ?? 0, { intervals: [10] }).toBe(0);
  // Survives a page that reloads itself, as the hall screen does each new day.
  await page.waitForFunction(() => true);
}

/** Both clocks move together, a few seconds at a time, so every timer fires on the way. */
export async function pass(world: World, pages: Page[], seconds: number) {
  for (let left = seconds; left > 0; left -= 10) {
    const step = Math.min(10, left) * 1000;
    world.advance(step);
    await Promise.all(pages.map((p) => p.clock.runFor(step)));
    await Promise.all(pages.map(answered));
  }
}

/** Another device: its own clock, storage and connection. */
export async function device(world: World, browser: Browser, iso: string, options = {}) {
  const context = await browser.newContext({ baseURL: world.publicOrigin, ...options });
  world.devices.push(context);
  const page = await context.newPage();
  await sameClock(world, page, iso);
  return page;
}

/**
 * Matches text whatever invisible marks keep its numbers left to right, and only where it is
 * visible: a page also holds wording that is hidden until it is needed.
 */
export const says = (at: Page | Locator, text: string) =>
  at.getByText(plain(text)).filter({ visible: true }).first();
export const plain = (text: string) =>
  new RegExp(
    text
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/£?\d(?:\d|(?:[:,]|\\\.)\d)*/g, (n) => `\u2066?${n}\u2069?`),
  );

/** The device slept, or the test only needs the end: jump, firing each timer once at most. */
export async function leap(world: World, page: Page, ms: number) {
  world.advance(ms);
  await page.clock.fastForward(ms);
}

/**
 * A colleague at their own computer. The sign-in button and its cookie are real. Only the identity
 * provider's answer is replaced, because the API's own tests cover that exchange.
 */
export async function colleague(
  world: World,
  browser: Browser,
  token: string,
  iso: string,
  options: BrowserContextOptions = {},
) {
  const context = await browser.newContext({ baseURL: world.staffOrigin, ...options });
  world.devices.push(context);
  await context.route('**/v1/auth/login*', (route) => {
    const to = new URL(route.request().url()).searchParams.get('returnTo') ?? '/';
    return route.fulfill({
      status: 303,
      headers: {
        location: `${world.staffOrigin}${to}`,
        'set-cookie': `__Host-staff=${token}; Path=/; Secure; HttpOnly; SameSite=Lax`,
      },
    });
  });
  const page = await context.newPage();
  await sameClock(world, page, iso);
  return page;
}
