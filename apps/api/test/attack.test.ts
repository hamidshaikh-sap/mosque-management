/**
 * Written by an independent reviewer of the access layer, then kept as regression tests.
 * Each one states the safe behaviour that an attacker would have to break.
 */
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, PUBLIC, STAFF, startHarness, type Harness } from './harness.js';
import { startProvider, type Account, type TestProvider } from './provider.js';
import { safeReturnTo } from '../src/identity/identity.service.js';
import { readConfig } from '../src/config.js';
import { framesOf } from '../src/http/problem.js';
import { csrfToken, guardRequest } from '../src/http/session.js';
import { insertGrant, siteOf } from '@mosque/db/testing';
import { ROLES, type Role } from '@mosque/domain';

let h: Harness;
let idp: TestProvider;
type Res = Awaited<ReturnType<Harness['call']>>;
const cookie = (res: Res, name: string) =>
  (res.cookies as { name: string; value: string }[]).find((c) => c.name === name)?.value;
const pathOf = (url: string) => url.replace(STAFF, '').replace(PUBLIC, '');
let ip = 1;
/** Rate limits count by address and are not under test here, so each sign-in uses a new one. */
async function raw(url: string, cookies: string, host: 'staff' | 'public') {
  const res = await h.server.inject({
    method: 'GET',
    url,
    remoteAddress: `10.0.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`,
    headers: { host: new URL(host === 'staff' ? STAFF : PUBLIC).host, cookie: cookies },
  });
  return { status: res.statusCode, headers: res.headers, cookies: res.cookies } as unknown as Res;
}
async function begin(query = '', host: 'staff' | 'public' = 'staff') {
  const start = await raw(`/v1/auth/login${query}`, '', host);
  return { attempt: cookie(start, '__Host-login') ?? '', url: String(start.headers.location) };
}
async function signIn(who: Account, query = '', host: 'staff' | 'public' = 'staff') {
  idp.signInAs(who);
  const { attempt, url } = await begin(query, host);
  const back = await idp.visit(url);
  const done = await raw(pathOf(back), `__Host-login=${attempt}`, host);
  return { done, token: cookie(done, `__Host-${host}`) ?? '', at: String(done.headers.location) };
}
const account = (sub: string, extra: Partial<Account> = {}): Account => ({
  sub,
  name: `Name ${sub}`,
  email: `${sub}@example.org`,
  ...extra,
});
const inDays = (n: number) => new Date(h.now().getTime() + n * 86_400_000).toISOString();
async function invite(as: string, email: string, role = 'timetable_editor', site: string = IDS.a1) {
  const res = await h.call('POST', `/v1/mosques/${site}/invitations`, {
    as,
    body: { role, email, reason: 'Agreed', grantExpiresAt: inDays(300) },
  });
  expect(res.status, res.text).toBe(201);
  return `?invitation=${new URL(String(res.json.link)).searchParams.get('invitation')}`;
}
const permissions = async (token: string) => {
  const me = await h.call('GET', '/v1/me', { as: token });
  return (me.json.sites as { mosqueId: string; permissions: string[] }[]).map(
    (s) => `${s.mosqueId.slice(-2)}:${s.permissions.join(',')}`,
  );
};
const q = async (text: string, values: unknown[] = []) =>
  (await h.t.admin.query<Record<string, unknown>>(text, values)).rows;

beforeAll(async () => {
  idp = await startProvider([`${STAFF}/v1/auth/callback`, `${PUBLIC}/v1/auth/callback`]);
  h = await startHarness({ issuer: idp.issuer });
  await h.person('admin', [{ role: 'site_admin', at: 'a1' }]);
  await h.person('admin2', [{ role: 'site_admin', at: 'a1' }]);
  await h.person('admin-a2', [{ role: 'site_admin', at: 'a2' }]);
  await h.person('operator', [{ role: 'operator_admin', at: 'orgA' }]);
  await h.person('network', [{ role: 'network_admin' }]);
});
afterAll(async () => {
  await h.stop();
  await idp.stop();
});

