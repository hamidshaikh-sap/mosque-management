import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  factsOf,
  NotSigned,
  paymentProblems,
  PAYMENT_SETTINGS,
  Payments,
  PaymentsUnavailable,
  type PageRequest,
  type Provider,
} from './index.js';
import { startStandIn, type StandIn } from './stand-in.js';

const ACCOUNT = 'acct_ExampleNorth';
const GIFT = '0198a000-0000-7000-8000-000000000001';
let company: StandIn;
let provider: Provider;
const Settings = z.object(PAYMENT_SETTINGS);

beforeEach(async () => {
  company = await startStandIn({ accounts: [ACCOUNT, 'acct_ExampleWest'] });
  const found = new Payments(Settings.parse(company.settings)).for(ACCOUNT);
  if (!found) throw new Error('no provider');
  provider = found;
});
afterEach(() => company.close());

const request = (over: Partial<PageRequest> = {}): PageRequest => ({
  gift: GIFT,
  pence: 10_000,
  purpose: 'Zakat',
  charity: 'Example Trust (fictional)',
  language: 'en',
  closesAt: new Date(Date.now() + 35 * 60_000),
  successUrl: 'https://mosques.example.org/m/north/giving/thanks',
  cancelUrl: 'https://mosques.example.org/m/north/giving',
  ...over,
});
const failure = (p: Promise<unknown>) =>
  p.then(
    () => 'allowed',
    (e: unknown) => (e instanceof PaymentsUnavailable ? e.code : String(e)),
  );

