import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insertGrant, siteOf } from '@mosque/db/testing';
import { IDS, PUBLIC, STAFF, startHarness, type Harness } from './harness.js';
import { startProvider, type Account, type TestProvider } from './provider.js';
import { safeReturnTo, unbrokenSince } from '../src/identity/identity.service.js';

let h: Harness;
let idp: TestProvider;
const cookie = (res: Awaited<ReturnType<Harness['call']>>, name: string) =>
  (res.cookies as { name: string; value: string }[]).find((c) => c.name === name)?.value;
const pathOf = (url: string) => url.replace(STAFF, '').replace(PUBLIC, '');

async function begin(query = '', host: 'staff' | 'public' = 'staff') {
  const start = await h.call('GET', `/v1/auth/login${query}`, { host });
  expect(start.status).toBe(302);
  return {
    attempt: cookie(start, '__Host-login') ?? '',
    url: String(start.headers.location),
    start,
  };
}
async function signIn(
  account: Account,
  query = '',
  host: 'staff' | 'public' = 'staff',
  previous = '',
) {
  idp.signInAs(account);
  const { attempt, url } = await begin(query, host);
  const back = await idp.visit(url);
  const done = await h.call('GET', pathOf(back), {
    host,
    headers: { cookie: `__Host-login=${attempt}${previous ? `; __Host-${host}=${previous}` : ''}` },
  });
  return { done, back, attempt, token: cookie(done, `__Host-${host}`) ?? '' };
}
const account = (sub: string, extra: Partial<Account> = {}): Account => ({
  sub,
  name: `Name ${sub}`,
  email: `${sub}@example.org`,
  ...extra,
});

beforeAll(async () => {
  idp = await startProvider([`${STAFF}/v1/auth/callback`, `${PUBLIC}/v1/auth/callback`]);
  h = await startHarness({ issuer: idp.issuer });
  await h.person('site-admin', [{ role: 'site_admin', at: 'a1' }]);
});
afterAll(async () => {
  await h.stop();
  await idp.stop();
});

describe('sign-in', () => {
  it('uses the code flow with PKCE, state and nonce', async () => {
    const { url } = await begin();
    const q = new URL(url).searchParams;
    expect(q.get('response_type')).toBe('code');
    expect(q.get('code_challenge_method')).toBe('S256');
    for (const k of ['state', 'nonce', 'code_challenge'])
      expect(q.get(k)?.length, k).toBeGreaterThan(30);
  });

  it('opens a session in a cookie scripts cannot read, with the token kept server-side', async () => {
    const { done, token } = await signIn(account('fresh'), '?returnTo=/timetable');
    expect(done.headers.location).toBe(`${STAFF}/timetable`);
    const set = (done.cookies as unknown as Record<string, unknown>[]).find(
      (c) => c.name === '__Host-staff',
    );
    expect(set).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
    expect(set).not.toHaveProperty('domain');
    const { rows } = await h.t.admin.query<{ token_hash: string }>(
      'select token_hash from identity.session',
    );
    expect(rows.map((r) => r.token_hash)).not.toContain(token);
    const me = await h.call('GET', '/v1/me', { as: token });
    expect(me.json).toMatchObject({ displayName: 'Name fresh', mfa: true, sites: [] });
  });

  it('refuses a callback used twice, without its cookie, or with another state', async () => {
    const { back, attempt } = await signIn(account('replay'));
    const again = await h.call('GET', pathOf(back), {
      headers: { cookie: `__Host-login=${attempt}` },
    });
    expect(again.headers.location).toBe(`${STAFF}/sign-in?problem=expired`);
    expect(cookie(again, '__Host-staff')).toBeUndefined();

    const { url, attempt: mine } = await begin();
    const stolen = await idp.visit(url);
    expect((await h.call('GET', pathOf(stolen))).headers.location).toBe(
      `${STAFF}/sign-in?problem=expired`,
    );
    const wrong = new URL(stolen);
    wrong.searchParams.set('state', 'x'.repeat(43));
    const res = await h.call('GET', pathOf(wrong.href), {
      headers: { cookie: `__Host-login=${mine}` },
    });
    expect(res.headers.location).toBe(`${STAFF}/sign-in?problem=failed`);
  });

  it('refuses another person’s code in my browser', async () => {
    const mine = await begin();
    const theirs = await begin();
    const back = await idp.visit(theirs.url);
    const res = await h.call('GET', pathOf(back), {
      headers: { cookie: `__Host-login=${mine.attempt}` },
    });
    expect(res.headers.location).toBe(`${STAFF}/sign-in?problem=failed`);
  });

  it('refuses an attempt after ten minutes', async () => {
    const { attempt, url } = await begin();
    const back = await idp.visit(url);
    const start = h.now();
    h.advance(10 * 60_000 + 1);
    const res = await h.call('GET', pathOf(back), {
      headers: { cookie: `__Host-login=${attempt}` },
    });
    h.setNow(start);
    expect(res.headers.location).toBe(`${STAFF}/sign-in?problem=expired`);
  });

  it('keeps public and staff sessions apart', async () => {
    const { token } = await signIn(account('member'), '', 'public');
    expect((await h.call('GET', '/v1/me', { as: token, host: 'public' })).status).toBe(200);
    expect((await h.call('GET', '/v1/me', { as: token, host: 'staff' })).status).toBe(401);
  });

  it('ends the previous session when someone else signs in on the same browser', async () => {
    const first = await signIn(account('first'));
    const second = await signIn(account('second'), '', 'staff', first.token);
    expect((await h.call('GET', '/v1/me', { as: first.token })).status).toBe(401);
    expect((await h.call('GET', '/v1/me', { as: second.token })).json.displayName).toBe(
      'Name second',
    );
  });

  it('refuses to finish a staff sign-in on the public host', async () => {
    const { attempt, url } = await begin();
    const back = await idp.visit(url);
    const res = await h.call('GET', pathOf(back), {
      host: 'public',
      headers: { cookie: `__Host-login=${attempt}` },
    });
    expect(res.headers.location).toBe(`${PUBLIC}/sign-in?problem=expired`);
  });

  it('counts a second factor only when the provider reports one', async () => {
    const { token } = await signIn(account('one-factor', { amr: ['pwd'] }));
    expect((await h.call('GET', '/v1/me', { as: token })).json.mfa).toBe(false);
  });

  it.each([
    ['/timetable?day=2027-07-09', '/timetable?day=2027-07-09'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example', '/'],
    ['javascript:alert(1)', '/'],
    ['/\t/evil.example', '/'],
    ['', '/'],
    [undefined, '/'],
  ])('returns %j to %j only', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected);
  });
});