describe('A. invitations outlive the authority behind them', () => {
  it('A1 an invitation from an administrator whose grant was since revoked gives nothing', async () => {
    await h.person('rogue', [{ role: 'site_admin', at: 'a1' }]);
    const link = await invite('rogue', 'rogue-second-account@example.org', 'care_lead');
    const [g] = await q('select id from registry.role_grant where person_id = $1', [
      h.personId('rogue'),
    ]);
    const revoked = await h.call('DELETE', `/v1/operators/${IDS.orgA}/grants/${String(g?.id)}`, {
      as: 'operator',
    });
    expect(revoked.status).toBe(200);
    expect((await h.call('GET', `/v1/mosques/${IDS.a1}`, { as: 'rogue' })).status).toBe(403);
    const { at, token } = await signIn(account('rogue-second-account'), link);
    expect([at, await permissions(token)]).toEqual([`${STAFF}/?invitation=invalid`, []]);
  });

  it('A2 a revoked person cannot restore their own access with a spare invitation', async () => {
    const replaced = await invite('admin', 'spare@example.org', 'coordinator');
    const latest = await invite('admin', 'spare@example.org', 'coordinator');
    const otherRole = await invite('admin2', 'spare@example.org', 'caretaker');
    expect((await signIn(account('spare'), replaced)).at).toBe(`${STAFF}/?invitation=invalid`);
    const { token } = await signIn(account('spare'), latest);
    expect(await permissions(token)).toHaveLength(1);
    const list = await h.call('GET', `/v1/mosques/${IDS.a1}/grants`, { as: 'admin' });
    const grant = (list.json.grants as { id: string; person: string }[]).find(
      (g) => g.person === 'Name spare',
    );
    await h.call('DELETE', `/v1/mosques/${IDS.a1}/grants/${grant?.id}`, { as: 'admin' });
    expect(await permissions(token)).toEqual([]);
    for (const link of [replaced, latest, otherRole]) {
      const again = await signIn(account('spare'), link);
      expect([again.at, await permissions(again.token)]).toEqual([
        `${STAFF}/?invitation=invalid`,
        [],
      ]);
    }
  });

  it('A3 nobody receives a grant at a suspended mosque', async () => {
    const link = await invite('admin-a2', 'late-joiner@example.org', 'coordinator', IDS.a2);
    const status = (s: string) =>
      h.call('PUT', `/v1/network/mosques/${IDS.a2}/status`, {
        as: 'network',
        body: { status: s, note: 'Review of this site' },
      });
    expect((await status('suspended')).status).toBe(200);
    const { at } = await signIn(account('late-joiner'), link);
    const rows = await q(
      `select g.role from registry.role_grant g join identity.person p on p.id = g.person_id where p.subject = 'late-joiner'`,
    );
    await status('listed');
    expect([at, rows]).toEqual([`${STAFF}/?invitation=invalid`, []]);
  });

  it('A3b nobody receives a grant from a suspended operator or a disabled sender', async () => {
    const outcomes = [];
    await h.person('sender', [{ role: 'site_admin', at: 'a2' }]);
    for (const [n, stop, undo, id] of [
      [
        1,
        `update registry.organisation set status = 'suspended' where id = $1`,
        `update registry.organisation set status = 'verified' where id = $1`,
        IDS.orgA,
      ],
      [
        2,
        'update identity.person set disabled_at = now() where id = $1',
        'update identity.person set disabled_at = null where id = $1',
        h.personId('sender'),
      ],
    ] as const) {
      const link = await invite('sender', `halted-${n}@example.org`, 'coordinator', IDS.a2);
      await q(stop, [id]);
      outcomes.push((await signIn(account(`halted-${n}`), link)).at);
      await q(undo, [id]);
      // Nothing was used up by the refused attempt.
      outcomes.push((await signIn(account(`halted-${n}`), link)).at);
    }
    const [no, yes] = [`${STAFF}/?invitation=invalid`, `${STAFF}/?invitation=accepted`];
    expect(outcomes).toEqual([no, yes, no, yes]);
  });

  it('A4 an operator cannot appoint an administrator at a suspended mosque', async () => {
    await q(`update registry.mosque set status = 'suspended' where id = $1`, [IDS.a2]);
    const res = await h.call('POST', `/v1/operators/${IDS.orgA}/mosques/${IDS.a2}/invitations`, {
      as: 'operator',
      body: {
        role: 'site_admin',
        email: 'x@example.org',
        reason: 'r',
        grantExpiresAt: inDays(300),
      },
    });
    await q(`update registry.mosque set status = 'listed' where id = $1`, [IDS.a2]);
    expect(res.json.code).toBe('suspended');
  });

  it('A5 accepting an invitation, and the grant it ends, leave an audit row', async () => {
    const before = await q('select count(*)::int as n from ops.audit');
    const link = await invite('admin', 'audited@example.org');
    await signIn(account('audited'), link);
    const rows = await q('select action from ops.audit order by id desc limit 5');
    const after = await q('select count(*)::int as n from ops.audit');
    expect(Number(after[0]?.n) - Number(before[0]?.n), JSON.stringify(rows)).toBeGreaterThan(1);
  });

  it('A6 one link used by two accounts at the same moment gives one grant', async () => {
    const link = await invite('admin', 'race@example.org', 'teacher');
    const runs = [];
    for (const sub of ['race-1', 'race-2', 'race-3']) {
      idp.signInAs(account(sub, { email: 'race@example.org' }));
      const { attempt, url } = await begin(link);
      runs.push({ attempt, back: await idp.visit(url) });
    }
    const done = await Promise.all(
      runs.map((r) => raw(pathOf(r.back), `__Host-login=${r.attempt}`, 'staff')),
    );
    const accepted = done.filter((d) => String(d.headers.location).includes('accepted'));
    const rows = await q(`select 1 from registry.role_grant where role = 'teacher'`);
    expect([accepted.length, rows.length]).toEqual([1, 1]);
  });

  it('A7 a different address that only looks equal after case folding is refused', async () => {
    const link = await invite('admin', 'kate@example.org', 'caretaker');
    // U+212A KELVIN SIGN lower-cases to an ordinary "k".
    const { at } = await signIn(account('kelvin', { email: '\u212Aate@example.org' }), link);
    expect(at).toBe(`${STAFF}/?invitation=other_email`);
  });

  it('A8 a one-factor sign-in neither accepts a staff role nor lists staff sites', async () => {
    const link = await invite('admin', 'weak@example.org', 'treasurer');
    const { at, token } = await signIn(account('weak', { amr: ['pwd'] }), link);
    expect([at, await permissions(token)]).toEqual([`${STAFF}/?invitation=needs_mfa`, []]);
    // Nothing was used up: the same link works once the second factor is there.
    expect((await signIn(account('weak'), link)).at).toBe(`${STAFF}/?invitation=accepted`);
  });
  it('A8b someone who holds roles sees none of them after a one-factor sign-in', async () => {
    const grants = [
      { role: 'site_admin', at: 'a1' },
      { role: 'operator_admin', at: 'orgA' },
      { role: 'network_admin' },
    ] as const;
    await h.person('one-factor', [...grants], { mfa: false });
    await h.person('two-factor', [...grants]);
    const seen = async (as: string) => {
      const { sites, operators, network } = (await h.call('GET', '/v1/me', { as })).json;
      return [sites, operators, network].map((list) => (list as unknown[]).length > 0);
    };
    expect(await seen('one-factor')).toEqual([false, false, false]);
    expect(await seen('two-factor')).toEqual([true, true, true]);
  });
  it('A9 an invitation to the inviter’s own address is refused', async () => {
    const { token } = await signIn(account('me-admin'));
    const [me] = await q(`select id from identity.person where subject = 'me-admin'`);
    await insertGrant(h.t.admin, String(me?.id), 'site_admin', siteOf('a1'), undefined, h.now());
    const res = await h.call('POST', `/v1/mosques/${IDS.a1}/invitations`, {
      as: token,
      body: {
        role: 'care_lead',
        email: 'me-admin@example.org',
        reason: 'r',
        grantExpiresAt: inDays(9),
      },
    });
    const link = `?invitation=${new URL(typeof res.json.link === 'string' ? res.json.link : 'http://x/').searchParams.get('invitation')}`;
    const second = await signIn(
      account('me-admin-second-login', { email: 'me-admin@example.org' }),
      link,
    );
    expect(await permissions(second.token)).toEqual([]);
  });
});

