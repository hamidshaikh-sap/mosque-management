import { atSite, enableModule, IDS, insertFinance, siteOf } from '@mosque/db/testing';
import { factsOf, Payments, PAYMENT_SETTINGS, Provider } from '@mosque/payments';
import { startStandIn, type StandIn, type StandInEvent } from '@mosque/payments/stand-in';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { startWorld, type World } from './harness.js';

const START = new Date('2027-07-05T14:00:00+01:00');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ACCOUNT = 'acct_Examplea1';
const OTHER = 'acct_Examplea2';
const A1 = siteOf('a1');
const Settings = z.object(PAYMENT_SETTINGS);
let w: World;
let company: StandIn;
let made: Awaited<ReturnType<typeof insertFinance>>;
const id: Record<string, string> = {};

beforeEach(async () => {
  company = await startStandIn({ accounts: [ACCOUNT, OTHER], now: () => w.now() });
  w = await startWorld(START, company.settings);
  id.tre = await w.person('tre', [['treasurer', 'a1']]);
  id.rev = await w.person('rev', [['finance_reviewer', 'a1']]);
  id.both = await w.person('both', [
    ['treasurer', 'a1'],
    ['finance_reviewer', 'a1'],
  ]);
  await w.person('admin', [['site_admin', 'a1']]);
  made = await insertFinance(w.t.admin, 'a1', { treasurer: id.tre, reviewer: id.rev });
  await enableModule(w.t.admin, 'a1', 'finance', id.tre);
  await as(`update finance.event set state = 'done', handled_at = $1`, [w.now()]);
}, 60_000);
afterEach(async () => {
  await w.stop();
  await company.close();
});

const as = <T>(text: string, values: unknown[] = []) =>
  atSite(
    w.t.admin,
    'a1',
    async (c) => {
      await c.query(`select set_config('app.time', $1, true)`, [w.now().toISOString()]);
      return (await c.query(text, values)).rows as T[];
    },
    'finance:prepare',
  );
const post = () => w.worker.money.post(A1);
let gifts = 0;
/** What the API does when somebody presses Give: a gift, and an open page at the company. */
async function gift(pence: number, o: { campaign?: string } = {}) {
  gifts += 1;
  const [row] = await as<{ id: string }>(
    `insert into finance.gift (org_id, mosque_id, campaign_id, fund_id, recipient_id, reference_hash, pence, created_at)
     values ($1,$2,$3,$4,$5,encode(sha256($6::bytea),'hex'),$7,$8) returning id`,
    [
      A1.orgId,
      A1.mosqueId,
      o.campaign ?? made.campaign,
      made.zakat,
      made.recipient,
      `gift ${String(gifts)}`,
      pence,
      w.now(),
    ],
  );
  const giftId = row?.id ?? '';
  const page = await openPage(giftId, pence);
  await as('update finance.gift set session_ref = $1 where id = $2', [page, giftId]);
  return { id: giftId, page };
}
async function openPage(giftId: string, pence: number) {
  const provider = new Payments(Settings.parse(company.settings)).for(ACCOUNT);
  const page = await provider?.openPage({
    gift: giftId,
    pence,
    purpose: 'Zakat',
    charity: 'Example Trust (fictional)',
    language: 'en',
    closesAt: new Date(w.now().getTime() + 35 * 60_000),
    successUrl: 'http://localhost:3000/thanks',
    cancelUrl: 'http://localhost:3000/give',
  });
  return page?.ref ?? '';
}
/** What the API does with a signed message: it keeps the facts, once for each number. */
async function arrive(...events: (StandInEvent & { account?: string })[]) {
  for (const e of events) {
    const facts = factsOf(e.type, e.data.object);
    // The API answers these with thanks and keeps nothing.
    if (!facts) continue;
    await as(
      `insert into finance.event (id, org_id, mosque_id, account, type, facts, happened_at, received_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`,
      [
        e.id,
        A1.orgId,
        A1.mosqueId,
        e.account ?? ACCOUNT,
        e.type,
        facts,
        new Date(e.created * 1000),
        w.now(),
      ],
    );
  }
}
interface Entry {
  kind: string;
  source: string;
  booked: string;
  lines: Record<string, number>;
}
const NEW = `j.source not like '%example%' and j.kind <> 'entry'`;
const book = (where = NEW) =>
  as<Entry>(
    `select j.kind, j.source, j.booked_on::text as booked, json_object_agg(f.name || ' ' || l.account, l.pence) as lines
       from finance.journal j join finance.line l on l.journal_id = j.id join finance.fund f on f.id = l.fund_id
      where ${where} group by j.id order by j.id`,
  );
const giftRow = async (giftId: string) =>
  (
    await as<{ status: string; returned_pence: number; receipt_no: number | null }>(
      'select status, returned_pence, receipt_no from finance.gift where id = $1',
      [giftId],
    )
  )[0];
const states = async () =>
  Object.fromEntries(
    (
      await as<{ id: string; state: string; problem: string | null }>(
        `select id, state, problem from finance.event where id not like 'evt_example%'`,
      )
    ).map((e) => [e.id, e.problem ?? e.state]),
  );
const deposits = () =>
  as<{ id: string; status: string; problem: string | null }>(
    `select id, status, problem from finance.deposit where id not like 'po_example%' order by id`,
  );