describe('a payment page', () => {
  it('asks for cards, one amount in pounds, and names the purpose and the charity', async () => {
    const page = await provider.openPage(request());
    expect(page.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/pay\//);
    expect(company.calls).toHaveLength(1);
    expect(company.calls[0]?.body).toMatchObject({
      mode: 'payment',
      allowed_payment_method_types: { 0: 'card' },
      adaptive_pricing: { enabled: 'false' },
      client_reference_id: GIFT,
      line_items: {
        0: {
          quantity: '1',
          price_data: {
            currency: 'gbp',
            unit_amount: '10000',
            product_data: { name: 'Zakat', description: 'Example Trust (fictional)' },
          },
        },
      },
    });
  });

  it('is the same page when the same gift asks again, and never another amount', async () => {
    const again = request();
    const first = await provider.openPage(again);
    expect(await provider.openPage(again)).toEqual(first);
    expect(await failure(provider.openPage({ ...again, pence: 1 }))).toBe('idempotency_key_in_use');
  });

  it('is not trusted with an address that is no page of theirs', async () => {
    const { PAYMENTS, PAYMENTS_MODE } = Settings.parse(company.settings);
    const real = new Payments({ PAYMENTS, PAYMENTS_MODE }).for(ACCOUNT);
    // The library is replaced here only to answer with a wrong address.
    Object.assign(real as object, {
      stripe: {
        checkout: { sessions: { create: () => Promise.resolve({ id: 'cs_1', url: 'http://x' }) } },
      },
    });
    expect(await failure(real?.openPage(request()) ?? Promise.resolve())).toBe('no_page');
  });

  it('closes once, and a page that was paid stays paid', async () => {
    const page = await provider.openPage(request());
    expect(await provider.closePage(page.ref)).toBe('closed');
    expect(await provider.closePage(page.ref)).toBe('was_not_open');
    await expect(company.pay(page.ref)).rejects.toThrow('closed');
    const paid = await provider.openPage(request({ gift: GIFT.replace(/1$/, '2') }));
    await company.pay(paid.ref);
    expect(await provider.closePage(paid.ref)).toBe('was_not_open');
    expect(company.session(paid.ref).status).toBe('complete');
  });

  it('says nothing about the key or their words when they refuse', async () => {
    company.fail(...Array.from({ length: 6 }, () => ({ status: 500, code: 'lock_timeout' })));
    const error = await provider.openPage(request()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PaymentsUnavailable);
    expect(JSON.stringify(error) + String(error)).not.toMatch(/standin|Refused/);
    expect(error).toMatchObject({ code: 'lock_timeout', requestId: expect.any(String) as string });
  });
});

describe('a message', () => {
  let gifts = 0;
  /** What an account signs with, from the same settings that a server reads. */
  const signsWith = (account: string) => ({
    secret: String(Settings.parse(company.settings).PAYMENTS[account]?.webhook),
  });
  const signed = async (o: { secret?: string; body?: string; at?: number } = {}) => {
    const gift = GIFT.replace(/1$/, String((gifts += 1) % 10));
    const page = await provider.openPage(request({ gift }));
    const event = await company.pay(page.ref, { quiet: true });
    let caught: { body: Buffer; signature: string } | undefined;
    const { createServer } = await import('node:http');
    const server = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on('data', (c: Buffer) => parts.push(c));
      req.on('end', () => {
        caught = {
          body: Buffer.concat(parts),
          signature: String(req.headers['stripe-signature']),
        };
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    await company.send(ACCOUNT, event, { ...o, url: `http://127.0.0.1:${String(port)}` });
    server.close();
    if (!caught) throw new Error('nothing arrived');
    return caught;
  };

  it('is kept as a few facts, with nobody’s name in them', async () => {
    const { body, signature } = await signed();
    expect(body.toString()).toContain('payer-secret@example.org');
    const event = provider.readEvent(body, signature);
    expect(event).toMatchObject({
      type: 'checkout.session.completed',
      facts: { kind: 'paid', pence: 10_000, currency: 'gbp' },
    });
    expect(event?.facts).toHaveProperty('gift', expect.stringMatching(/^0198a000-/));
    expect(JSON.stringify(event)).not.toMatch(/secret/i);
    expect(Object.keys(event?.facts ?? {}).sort()).toEqual(
      ['currency', 'gift', 'kind', 'payment', 'pence', 'session'].sort(),
    );
  });

  it('is refused with another secret, after a change, or when it is old', async () => {
    const other = await signed(signsWith('acct_ExampleWest'));
    expect(() => provider.readEvent(other.body, other.signature)).toThrow(NotSigned);
    const good = await signed();
    const changed = Buffer.from(good.body.toString().replace('10000', '90000'));
    expect(changed.equals(good.body)).toBe(false);
    expect(() => provider.readEvent(changed, good.signature)).toThrow(NotSigned);
    for (const bad of ['', 'x', 't=1,v1=00'])
      expect(() => provider.readEvent(good.body, bad)).toThrow(NotSigned);
    const old = await signed({ at: Math.floor(Date.now() / 1000) - 600 });
    expect(() => provider.readEvent(old.body, old.signature)).toThrow(NotSigned);
  });

  it('of real money is refused by a test key', async () => {
    const page = await provider.openPage(request());
    const event = await company.pay(page.ref, { quiet: true });
    const { Stripe } = await import('stripe');
    const body = JSON.stringify({ ...event, livemode: true });
    const signature = Stripe.webhooks.generateTestHeaderString({
      payload: body,
      ...signsWith(ACCOUNT),
    });
    expect(() => provider.readEvent(Buffer.from(body), signature)).toThrow(NotSigned);
  });

  it('that got lost is found again', async () => {
    const page = await provider.openPage(request());
    await company.pay(page.ref);
    const { row } = await company.refund(page.ref, 4_000);
    await company.failRefund(ACCOUNT, row);
    await company.deposit(ACCOUNT);
    const found = [];
    for await (const event of provider.eventsSince(new Date(Date.now() - 60_000)))
      found.push(event.facts.kind);
    expect(found).toEqual(['deposit', 'refund', 'refund', 'paid']);
    for await (const event of provider.eventsSince(new Date(Date.now() + 60_000)))
      expect.unreachable(event.id);
  });
});

describe('the facts of a message', () => {
  const session = {
    id: 'cs_1',
    client_reference_id: GIFT,
    payment_intent: 'pi_1',
    payment_status: 'paid',
    amount_total: 100,
    currency: 'gbp',
  };
  it('are nothing for a page that was sent off but not paid, or a message we did not ask for', () => {
    expect(
      factsOf('checkout.session.completed', { ...session, payment_status: 'unpaid' }),
    ).toBeNull();
    expect(factsOf('customer.created', { id: 'cus_1', email: 'a@example.org' })).toBeNull();
    expect(factsOf('constructor', {})).toBeNull();
  });
  it('name no gift when the number is not one of ours', () => {
    for (const wrong of [null, undefined, '', 'x', `${GIFT}0`])
      expect(
        factsOf('checkout.session.completed', { ...session, client_reference_id: wrong }),
      ).toMatchObject({ kind: 'paid', gift: null });
  });
  it('are unreadable when the shape is wrong, so that a person looks', () => {
    for (const wrong of [
      {},
      { ...session, amount_total: '100' },
      { ...session, amount_total: 1.5 },
      { ...session, payment_intent: null },
      { ...session, currency: 'GBP£' },
    ])
      expect(factsOf('checkout.session.completed', wrong)).toEqual({ kind: 'unreadable' });
    expect(factsOf('refund.created', null)).toEqual({ kind: 'unreadable' });
  });
  it('say whether a refund has left the balance, and whether it came back', () => {
    const refund = { id: 're_1', payment_intent: { id: 'pi_1' }, amount: 5, currency: 'gbp' };
    expect(factsOf('refund.created', { ...refund, status: 'pending' })).toMatchObject({
      payment: 'pi_1',
      moved: false,
      failed: false,
    });
    expect(
      factsOf('refund.failed', {
        ...refund,
        balance_transaction: 'txn_1',
        failure_balance_transaction: 'txn_2',
      }),
    ).toMatchObject({ moved: true, failed: true });
  });
  it('take a dispute from what moved, not from what was asked', () => {
    const dispute = {
      id: 'dp_1',
      payment_intent: 'pi_1',
      amount: 10_000,
      currency: 'gbp',
      balance_transactions: [
        { amount: -10_000, reporting_category: 'dispute' },
        { amount: 6_000, reporting_category: 'dispute_reversal' },
      ],
    };
    expect(factsOf('charge.dispute.funds_withdrawn', dispute)).toMatchObject({ pence: 10_000 });
    expect(factsOf('charge.dispute.funds_reinstated', dispute)).toMatchObject({
      kind: 'dispute_won',
      pence: 6_000,
    });
  });
  it('wait for the full list of an automatic deposit', () => {
    const payout = {
      id: 'po_1',
      amount: 9_700,
      currency: 'gbp',
      arrival_date: Date.parse('2027-07-08T00:00:00Z') / 1000,
      automatic: true,
    };
    expect(factsOf('payout.paid', payout)).toBeNull();
    expect(factsOf('payout.reconciliation_completed', payout)).toMatchObject({
      kind: 'deposit',
      arrivesOn: '2027-07-08',
    });
    expect(factsOf('payout.paid', { ...payout, automatic: false })).toMatchObject({
      kind: 'deposit',
      automatic: false,
    });
    expect(factsOf('payout.failed', payout)).toMatchObject({ kind: 'deposit_failed' });
  });
});

describe('a deposit', () => {
  it('lists every movement once, under the name it has in the book', async () => {
    const page = await provider.openPage(request());
    const paid = await company.pay(page.ref);
    const { row: refund } = await company.refund(page.ref, 1_000);
    await company.failRefund(ACCOUNT, refund);
    const { row: dispute } = await company.dispute(page.ref);
    await company.winDispute(ACCOUNT, dispute);
    const fee = company.adjust(ACCOUNT, -1_500);
    const payout = await company.deposit(ACCOUNT);
    const { currency, items } = await provider.depositItems(payout.id);
    expect(currency).toBe('gbp');
    expect(items.map((i) => [i.kind, i.pence, i.feePence, i.source])).toEqual([
      ['charge', 10_000, 140, `payment:${String(paid.data.object.payment_intent)}`],
      ['refund', -1_000, 0, `refund:${refund.id}`],
      ['refund_failure', 1_000, 0, `refund_failed:${refund.id}`],
      ['dispute', -10_000, 2_000, `dispute:${dispute.id}`],
      ['dispute_reversal', 10_000, 0, `dispute_won:${dispute.id}`],
      ['other_adjustment', -1_500, 0, `item:${fee.id}`],
    ]);
    expect(items.reduce((n, i) => n + i.pence - i.feePence, 0)).toBe(payout.amount);
  });
});

it('asks for nothing that moves money', async () => {
  const page = await provider.openPage(request());
  await provider.closePage(page.ref);
  const payout = await company.deposit(ACCOUNT);
  await provider.depositItems(payout.id);
  for await (const event of provider.eventsSince(new Date(0))) expect(event.id).toBeTruthy();
  const asked = new Set(company.calls.map((c) => c.what.replace(/cs_\w+/, '…')));
  expect([...asked]).toEqual([
    'POST /v1/checkout/sessions',
    'POST /v1/checkout/sessions/…/expire',
    'GET /v1/balance_transactions',
    'GET /v1/events',
  ]);
});

describe('the settings', () => {
  const key = (kind: string) => [kind, 'example12345'].join('_');
  const text = (key: string, webhook = ['whsec', 'example12345'].join('_')) =>
    JSON.stringify({ [ACCOUNT]: { key, webhook } });
  const wrong = (env: Record<string, unknown>) => {
    const result = Settings.safeParse(env);
    return result.success
      ? paymentProblems({ NODE_ENV: 'production', ...result.data }).map((p) => p.message)
      : result.error.issues.map((i) => i.message);
  };
  it('may be empty, and then no account can take a gift', () => {
    expect(wrong({})).toEqual([]);
    expect(new Payments(Settings.parse({})).for(ACCOUNT)).toBeUndefined();
  });
  it('take restricted keys only, and never show one', () => {
    expect(wrong({ PAYMENTS: text(key('rk_live')) })).toEqual([]);
    for (const bad of [key('sk_live'), key('pk_live'), key('sk_test'), 'x'])
      expect(wrong({ PAYMENTS: text(bad) })).toEqual(['Use a restricted key.']);
    expect(wrong({ PAYMENTS: text(key('rk_live'), 'nothing') })).toEqual([
      'Use the signing secret.',
    ]);
    const result = Settings.safeParse({ PAYMENTS: text(key('sk_live')) });
    expect(JSON.stringify(result.error)).not.toContain('example12345');
    expect(wrong({ PAYMENTS: '{' })).toEqual(['This is not JSON.']);
    expect(wrong({ PAYMENTS: '{"north":{}}' })[0]).toBe('Use one key and one webhook secret.');
  });
  it('never mix play money with real money', () => {
    expect(wrong({ PAYMENTS: text(key('rk_test')) })).toEqual(['Every key must be a live key.']);
    expect(wrong({ PAYMENTS: text(key('rk_live')), PAYMENTS_MODE: 'test' })).toEqual([
      'Every key must be a test key.',
    ]);
    expect(wrong({ PAYMENTS: text(key('rk_test')), PAYMENTS_MODE: 'test' })).toEqual([]);
  });
  it('take the stand-in in tests only', () => {
    const env = { PAYMENTS_MODE: 'test', PAYMENTS_STAND_IN: 'http://127.0.0.1:1' };
    expect(wrong(env)).toEqual(['The stand-in is for tests only.']);
    const read = Settings.parse(env);
    expect(paymentProblems({ NODE_ENV: 'test', ...read })).toEqual([]);
    expect(paymentProblems({ NODE_ENV: 'test', ...read, PAYMENTS_MODE: 'live' })).toHaveLength(1);
  });
});