describe('B. sign-in and return address', () => {
  it.each([
    '/.//evil.example/x',
    '/a/..//evil.example',
    '/%2e//evil.example',
    '/./\u002f/evil.example',
  ])('B1 %j never becomes another host', (value) => {
    expect(new URL(safeReturnTo(value), STAFF).host).toBe(new URL(STAFF).host);
  });
  it('B2 a finished staff sign-in returns to the staff host', async () => {
    const { at, token } = await signIn(
      account('redirected'),
      `?returnTo=${encodeURIComponent('/.//evil.example/confirm')}`,
    );
    expect(token).not.toBe('');
    expect(at.startsWith(`${STAFF}/`), at).toBe(true);
  });
  it('B3 the sign-in limit holds for every spelling the router accepts', async () => {
    let last = 0;
    for (let i = 0; i < 70; i++) last = (await h.call('GET', '/v1/%61uth/callback?code=x')).status;
    expect(last).toBe(429);
  });
  it('B4 HEAD gets the same host check and cache rule as GET', async () => {
    const send = async (method: 'GET' | 'HEAD', url: string, host: string, as?: string) => {
      const res = await h.server.inject({
        method,
        url,
        headers: { host: new URL(host).host, ...(as ? { cookie: `__Host-staff=${as}` } : {}) },
      });
      return [res.statusCode, res.headers['cache-control']];
    };
    const site = `/v1/mosques/${IDS.a1}`;
    expect({
      publicHost: await send('HEAD', site, PUBLIC),
      noCookie: await send('HEAD', '/v1/me', STAFF),
      signedIn: await send('HEAD', '/v1/me', STAFF, 'admin'),
    }).toEqual({
      publicHost: await send('GET', site, PUBLIC),
      noCookie: await send('GET', '/v1/me', STAFF),
      signedIn: await send('GET', '/v1/me', STAFF, 'admin'),
    });
  });
  it('B4b a handler that the contract does not list is unreachable', () => {
    const request = (url: string) =>
      ({ method: 'GET', site: 'staff', cookies: {}, headers: {}, routeOptions: { url } }) as never;
    const reply = { header: () => undefined } as never;
    expect(() => guardRequest(h.config, request('/v1/forgotten'), reply)).toThrow(
      'There is nothing at this address.',
    );
    expect(() => guardRequest(h.config, request('/healthz'), reply)).not.toThrow();
  });
  const production = {
    NODE_ENV: 'production',
    DATABASE_API_URL: 'postgres://db.example/mosque?sslmode=verify-full',
    DATABASE_PUBLIC_URL: 'postgres://db.example/mosque?sslmode=verify-full',
    PUBLIC_ORIGIN: 'https://mosque.example',
    STAFF_ORIGIN: 'https://staff.example',
    OIDC_ISSUER: 'https://id.example',
    OIDC_CLIENT_ID: 'c',
    OIDC_CLIENT_SECRET: 's',
    OIDC_MFA_ACR: 'mfa',
  };
  it('B5 two ports on one host name are not accepted as separate hosts', () => {
    // Cookies ignore the port, so both sites would receive both session cookies.
    expect(() =>
      readConfig({ ...production, STAFF_ORIGIN: 'https://mosque.example:8443' }),
    ).toThrow(/STAFF_ORIGIN/);
  });
  it('production refuses a database connection that nobody checks', () => {
    expect(readConfig(production).NODE_ENV).toBe('production');
    for (const name of ['DATABASE_API_URL', 'DATABASE_PUBLIC_URL'])
      for (const url of ['postgres://db.example/mosque', 'postgres://db.example/m?sslmode=require'])
        expect(() => readConfig({ ...production, [name]: url })).toThrow(new RegExp(name));
  });
  it('B6 a public session with MFA is useless on the staff host', async () => {
    const { token } = await signIn(account('crosser'), '', 'public');
    for (const name of ['staff', 'public'] as const) {
      const res = await h.call('GET', '/v1/me', {
        headers: { cookie: `__Host-${name}=${token}` },
        host: 'staff',
      });
      expect(res.status).toBe(401);
    }
  });
  it('B7 a write with no Origin, "null" Origin or the public Origin is refused', async () => {
    for (const origin of ['', 'null', PUBLIC, `${STAFF}/`, STAFF.toUpperCase()]) {
      const res = await h.server.inject({
        method: 'PATCH',
        url: `/v1/mosques/${IDS.a1}`,
        headers: {
          host: new URL(STAFF).host,
          cookie: '__Host-staff=admin',
          'x-csrf-token': csrfToken('admin'),
          ...(origin ? { origin } : {}),
        },
        payload: { phone: '01632 960000' },
      });
      expect(res.json<{ code: string }>().code, origin).toBe('wrong_origin');
    }
  });
});