describe('sessions', () => {
  it('end at sign-out, and point the browser to the provider’s sign-out', async () => {
    const { token } = await signIn(account('leaver'));
    const out = await h.call('POST', '/v1/auth/logout', { as: token });
    expect(out.status).toBe(200);
    expect(String(out.json.redirectTo)).toContain(`${idp.issuer}/session/end`);
    expect((await h.call('GET', '/v1/me', { as: token })).status).toBe(401);
    const { rows } = await h.t.admin.query(
      'select 1 from identity.session where revoked_at is not null and id_token is not null',
    );
    expect(rows).toHaveLength(0);
  });
  it('end after 30 idle minutes, and after 12 hours however busy', async () => {
    const { token } = await signIn(account('idle'));
    const start = h.now();
    for (let minutes = 0; minutes < 11 * 60 + 40; minutes += 20) {
      h.advance(20 * 60_000);
      expect((await h.call('GET', '/v1/me', { as: token })).status).toBe(200);
    }
    h.advance(21 * 60_000);
    expect((await h.call('GET', '/v1/me', { as: token })).status).toBe(401);
    h.setNow(start);
    const other = await signIn(account('idle2'));
    h.advance(30 * 60_000 + 1);
    expect((await h.call('GET', '/v1/me', { as: other.token })).status).toBe(401);
    h.setNow(start);
  });
});