describe('a payment', () => {
  it('is in the book once, whoever posts it and however often it comes', async () => {
    const { id: giftId, page } = await gift(10_000);
    const event = await company.pay(page, { quiet: true });
    await arrive(event);
    const second = w.make();
    await Promise.all([post(), second.money.post(A1), post()]);
    await second.database.close();
    // The same payment under another number, as the company does when it sends two kinds.
    await arrive({ ...event, id: 'evt_again', type: 'checkout.session.async_payment_succeeded' });
    await post();
    expect(await book()).toEqual([
      {
        kind: 'gift',
        source: `payment:${String(company.session(page).payment_intent)}`,
        booked: '2027-07-05',
        lines: { 'Zakat provider': 10_000, 'Zakat donations': -10_000 },
      },
    ]);
    expect(await giftRow(giftId)).toEqual({ status: 'paid', returned_pence: 0, receipt_no: 2 });
    expect(await states()).toEqual({ [event.id]: 'done', evt_again: 'done' });
  });

  it('is booked on the day at the mosque, also just after midnight in summer', async () => {
    w.setNow(new Date('2027-07-06T00:10:00+01:00'));
    const { page } = await gift(500);
    await arrive(await company.pay(page, { quiet: true }));
    await post();
    expect((await book())[0]?.booked).toBe('2027-07-06');
  });

  it('is set aside, and nothing is posted, when anything about it does not fit', async () => {
    const change = (event: StandInEvent, over: Record<string, unknown>, name: string) => ({
      ...event,
      id: `evt_${name}`,
      data: { object: { ...event.data.object, ...over } },
    });
    const { page } = await gift(1_000);
    const { id: second, page: other } = await gift(1_000);
    const event = await company.pay(page, { quiet: true });
    await arrive(
      change(event, { amount_total: 999 }, 'amount'),
      change(event, { amount_total: 0 }, 'zero'),
      change(event, { currency: 'eur' }, 'currency'),
      change(event, { client_reference_id: null }, 'nobody'),
      change(event, { client_reference_id: IDS.a1 }, 'unknown'),
      change(event, { client_reference_id: second }, 'page'),
      change(event, { payment_intent: null }, 'shape'),
      { ...change(event, {}, 'account'), account: OTHER },
    );
    expect(await post()).toEqual({ set_aside: 8 });
    expect(await states()).toEqual({
      evt_amount: 'amount',
      evt_zero: 'amount',
      evt_currency: 'currency',
      evt_nobody: 'no_gift',
      evt_unknown: 'no_gift',
      evt_page: 'other_page',
      evt_shape: 'unreadable',
      evt_account: 'other_account',
    });
    expect(await book()).toEqual([]);
    // The true one still counts, and a second payment for the same gift does not.
    await arrive(event, change(event, { payment_intent: 'pi_second' }, 'twice'));
    await post();
    expect((await states()).evt_twice).toBe('paid_twice');
    expect(await book()).toHaveLength(1);
    expect(await giftRow(second)).toMatchObject({ status: 'started' });
    expect(company.session(other).status).toBe('open');
  });

  it('waits while somebody else writes in the same book', async () => {
    const { page } = await gift(1_000);
    await arrive(await company.pay(page, { quiet: true }));
    const other = await w.t.admin.connect();
    await other.query('begin');
    await other.query(`select pg_advisory_xact_lock(hashtextextended('book:' || $1, 0))`, [IDS.a1]);
    let done = false;
    const running = post().then((outcome) => {
      done = true;
      return outcome;
    });
    await vi.waitFor(async () => {
      const { rows } = await other.query<{ n: number }>(
        `select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
      );
      expect(rows[0]?.n).toBe(1);
    });
    expect(done).toBe(false);
    await other.query('commit');
    other.release();
    expect(await running).toEqual({ done: 1 });
  });

  it('is posted from the queue as soon as its message is there', async () => {
    const { id: giftId, page } = await gift(1_000);
    await arrive(await company.pay(page, { quiet: true }));
    await w.event('a1', 'money.arrived', {});
    expect(await w.worker.relay()).toBe(1);
    const [job] = await w.jobs();
    await w.worker.handle(job?.data);
    expect(await giftRow(giftId)).toMatchObject({ status: 'paid' });
  });

  it('of a page that ran out is not a gift, unless the payment came first', async () => {
    const { id: over, page } = await gift(1_000);
    await arrive(await company.expire(page, { quiet: true }));
    await post();
    expect(await giftRow(over)).toMatchObject({ status: 'expired' });
    const { id: paid, page: good } = await gift(1_000);
    const event = await company.pay(good, { quiet: true });
    await arrive(event);
    await post();
    await arrive({ ...event, id: 'evt_late_end', type: 'checkout.session.expired' });
    await post();
    expect(await giftRow(paid)).toMatchObject({ status: 'paid' });
    // Nobody has to look at it either.
    expect(new Set(Object.values(await states()))).toEqual(new Set(['done']));
  });
});

describe('money that goes back', () => {
  it('waits for its payment when it comes first', async () => {
    const { id: giftId, page } = await gift(10_000);
    const event = await company.pay(page, { quiet: true });
    const { event: refund, row } = await company.refund(page, 4_000, { quiet: true });
    // Also by the clock of the company, whose messages carry whole seconds.
    await arrive({ ...refund, created: refund.created - 1 });
    expect(await post()).toEqual({ waits: 1 });
    expect(await book()).toEqual([]);
    await arrive(event);
    expect(await post()).toEqual({ done: 2 });
    expect((await book()).map((j) => [j.source, j.lines])).toEqual([
      [
        expect.stringMatching(/^payment:/),
        { 'Zakat provider': 10_000, 'Zakat donations': -10_000 },
      ],
      [`refund:${row.id}`, { 'Zakat provider': -4_000, 'Zakat refunds': 4_000 }],
    ]);
    expect(await giftRow(giftId)).toMatchObject({ status: 'paid', returned_pence: 4_000 });
  });

  it('is a matter for a person when its payment never comes', async () => {
    const { page } = await gift(1_000);
    await company.pay(page, { quiet: true });
    const { event } = await company.refund(page, 1_000, { quiet: true });
    await arrive(event);
    w.setNow(new Date(START.getTime() + 3 * DAY));
    expect(await post()).toEqual({ waits: 1 });
    w.setNow(new Date(START.getTime() + 3 * DAY + 1));
    expect(await post()).toEqual({ set_aside: 1 });
    expect(await states()).toEqual({ [event.id]: 'nothing_to_match' });
  });

  it('comes back when the refund fails, also when that is all we hear', async () => {
    const { id: giftId, page } = await gift(1_000);
    await arrive(await company.pay(page, { quiet: true }));
    const { event: first, row } = await company.refund(page, 1_000, { quiet: true });
    const failed = await company.failRefund(ACCOUNT, row, { quiet: true });
    await arrive(failed);
    await post();
    await arrive(first);
    await post();
    expect((await book()).slice(1).map((j) => [j.kind, j.lines])).toEqual([
      ['refund', { 'Zakat provider': -1_000, 'Zakat refunds': 1_000 }],
      ['refund_failed', { 'Zakat provider': 1_000, 'Zakat refunds': -1_000 }],
    ]);
    expect(await giftRow(giftId)).toMatchObject({ returned_pence: 0 });
  });

  it('is not booked while the company has only been asked', async () => {
    const { page } = await gift(1_000);
    await arrive(await company.pay(page, { quiet: true }));
    const { event } = await company.refund(page, 1_000, { quiet: true });
    const pending = structuredClone(event);
    pending.data.object.balance_transaction = null;
    await arrive(pending);
    expect(await post()).toEqual({ done: 2 });
    expect(await book()).toHaveLength(1);
  });

  it('covers a dispute and one that is won, in either order', async () => {
    for (const turned of [false, true]) {
      const { id: giftId, page } = await gift(2_000);
      await arrive(await company.pay(page, { quiet: true }));
      const { event, row } = await company.dispute(page, { quiet: true });
      const won = await company.winDispute(ACCOUNT, row, { quiet: true });
      await arrive(turned ? won : event);
      await post();
      if (!turned) expect(await giftRow(giftId)).toMatchObject({ returned_pence: 2_000 });
      await arrive(turned ? event : won);
      await post();
      expect(await giftRow(giftId)).toMatchObject({ returned_pence: 0 });
      expect((await book(`j.source like '%${row.id}'`)).map((j) => j.kind).sort()).toEqual([
        'dispute',
        'dispute_won',
      ]);
    }
  });

  it('never takes more than the gift, and never belongs to a payment that is not ours', async () => {
    const { page } = await gift(1_000);
    await arrive(await company.pay(page, { quiet: true }));
    const { event } = await company.refund(page, 1_001, { quiet: true });
    const nobody = structuredClone(event);
    nobody.id = 'evt_nobody';
    nobody.data.object.payment_intent = null;
    // Signed for another account, but about our payment.
    const other = { ...(await company.refund(page, 1_000, { quiet: true })).event, account: OTHER };
    await arrive(event, nobody, other);
    await post();
    expect(await states()).toMatchObject({
      [event.id]: 'amount',
      evt_nobody: 'no_gift',
      [other.id]: 'other_account',
    });
    expect(await book()).toHaveLength(1);
  });
});

describe('any order', () => {
  it('gives the same book, with every message sent two or three times', async () => {
    let seed = 7;
    const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    const totals: string[] = [];
    for (let round = 0; round < 6; round += 1) {
      const kept = await gift(1_500);
      const back = await gift(2_500);
      const fought = await gift(3_500);
      const events = [
        await company.pay(kept.page, { quiet: true }),
        await company.pay(back.page, { quiet: true }),
        await company.pay(fought.page, { quiet: true }),
      ];
      const { event, row } = await company.refund(back.page, 2_500, { quiet: true });
      const { event: dispute } = await company.dispute(fought.page, { quiet: true });
      events.push(event, dispute, await company.failRefund(ACCOUNT, row, { quiet: true }));
      const queue = [...events, ...events, ...events.slice(0, 3)]
        .map((e) => ({ e, at: random() }))
        .sort((a, b) => a.at - b.at)
        .map(({ e }, i) => (i % 2 ? e : { ...e, id: `${e.id}_${String(i)}` }));
      while (queue.length) {
        await arrive(...queue.splice(0, 1 + Math.floor(random() * 4)));
        await post();
      }
      expect(Object.values(await states()).filter((s) => s !== 'done')).toEqual([]);
      const all = await as<{ kind: string; n: number; held: number }>(
        `select j.kind, count(*)::int as n, sum(l.pence)::int as held from finance.journal j
           join finance.line l on l.journal_id = j.id and l.account = 'provider'
          where j.gift_id = any($1) group by 1 order by 1`,
        [[kept.id, back.id, fought.id]],
      );
      totals.push(JSON.stringify(all.map((r) => [r.kind, r.n, r.held])));
      const rows = [await giftRow(kept.id), await giftRow(back.id), await giftRow(fought.id)];
      expect(rows.map((r) => r?.returned_pence)).toEqual([0, 0, 3_500]);
    }
    expect(new Set(totals)).toEqual(
      new Set([
        JSON.stringify([
          ['dispute', 1, -3_500],
          ['gift', 3, 7_500],
          ['refund', 1, -2_500],
          ['refund_failed', 1, 2_500],
        ]),
      ]),
    );
  }, 60_000);
});

describe('a deposit', () => {
  const all = async () => {
    await arrive(...company.events(ACCOUNT));
    return post();
  };

  it('reaches the bank whole for zakat, with the fee from the general fund', async () => {
    const { page } = await gift(10_000);
    await company.pay(page, { quiet: true });
    const row = await company.deposit(ACCOUNT, { quiet: true, day: '2027-07-07' });
    expect(await all()).toMatchObject({ posted: 1 });
    // 1.2% and 20p, as the stand-in takes it.
    expect((await book(`j.source = 'deposit:${row.id}'`))[0]).toEqual({
      kind: 'deposit',
      source: `deposit:${row.id}`,
      booked: '2027-07-07',
      lines: {
        'Zakat provider': -10_000,
        'Zakat bank': 10_000,
        'General fund bank': -140,
        'General fund fees': 140,
      },
    });
    // The balance with the company is explained to the penny.
    const [left] = await as<{ held: string }>(
      `select sum(pence) as held from finance.line where account = 'provider'`,
    );
    expect(Number(left?.held)).toBe(0);
    expect(await all()).toEqual({});
  });

  it('stays open until somebody says what an unknown movement was', async () => {
    const { page } = await gift(5_000);
    await company.pay(page, { quiet: true });
    const fee = company.adjust(ACCOUNT, -300);
    const row = await company.deposit(ACCOUNT, { quiet: true });
    await all();
    expect(await deposits()).toEqual([{ id: row.id, status: 'open', problem: null }]);
    expect(await book(`j.kind = 'deposit' and ${NEW}`)).toEqual([]);
    await explain(fee.id, 300);
    expect(await post()).toEqual({ posted: 1 });
    expect(await deposits()).toEqual([{ id: row.id, status: 'posted', problem: null }]);
  });
  /** The two people explain one movement. */
  const explain = (item: string, pence: number, account = 'fees') =>
    atSite(
      w.t.admin,
      'a1',
      async (c) => {
        const be = (who: string | undefined) =>
          c.query(`select set_config('app.actor_id',$1,true), set_config('app.time',$2,true)`, [
            who,
            w.now().toISOString(),
          ]);
        await be(id.tre);
        const { rows } = await c.query<{ id: string }>(
          `insert into finance.entry (org_id, mosque_id, kind, purpose, pence, item_id, item_account, prepared_by, prepared_at)
           values ($1,$2,'provider_item','Explained by two people',$3,$4,$5,$6,$7) returning id`,
          [A1.orgId, A1.mosqueId, pence, item, account, id.tre, w.now()],
        );
        await c.query(
          `insert into finance.entry_part (org_id, mosque_id, entry_id, fund_id, pence) values ($1,$2,$3,$4,$5)`,
          [A1.orgId, A1.mosqueId, rows[0]?.id, made.general, pence],
        );
        await be(id.rev);
        await c.query(
          `update finance.entry set reviewed_by = $1, reviewed_at = $2, result = 'approved' where id = $3`,
          [id.rev, w.now(), rows[0]?.id],
        );
      },
      'finance:prepare',
    );

  it('that the bank refuses is in the book both ways, and its money is in a later one', async () => {
    const { page } = await gift(10_000);
    await company.pay(page, { quiet: true });
    const first = await company.deposit(ACCOUNT, { quiet: true });
    const failed = await company.failDeposit(ACCOUNT, first, { quiet: true });
    // The news of the failure comes before the list.
    await arrive(failed);
    expect(await post()).toEqual({ waits: 1 });
    const { page: more } = await gift(2_000);
    await company.pay(more, { quiet: true });
    const second = await company.deposit(ACCOUNT, { quiet: true, day: '2027-07-08' });
    await all();
    await post();
    expect(await deposits()).toEqual([
      { id: first.id, status: 'failed', problem: null },
      { id: second.id, status: 'posted', problem: null },
    ]);
    const lines = (await book(`j.kind like 'deposit%' and ${NEW}`)).map((j) => [j.source, j.lines]);
    expect(lines).toEqual([
      [`deposit:${first.id}`, expect.objectContaining({ 'Zakat bank': 10_000 })],
      [
        `deposit_failed:${first.id}`,
        {
          'Zakat provider': 10_000,
          'Zakat bank': -10_000,
          'General fund provider': -140,
          'General fund bank': 140,
        },
      ],
      [
        `deposit:${second.id}`,
        {
          'Zakat provider': -12_000,
          'Zakat bank': 12_000,
          'General fund provider': 140,
          'General fund bank': -184,
          'General fund fees': 44,
        },
      ],
    ]);
  });

  it('that failed waits as long as somebody needs to explain what was inside', async () => {
    const fee = company.adjust(ACCOUNT, 700);
    const row = await company.deposit(ACCOUNT, { quiet: true });
    await company.failDeposit(ACCOUNT, row, { quiet: true });
    await all();
    w.setNow(new Date(START.getTime() + 10 * DAY));
    expect(await post()).toEqual({ waits: 1 });
    await explain(fee.id, 700, 'donations');
    expect(await post()).toEqual({ posted: 1, done: 1 });
    expect(await deposits()).toMatchObject([{ status: 'failed' }]);
  });

  it('is not posted when the list is wrong by a penny, and says why', async () => {
    const { page } = await gift(1_000);
    await company.pay(page, { quiet: true });
    const row = await company.deposit(ACCOUNT, { quiet: true });
    const events = structuredClone(company.events(ACCOUNT));
    for (const e of events) if (e.data.object.id === row.id) e.data.object.amount = 969;
    await arrive(...events);
    await post();
    expect(await deposits()).toEqual([{ id: row.id, status: 'open', problem: 'sum' }]);
  });

  it('that somebody asked for by hand is for a person, because nobody lists it', async () => {
    const { page } = await gift(1_000);
    await company.pay(page, { quiet: true });
    await company.deposit(ACCOUNT, { quiet: true, automatic: false });
    await all();
    expect(Object.values(await states()).sort()).toEqual(['by_hand', 'done']);
    expect(await deposits()).toEqual([]);
  });

  it('takes a payment that is not ours once a person has explained it, and not twice', async () => {
    const { page } = await gift(3_000);
    const event = await company.pay(page, { quiet: true });
    const row = await company.deposit(ACCOUNT, { quiet: true });
    // The message about the payment is lost.
    await arrive(...company.events(ACCOUNT).filter((e) => e.id !== event.id));
    await post();
    const [item] = await as<{ id: string; source: string }>(
      'select id, source from finance.deposit_item where deposit_id = $1',
      [row.id],
    );
    expect(item?.source).toMatch(/^payment:pi_/);
    await explain(item?.id ?? '', 3_000, 'donations');
    expect(await post()).toEqual({ posted: 1 });
    await arrive(event);
    await post();
    expect((await states())[event.id]).toBe('answered');
    expect(await book(`j.kind = 'gift' and ${NEW}`)).toEqual([]);
  });

  /** What the book says that the payment company still holds. */
  const held = async () =>
    Number(
      (
        await as<{ n: string }>(
          `select sum(pence) as n from finance.line where account = 'provider'`,
        )
      )[0]?.n,
    );
  /** What this test itself put into the book. The example data holds a payment out and Gift Aid. */
  const sums = async () =>
    (
      await as<Record<'held' | 'bank' | 'given', number>>(
        `select coalesce(sum(l.pence) filter (where account = 'provider'), 0)::int as held,
                coalesce(sum(l.pence) filter (where account = 'bank'), 0)::int as bank,
                coalesce(sum(l.pence) filter (where account = 'donations'), 0)::int as given
           from finance.line l join finance.journal j on j.id = l.journal_id where j.source not like '%example%'
              and not exists (select from finance.entry e where j.source = 'entry:' || e.id and e.kind <> 'provider_item')`,
      )
    )[0];
  const cameBack = async () =>
    (
      await as<{ id: string; pence: string }>(
        `select id, pence from finance.deposit_item where source like 'deposit_failed:%'`,
      )
    )[0];

  it('that failed is taken back by the signed list of the later one, when its own message is lost', async () => {
    const { page } = await gift(10_000);
    await company.pay(page, { quiet: true });
    const first = await company.deposit(ACCOUNT, { quiet: true });
    await all();
    await post();
    const late = await company.failDeposit(ACCOUNT, first, { quiet: true });
    const second = await company.deposit(ACCOUNT, { quiet: true });
    await arrive(...company.events(ACCOUNT).filter((e) => e.id !== late.id));
    await post();
    // Nobody is asked, so nobody can count the same gift as new money.
    const right = { held: 0, bank: Number(second.amount), given: -10_000 };
    expect(await sums()).toEqual(right);
    expect((await deposits()).map((d) => d.status).sort()).toEqual(['failed', 'posted']);
    const item = await cameBack();
    await expect(explain(item?.id ?? '', 9_860, 'donations')).rejects.toThrow('entry_item');
    await arrive(late);
    await post();
    expect((await states())[late.id]).toBe('done');
    expect(await sums()).toEqual(right);
  });

  it('that failed is taken back also when its list came after an explanation', async () => {
    const { page } = await gift(10_000);
    await company.pay(page, { quiet: true });
    const first = await company.deposit(ACCOUNT, { quiet: true });
    await company.failDeposit(ACCOUNT, first, { quiet: true });
    const second = await company.deposit(ACCOUNT, { quiet: true });
    // The message with the list of the first one is lost for some days.
    const about = (e: StandInEvent) => e.data.object.id === first.id && e.type !== 'payout.failed';
    await arrive(...company.events(ACCOUNT).filter((e) => !about(e)));
    await post();
    w.setNow(new Date(START.getTime() + 4 * DAY));
    const item = await cameBack();
    await explain(item?.id ?? '', Math.abs(Number(item?.pence)), 'donations');
    await post();
    expect((await deposits()).map((d) => d.status)).toEqual(['posted']);
    expect(Object.values(await states())).toContain('nothing_to_match');
    await arrive(...company.events(ACCOUNT).filter(about));
    await post();
    // It went back on the day that the company said.
    expect(await book(`j.kind = 'deposit_failed' and ${NEW}`)).toMatchObject([
      { source: `deposit_failed:${first.id}`, booked: '2027-07-05' },
    ]);
    // The gift counts twice, as two people said, but no fund can spend money that never came.
    expect((await deposits()).map((d) => d.status).sort()).toEqual(['failed', 'posted']);
    expect((await sums())?.bank).toBe(Number(second.amount));
  });

  it('that failed is taken back when its list could not be read for days', async () => {
    const { page } = await gift(10_000);
    await company.pay(page, { quiet: true });
    await company.failDeposit(ACCOUNT, await company.deposit(ACCOUNT, { quiet: true }), {
      quiet: true,
    });
    await arrive(...company.events(ACCOUNT));
    // A key without the right to read lists.
    company.fail({ status: 403, code: 'no_right' });
    await post();
    w.setNow(new Date(START.getTime() + 4 * DAY));
    company.fail({ status: 403, code: 'no_right' });
    await post();
    await post();
    expect(Object.values(await states())).toEqual(['done', 'done', 'done']);
    expect(await deposits()).toMatchObject([{ status: 'failed' }]);
    expect((await sums())?.bank).toBe(0);
  });

  it('that failed and never adds up does not keep a later one out of the book', async () => {
    const { page } = await gift(10_000);
    await company.pay(page, { quiet: true });
    const first = await company.deposit(ACCOUNT, { quiet: true });
    await company.failDeposit(ACCOUNT, first, { quiet: true });
    const second = await company.deposit(ACCOUNT, { quiet: true, day: '2027-07-08' });
    const events = structuredClone(company.events(ACCOUNT));
    for (const e of events)
      if (e.data.object.id === first.id) e.data.object.amount = Number(e.data.object.amount) - 1;
    await arrive(...events);
    await post();
    const item = await cameBack();
    await explain(item?.id ?? '', Math.abs(Number(item?.pence)), 'donations');
    await post();
    expect(await deposits()).toEqual([
      { id: first.id, status: 'open', problem: 'sum' },
      { id: second.id, status: 'posted', problem: null },
    ]);
    expect((await sums())?.bank).toBe(Number(second.amount));
  });

  it('that failed is not explained while it still waits itself, and then comes by itself', async () => {
    const { page } = await gift(10_000);
    await company.pay(page, { quiet: true });
    const fee = company.adjust(ACCOUNT, -700);
    const first = await company.deposit(ACCOUNT, { quiet: true });
    await company.failDeposit(ACCOUNT, first, { quiet: true });
    await company.deposit(ACCOUNT, { quiet: true });
    await all();
    await post();
    const item = await cameBack();
    const amount = Math.abs(Number(item?.pence));
    await expect(explain(item?.id ?? '', amount, 'donations')).rejects.toThrow('entry_item');
    await explain(fee.id, 700, 'fees');
    await post();
    expect((await deposits()).map((d) => d.status)).toEqual(['failed', 'posted']);
    expect(await held()).toBe(0);
  });
});

describe('when a message or the company is missing', () => {
  it('finds a lost message within the hour, once', async () => {
    const { page } = await gift(1_000);
    const event = await company.pay(page, { quiet: true });
    w.setNow(new Date(START.getTime() + 2 * DAY));
    expect(await w.worker.round()).toMatchObject({ failed: 0, foundPayments: 1 });
    expect(await w.worker.round()).toMatchObject({ foundPayments: 0 });
    await w.worker.moneyRounds();
    expect(await states()).toEqual({ [event.id]: 'done' });
    expect(await book()).toHaveLength(1);
    const kept = JSON.stringify(await as('select * from finance.event'));
    expect(kept).not.toMatch(/Payername|payer-secret/);
  });

  it('looks back a month once a day, which also fills the gap after a restore', async () => {
    const { page } = await gift(1_000);
    await company.pay(page, { quiet: true });
    w.setNow(new Date('2027-07-25T12:17:00Z'));
    expect(await w.worker.round()).toMatchObject({ foundPayments: 0 });
    w.setNow(new Date('2027-07-26T03:17:00Z'));
    expect(await w.worker.round()).toMatchObject({ foundPayments: 1 });
  });

  it('tries again later when the company does not answer, and writes no secret in a log', async () => {
    const { page } = await gift(1_000);
    await company.pay(page, { quiet: true });
    const row = await company.deposit(ACCOUNT, { quiet: true });
    await arrive(...company.events(ACCOUNT));
    company.fail(...[1, 2, 3].map(() => ({ status: 500, code: 'api_down' })));
    expect(await post()).toEqual({ done: 1, failed: 1 });
    const log = w.logs.join('');
    expect(log).toMatch(/PaymentsUnavailable.*api_down/);
    expect(log).not.toMatch(/standin|whsec|cs_test|pi_Stand|"pence"/);
    expect(await post()).toEqual({ done: 1, posted: 1 });
    expect(await deposits()).toEqual([{ id: row.id, status: 'posted', problem: null }]);
  });

  it('keeps a deposit waiting while its account has no key here', async () => {
    await company.deposit(ACCOUNT, { quiet: true });
    await arrive(...company.events(ACCOUNT).map((e) => ({ ...e, account: 'acct_ExampleNoKey' })));
    await post();
    expect(Object.values(await states())).toEqual(['waiting']);
    expect(w.logs.join('')).toContain('no_key');
  });
});

describe('payment pages', () => {
  const stop = () =>
    atSite(
      w.t.admin,
      'a1',
      async (c) => {
        await c.query(`select set_config('app.actor_id',$1,true), set_config('app.time',$2,true)`, [
          id.tre,
          w.now().toISOString(),
        ]);
        await c.query(
          'update finance.campaign set stopped_at = $1, stopped_by = $2 where id = $3',
          [w.now(), id.tre, made.campaign],
        );
      },
      'finance:prepare',
    );
  const status = (page: string) => company.session(page).status;

  it('stay open as long as giving is open', async () => {
    const { page } = await gift(1_000);
    await w.worker.moneyRounds();
    expect(status(page)).toBe('open');
  });

  it('close when the campaign is stopped, and one that was paid still counts', async () => {
    const { id: open, page } = await gift(1_000);
    const { id: paid, page: done } = await gift(2_000);
    const event = await company.pay(done, { quiet: true });
    await stop();
    await w.worker.handle({ event: await w.event('a1', 'money.changed', {}) });
    expect([status(page), status(done)]).toEqual(['expired', 'complete']);
    expect(await giftRow(open)).toMatchObject({ status: 'expired' });
    // Somebody went through this page, so it is not marked as run out while its message is awaited.
    expect(await giftRow(paid)).toMatchObject({ status: 'started' });
    // It was paid before the stop, so the money is the charity's and goes into the book.
    await arrive(event);
    await w.worker.handle({ event: await w.event('a1', 'money.arrived', {}) });
    expect(await giftRow(paid)).toMatchObject({ status: 'paid' });
    // Nobody is asked about them again.
    const calls = company.calls.length;
    await w.worker.moneyRounds();
    expect(company.calls).toHaveLength(calls);
  });

  it('close when the campaign runs out, giving is switched off or the mosque is suspended', async () => {
    const { page: last } = await gift(1_000);
    await w.t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [
      IDS.a1,
    ]);
    await w.worker.moneyRounds();
    expect(status(last)).toBe('expired');
    await w.t.admin.query(`update registry.mosque set status = 'listed' where id = $1`, [IDS.a1]);

    const { page } = await gift(1_000);
    await w.worker.moneyRounds();
    expect(status(page)).toBe('open');
    const end = await as<{ at: Date }>(
      'select closes_at as at from finance.campaign where id = $1',
      [made.campaign],
    );
    const closes = end[0]?.at ?? START;
    w.setNow(new Date(closes.getTime() - 60_000));
    const { page: late } = await gift(1_000);
    await w.worker.moneyRounds();
    expect(status(late)).toBe('open');
    w.setNow(closes);
    await w.worker.moneyRounds();
    expect(status(late)).toBe('expired');
  });

  const change = (text: string, values: unknown[]) =>
    atSite(
      w.t.admin,
      'a1',
      async (c) => {
        await c.query(`select set_config('app.actor_id',$1,true), set_config('app.time',$2,true)`, [
          id.tre,
          w.now().toISOString(),
        ]);
        await c.query(text, values);
      },
      'finance:prepare',
    );
  it.each([
    ['its fund is closed', () => made.zakat],
    ['the fund that pays its fees is closed', () => made.general],
  ])('close when %s', async (_, which) => {
    const { page } = await gift(1_000);
    await change('update finance.fund set closed_at = $1 where id = $2', [w.now(), which()]);
    await w.worker.moneyRounds();
    expect(status(page)).toBe('expired');
  });

  it('close when the charity’s account has changed', async () => {
    const { page } = await gift(1_000);
    await change('update finance.recipient set ended_at = $1 where id = $2', [
      w.now(),
      made.recipient,
    ]);
    await w.worker.moneyRounds();
    expect(status(page)).toBe('expired');
  });

  it('close when the whole operator is suspended, and nobody there is written to', async () => {
    const { page } = await gift(1_000);
    expect(await w.worker.database.sites()).toHaveLength(3);
    await w.t.admin.query(`update registry.organisation set status = 'suspended' where id = $1`, [
      A1.orgId,
    ]);
    await w.worker.moneyRounds();
    expect(status(page)).toBe('expired');
    expect(await w.worker.database.sites()).toEqual([siteOf('b1')]);
  });

  it('close ten at a time, and one that cannot be closed does not keep the others open', async () => {
    const pages: string[] = [];
    for (let i = 0; i < 25; i++) pages.push((await gift(100)).page);
    const real = Object.getOwnPropertyDescriptor(Provider.prototype, 'closePage')?.value as (
      this: Provider,
      ref: string,
    ) => ReturnType<Provider['closePage']>;
    let [running, most] = [0, 0];
    const close = vi.spyOn(Provider.prototype, 'closePage').mockImplementation(async function (
      this: Provider,
      ref: string,
    ) {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1;
      if (ref === pages[3]) throw new Error('no answer');
      return real.call(this, ref);
    });
    await stop();
    await w.worker.moneyRounds();
    expect(most).toBe(10);
    const still = () => pages.filter((p) => status(p) === 'open');
    expect(still()).toEqual([pages[3]]);
    const waiting = () => as(`select id from finance.gift where status = 'started'`);
    expect(await waiting()).toHaveLength(1);
    expect(w.logs.join('')).toContain('"what":"page"');
    close.mockRestore();
    await w.worker.moneyRounds();
    expect([still(), await waiting()]).toEqual([[], []]);
  });

  it('wait until the money that has arrived is in the book', async () => {
    const { id: paid, page: done } = await gift(2_000);
    await gift(1_000);
    await arrive(await company.pay(done, { quiet: true }));
    await stop();
    const seen: (string | undefined)[] = [];
    const close = vi.spyOn(Provider.prototype, 'closePage').mockImplementation(async () => {
      seen.push((await giftRow(paid))?.status);
      return 'closed';
    });
    await w.worker.handle({ event: await w.event('a1', 'money.arrived', {}) });
    close.mockRestore();
    expect(seen).toEqual(['paid']);
  });

  it('that are booked as paid while they are closed stay paid, and the others still close', async () => {
    const { id: paid, page: done } = await gift(2_000);
    const { id: open } = await gift(1_000);
    await stop();
    const close = vi.spyOn(Provider.prototype, 'closePage').mockImplementation(async (ref) => {
      if (ref === done) {
        await arrive(await company.pay(done, { quiet: true }));
        await post();
      }
      return 'closed';
    });
    expect(await w.worker.moneyRounds()).not.toHaveProperty('failed');
    close.mockRestore();
    expect(await giftRow(paid)).toMatchObject({ status: 'paid' });
    expect(await giftRow(open)).toMatchObject({ status: 'expired' });
  });

  it('that ran out by themselves are not asked about twice', async () => {
    const { id: ended, page } = await gift(1_000);
    await new Payments(Settings.parse(company.settings)).for(ACCOUNT)?.closePage(page);
    await stop();
    await w.worker.moneyRounds();
    expect(await giftRow(ended)).toMatchObject({ status: 'expired' });
  });

  it('of the other mode, test or real, are left alone, and so is their book', async () => {
    const { page } = await gift(1_000);
    await arrive(await company.pay(page, { quiet: true }));
    // Its charity was entered for real money, and this worker has a key for test mode.
    await w.t.admin.query('alter table finance.recipient disable trigger user');
    await w.t.admin.query('update finance.recipient set test = false');
    const calls = company.calls.length;
    await w.worker.moneyRounds();
    expect(await w.worker.handle({ event: await w.event('a1', 'money.arrived', {}) })).toEqual({
      skipped: 'nothing_to_do',
    });
    expect(company.calls).toHaveLength(calls);
    expect(await book()).toEqual([]);
  });

  it('are not asked about again once none of them can be open', async () => {
    const { page } = await gift(1_000);
    await stop();
    w.setNow(new Date(START.getTime() + 41 * 60_000));
    await w.worker.moneyRounds();
    expect(company.calls.filter((c) => c.what.includes(page))).toEqual([]);
  });

  it('do not matter to refunds: a suspended mosque still books them', async () => {
    const { id: giftId, page } = await gift(1_000);
    await company.pay(page, { quiet: true });
    await company.refund(page, 1_000, { quiet: true });
    await arrive(...company.events(ACCOUNT));
    await w.t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [
      IDS.a1,
    ]);
    await w.worker.moneyRounds();
    expect(await giftRow(giftId)).toMatchObject({ status: 'paid', returned_pence: 1_000 });
    await w.worker.round();
    expect(w.outgoing).toEqual([]);
  });
});

describe('what staff hear about it', () => {
  const mails = () =>
    w.outgoing.filter((m) => !m.key.startsWith('gap:')).sort((a, b) => a.to.localeCompare(b.to));
  const prepare = (who: string | undefined, name: string) =>
    atSite(
      w.t.admin,
      'a1',
      async (c) => {
        await c.query(`select set_config('app.actor_id',$1,true), set_config('app.time',$2,true)`, [
          who,
          w.now().toISOString(),
        ]);
        const key = crypto.randomUUID();
        await c.query(
          `insert into finance.fund (id, org_id, mosque_id, name, kind, rules, fees_from, gift_aid_to, prepared_by, prepared_at)
           values ($1,$2,$3,$4,'general','For testing',$1,$1,$5,$6)`,
          [key, A1.orgId, A1.mosqueId, name, who, w.now()],
        );
      },
      'finance:prepare',
    );

  it('is that something waits: once a day, to those who can check it', async () => {
    await w.worker.round();
    // The example statement is not ready, so nothing waits yet.
    expect(mails()).toEqual([]);
    await prepare(id.both, 'Winter food');
    await w.worker.round();
    await w.worker.round();
    expect(mails().map((m) => m.to.split('@')[0])).toEqual(['rev']);
    const [mail] = mails();
    expect(mail?.text).toContain(`http://staff.localhost:3000/sites/${IDS.a1}/money`);
    expect(`${mail?.subject ?? ''} ${mail?.text ?? ''}`).not.toMatch(
      /Winter|fund|£|gift|donation|treasurer/i,
    );
    w.setNow(new Date(START.getTime() + DAY));
    await prepare(id.tre, 'Summer food');
    w.outgoing.length = 0;
    await w.worker.round();
    expect(mails().map((m) => m.to.split('@')[0])).toEqual(['both', 'rev']);
    // Nobody is woken for it.
    w.setNow(new Date('2027-07-08T02:17:00+01:00'));
    w.outgoing.length = 0;
    await w.worker.round();
    expect(mails()).toEqual([]);
  });

  it('is still that something waits after giving is switched off', async () => {
    await as(`update registry.module_state set enabled = false where module = 'finance'`);
    await prepare(id.tre, 'Winter food');
    await w.worker.round();
    expect(mails().map((m) => m.to.split('@')[0])).toEqual(['both', 'rev']);
  });

  it('is that something needs an explanation: a message that fits nothing, or an old deposit', async () => {
    const { page } = await gift(1_000);
    company.adjust(ACCOUNT, -100);
    await company.pay(page, { quiet: true });
    await company.deposit(ACCOUNT, { quiet: true });
    await arrive(...company.events(ACCOUNT));
    await w.worker.moneyRounds();
    await w.worker.round();
    expect(mails()).toEqual([]);
    w.setNow(new Date(START.getTime() + 3 * DAY + HOUR));
    await w.worker.round();
    expect(mails().map((m) => m.to.split('@')[0])).toEqual(['both', 'tre']);
    expect(mails()[0]?.text).not.toMatch(/deposit|bank|£|payment company/i);
    // Refunds and deposits go on after giving is switched off, and so do their questions.
    await as(`update registry.module_state set enabled = false where module = 'finance'`);
    w.setNow(new Date(START.getTime() + 4 * DAY + HOUR));
    w.outgoing.length = 0;
    await w.worker.round();
    expect(mails().map((m) => m.to.split('@')[0])).toEqual(['both', 'tre']);
    // A list that never adds up cannot be answered, so nobody is asked about it for ever.
    for (const [days, asked] of [
      [29, ['both', 'tre']],
      [31, []],
    ] as const) {
      w.setNow(new Date(START.getTime() + days * DAY + HOUR));
      w.outgoing.length = 0;
      await w.worker.round();
      expect(
        mails().map((m) => m.to.split('@')[0]),
        String(days),
      ).toEqual(asked);
    }
  });
});