describe('B8. races', () => {
  it('one callback sent five times at once opens one session', async () => {
    idp.signInAs(account('parallel'));
    const { attempt, url } = await begin();
    const back = await idp.visit(url);
    const all = await Promise.all(
      Array.from({ length: 5 }, () => raw(pathOf(back), `__Host-login=${attempt}`, 'staff')),
    );
    expect(all.filter((r) => cookie(r, '__Host-staff')).length).toBe(1);
  });

  /** Hold the mosque row as the network's own status change does, then commit `change` first. */
  async function patchBehind(change: string, values: unknown[], as = 'admin') {
    const other = await h.t.admin.connect();
    try {
      await other.query('begin');
      await other.query('select 1 from registry.mosque where id = $1 for update', [IDS.a1]);
      const pending = h.call('PATCH', `/v1/mosques/${IDS.a1}`, {
        as,
        body: { phone: '01632 960777' },
      });
      await new Promise((r) => setTimeout(r, 300));
      await other.query(change, values);
      await other.query('commit');
      return await pending;
    } finally {
      other.release();
    }
  }
  it('B9 a profile write that waited behind a suspension is refused', async () => {
    const res = await patchBehind(`update registry.mosque set status = 'suspended' where id = $1`, [
      IDS.a1,
    ]);
    await q(`update registry.mosque set status = 'listed' where id = $1`, [IDS.a1]);
    expect([res.status, res.json.code, res.json.status]).toEqual([403, 'suspended', 403]);
  });
  it('B10 a profile write that waited behind its author’s revocation is refused', async () => {
    await h.person('leaving', [{ role: 'site_admin', at: 'a1' }]);
    const res = await patchBehind(
      `update registry.role_grant set revoked_at = now() where person_id = $1`,
      [h.personId('leaving')],
      'leaving',
    );
    expect([res.status, res.json.code]).toEqual([403, 'forbidden']);
  });
});