describe('invitations', () => {
  const invite = async (email: string, role = 'timetable_editor') => {
    const res = await h.call('POST', `/v1/mosques/${IDS.a1}/invitations`, {
      as: 'site-admin',
      body: {
        role,
        email,
        reason: 'Agreed at the June meeting',
        grantExpiresAt: new Date(h.now().getTime() + 90 * 86_400_000).toISOString(),
      },
    });
    expect(res.status).toBe(201);
    return `?invitation=${new URL(String(res.json.link)).searchParams.get('invitation')}`;
  };
  const sites = async (token: string) =>
    (await h.call('GET', '/v1/me', { as: token })).json.sites as {
      mosqueId: string;
      permissions: string[];
    }[];

  it('give the invited person exactly one role at one mosque', async () => {
    const { done, token } = await signIn(account('edith'), await invite('Edith@example.org'));
    expect(done.headers.location).toBe(`${STAFF}/?invitation=accepted`);
    expect(await sites(token)).toEqual([
      expect.objectContaining({
        mosqueId: IDS.a1,
        permissions: ['site:read', 'timetable:read', 'timetable:draft'],
      }),
    ]);
  });
  it('work once', async () => {
    const link = await invite('once@example.org');
    await signIn(account('once'), link);
    const { done, token } = await signIn(account('twice', { email: 'once@example.org' }), link);
    expect(done.headers.location).toBe(`${STAFF}/?invitation=invalid`);
    expect(await sites(token)).toEqual([]);
  });
  it('need the invited address, verified by the provider', async () => {
    const link = await invite('right@example.org');
    for (const wrong of [
      account('thief'),
      account('unverified', { email: 'right@example.org', verified: false }),
    ]) {
      const { done, token } = await signIn(wrong, link);
      expect(done.headers.location).toBe(`${STAFF}/?invitation=other_email`);
      expect(await sites(token)).toEqual([]);
    }
    const { token } = await signIn(account('right'), link);
    expect(await sites(token)).toHaveLength(1);
  });
  it('expire after seven days', async () => {
    const link = await invite('late@example.org');
    const start = h.now();
    h.advance(7 * 86_400_000 + 1);
    const { done } = await signIn(account('late'), link);
    h.setNow(start);
    expect(done.headers.location).toBe(`${STAFF}/?invitation=invalid`);
  });
  it('renew a role by replacing the old grant', async () => {
    await signIn(account('renew'), await invite('renew@example.org'));
    const { done } = await signIn(account('renew'), await invite('renew@example.org'));
    expect(done.headers.location).toBe(`${STAFF}/?invitation=accepted`);
    const { rows } = await h.t.admin.query(
      `select g.revoked_at from registry.role_grant g join identity.person p on p.id = g.person_id where p.subject = 'renew'`,
    );
    expect(rows.filter((r: { revoked_at: unknown }) => r.revoked_at === null)).toHaveLength(1);
    expect(rows).toHaveLength(2);
  });
  it('cannot be used by the person who made them', async () => {
    const admin = await signIn(account('self-admin'), await invite('self-admin@example.org'));
    const { rows } = await h.t.admin.query<{ id: string }>(
      `select id from identity.person where subject = 'self-admin'`,
    );
    const id = rows[0]?.id ?? '';
    await insertGrant(h.t.admin, id, 'site_admin', siteOf('a1'), undefined, h.now());
    const ask = (email: string) =>
      h.call('POST', `/v1/mosques/${IDS.a1}/invitations`, {
        as: admin.token,
        body: {
          role: 'care_lead',
          email,
          reason: 'Give myself care records',
          grantExpiresAt: new Date(h.now().getTime() + 86_400_000).toISOString(),
        },
      });
    expect((await ask('Self-Admin@example.org')).json.code).toBe('own_address');
    // The same person, after changing their address at the provider.
    const own = await ask('self-admin-new@example.org');
    expect(own.status).toBe(201);
    const { done } = await signIn(
      account('self-admin', { email: 'self-admin-new@example.org' }),
      `?invitation=${new URL(String(own.json.link)).searchParams.get('invitation')}`,
    );
    expect(done.headers.location).toBe(`${STAFF}/?invitation=invalid`);
  });
});

describe('access held since a link was sent', () => {
  const at = (hour: number) => new Date(Date.UTC(2027, 6, 1, hour));
  type Grant = Parameters<typeof unbrokenSince>[0][number];
  const grant = (id: string, from: number, until: number | null, extra: Partial<Grant> = {}) =>
    ({
      id,
      role: 'site_admin',
      orgId: IDS.orgA,
      mosqueId: IDS.a1,
      grantedAt: at(from),
      revokedAt: until === null ? null : at(until),
      ...extra,
    }) as Grant;
  const held = (...all: Grant[]) => unbrokenSince(all, at(5)).map((g) => g.id);

  it('follows a renewal, which ends one grant and starts the next at the same moment', () => {
    expect(held(grant('a', 1, null))).toEqual(['a']);
    expect(held(grant('a', 1, 6), grant('b', 6, 7), grant('c', 7, null))).toEqual(['c']);
  });
  it('stops at a gap, at another role or place, and at access that began later', () => {
    expect(held(grant('a', 1, 6), grant('b', 7, null))).toEqual([]);
    expect(held(grant('a', 1, 6), grant('b', 6, null, { role: 'teacher' }))).toEqual([]);
    expect(held(grant('a', 1, 6), grant('b', 6, null, { mosqueId: IDS.a2 }))).toEqual([]);
    expect(held(grant('a', 1, 4), grant('b', 6, null))).toEqual([]);
    expect(held()).toEqual([]);
  });
});

describe('logs', () => {
  it('hold no code, token, address or name from any sign-in above', async () => {
    const all = h.logs.join('\n');
    expect(h.logs.length).toBeGreaterThan(20);
    for (const secret of [
      'code=',
      'state=',
      'invitation=',
      '@example.org',
      'Name ',
      '__Host-',
      'returnTo',
    ])
      expect(all, secret).not.toContain(secret);
  });
});