describe('C. personal data and internals', () => {
  it('C1 free text from the status form stays out of the append-only audit', async () => {
    const note = 'Suspended after call with Jane Doe, jane.doe@example.org, 07700 900123';
    await h.call('PUT', `/v1/network/mosques/${IDS.b1}/status`, {
      as: 'network',
      body: { status: 'suspended', note },
    });
    await h.call('PUT', `/v1/network/mosques/${IDS.b1}/status`, {
      as: 'network',
      body: { status: 'listed', note: 'Restored after the check' },
    });
    const rows = await q(`select detail from ops.audit where detail::text like '%jane.doe%'`);
    expect(rows).toEqual([]);
  });
  it('C2 a malformed character in a profile is a 400, not a 500', async () => {
    const res = await h.call('PATCH', `/v1/mosques/${IDS.a1}`, {
      as: 'admin',
      body: { visit: { firstVisit: 'Hello \ud800' } },
    });
    expect(res.status).toBe(400);
  });
  it('C3 the frames kept for the log carry none of the text in the message', () => {
    const error = new Error(
      'Failed query\nparams: 1 Road\n  at the side door ask for Jane Doe:1:2',
    );
    const frames = framesOf(error);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.join()).not.toContain('Jane');
    expect(frames.every((f) => /:\d+:\d+\)?$/.test(f))).toBe(true);
  });
  it('C4 an unreadable address answers in the standard form', async () => {
    const res = await h.server.inject({
      method: 'GET',
      url: '/v1/%zz',
      headers: { host: new URL(STAFF).host },
    });
    expect([res.statusCode, res.headers['content-type']], res.body).toEqual([
      400,
      expect.stringContaining('application/problem+json'),
    ]);
  });
  it('C5 the absolute request form is counted as a sign-in request too', async () => {
    await h.app.listen(0, '127.0.0.1');
    const port = (h.server.server.address() as AddressInfo).port;
    const one = () =>
      new Promise<number>((done, fail) => {
        const r = httpRequest(
          {
            host: '127.0.0.1',
            port,
            path: `http://staff.localhost:3000/v1/auth/callback?code=x`,
            headers: { host: new URL(STAFF).host },
          },
          (res) => {
            res.resume();
            res.on('end', () => done(res.statusCode ?? 0));
          },
        );
        r.on('error', fail);
        r.end();
      });
    let last = 0;
    for (let i = 0; i < 70; i++) last = await one();
    expect(last).toBe(429);
  });
});

describe('D. another mosque of the same operator, and expiry', () => {
  it('D1 every role at one mosque opens nothing at its neighbour', async () => {
    const roles = (Object.keys(ROLES) as Role[]).filter((r) => ROLES[r] === 'mosque');
    await h.person(
      'a1-everything',
      roles.map((role) => ({ role, at: 'a1' as const })),
    );
    const [other] = await q('select id from registry.role_grant where mosque_id = $1 limit 1', [
      IDS.a2,
    ]);
    const site = `/v1/mosques/${IDS.a2}`;
    const invitation = {
      role: 'coordinator',
      email: 'x@example.org',
      reason: 'r',
      grantExpiresAt: inDays(3),
    };
    const calls: [string, string, unknown?][] = [
      ['GET', site],
      ['PATCH', site, { phone: '01632 960000' }],
      ['GET', `${site}/grants`],
      ['POST', `${site}/invitations`, invitation],
      ['DELETE', `${site}/grants/${String(other?.id)}`],
      ['GET', `${site}/audit`],
      ['GET', `${site}/modules`],
      ['PUT', `${site}/modules/community`, { enabled: false }],
      ['GET', '/v1/network/operators'],
      [
        'POST',
        `/v1/operators/${IDS.orgA}/mosques/${IDS.a2}/invitations`,
        { ...invitation, role: 'site_admin' },
      ],
    ];
    for (const [method, url, body] of calls) {
      const res = await h.call(method, url, {
        as: 'a1-everything',
        ...(body ? { body } : {}),
      });
      expect([res.status, res.json.code], `${method} ${url}`).toEqual([403, 'forbidden']);
    }
    // The neighbour's grant, named through my own mosque.
    const mixed = await h.call('DELETE', `/v1/mosques/${IDS.a1}/grants/${String(other?.id)}`, {
      as: 'a1-everything',
    });
    expect(mixed.status).toBe(404);
  });
  it('D2 a grant fails at the exact moment it expires', async () => {
    await h.person('expiring');
    const end = new Date(h.now().getTime() + 1000);
    await insertGrant(h.t.admin, h.personId('expiring'), 'site_admin', siteOf('a1'), end, h.now());
    const get = () => h.call('GET', `/v1/mosques/${IDS.a1}`, { as: 'expiring' });
    const start = h.now();
    h.advance(999);
    const before = (await get()).status;
    h.advance(1);
    const at = (await get()).status;
    h.setNow(start);
    expect([before, at]).toEqual([200, 403]);
  });
  it('D3 a disabled person loses a live session', async () => {
    await h.person('disabled', [{ role: 'site_admin', at: 'a1' }]);
    await q('update identity.person set disabled_at = now() where id = $1', [
      h.personId('disabled'),
    ]);
    expect((await h.call('GET', '/v1/me', { as: 'disabled' })).status).toBe(401);
  });
  const mine = async (url: string, as: string, person: string) =>
    ((await h.call('GET', url, { as })).json.grants as { id: string; person: string }[]).find(
      (g) => g.person === `Person ${person}`,
    )?.id;
  it('D4 only the level above can remove an administrator', async () => {
    await h.person('chief', [{ role: 'operator_admin', at: 'orgA' }]);
    await h.person('warden', [{ role: 'site_admin', at: 'a1' }]);
    const [site, operator] = [`/v1/mosques/${IDS.a1}`, `/v1/operators/${IDS.orgA}`];
    const network = `/v1/network/operators/${IDS.orgA}`;
    const warden = await mine(`${operator}/access`, 'operator', 'warden');
    const chief = await mine(`${network}/access`, 'network', 'chief');
    // A colleague at the same level cannot, by any of the three routes.
    const colleague = await h.call('DELETE', `${site}/grants/${warden}`, { as: 'admin' });
    expect([colleague.status, colleague.json.code]).toEqual([403, 'role_not_yours']);
    for (const [url, as, status] of [
      [`${operator}/grants/${chief}`, 'operator', 404],
      [`${network}/grants/${warden}`, 'network', 404],
      [`/v1/operators/${IDS.orgB}/grants/${warden}`, 'operator', 403],
      [`${operator}/grants/${warden}`, 'operator', 200],
      [`${network}/grants/${chief}`, 'network', 200],
    ] as const)
      expect((await h.call('DELETE', url, { as })).status, url).toBe(status);
    expect((await h.call('GET', site, { as: 'warden' })).status).toBe(403);
    expect((await h.call('GET', `${operator}/access`, { as: 'chief' })).status).toBe(403);
  });
  it('D5 an unused invitation can be seen and stopped at each level', async () => {
    for (const [base, as, role, url] of [
      [`/v1/mosques/${IDS.a1}`, 'admin', 'coordinator', `/v1/mosques/${IDS.a1}/invitations`],
      [
        `/v1/operators/${IDS.orgA}`,
        'operator',
        'site_admin',
        `/v1/operators/${IDS.orgA}/mosques/${IDS.a1}/invitations`,
      ],
      [
        `/v1/network/operators/${IDS.orgA}`,
        'network',
        'operator_admin',
        `/v1/network/operators/${IDS.orgA}/invitations`,
      ],
    ] as const) {
      const email = `stopped-${role.replaceAll('_', '-')}@example.org`;
      const made = await h.call('POST', url, {
        as,
        body: { role, email, reason: 'Agreed', grantExpiresAt: inDays(9) },
      });
      expect(made.status, made.text).toBe(201);
      const listUrl = as === 'admin' ? `${base}/grants` : `${base}/access`;
      const open = async () =>
        (
          (await h.call('GET', listUrl, { as })).json.invitations as { id: string; email: string }[]
        ).filter((i) => i.email === email);
      const [seen] = await open();
      expect((await h.call('DELETE', `${base}/invitations/${seen?.id}`, { as })).status).toBe(200);
      expect(await open()).toEqual([]);
      const link = `?invitation=${new URL(String(made.json.link)).searchParams.get('invitation')}`;
      const { at } = await signIn(account(`stopped-${role}`, { email }), link);
      expect(at).toBe(`${STAFF}/?invitation=invalid`);
    }
  });
  it('D6 access given back later does not revive links sent before', async () => {
    await h.person('returning', [{ role: 'site_admin', at: 'a1' }]);
    const link = await invite('returning', 'revived@example.org', 'care_lead');
    const id = await mine(`/v1/operators/${IDS.orgA}/access`, 'operator', 'returning');
    await h.call('DELETE', `/v1/operators/${IDS.orgA}/grants/${id}`, { as: 'operator' });
    const start = h.now();
    h.advance(1000);
    await insertGrant(
      h.t.admin,
      h.personId('returning'),
      'site_admin',
      siteOf('a1'),
      new Date(inDays(9)),
      h.now(),
    );
    const { at } = await signIn(account('revived'), link);
    h.setNow(start);
    expect(at).toBe(`${STAFF}/?invitation=invalid`);
  });
  it('D7 removing someone with no known address leaves other people’s links alone', async () => {
    await h.person('silent', [{ role: 'caretaker', at: 'a1' }]);
    await q('update identity.person set email = null where id = $1', [h.personId('silent')]);
    const link = await invite('admin', 'bystander@example.org', 'coordinator');
    const id = await mine(`/v1/mosques/${IDS.a1}/grants`, 'admin', 'silent');
    expect(
      (await h.call('DELETE', `/v1/mosques/${IDS.a1}/grants/${id}`, { as: 'admin' })).status,
    ).toBe(200);
    expect((await signIn(account('bystander'), link)).at).toBe(`${STAFF}/?invitation=accepted`);
  });
});
