/**
 * A payment company for tests and for development. It keeps pages, payments, refunds, disputes and
 * deposits in memory, and signs its messages with the company's own library. Stripe's stripe-mock
 * was looked at first: it keeps no state and sends no messages, so a replay, a late refund or a
 * deposit cannot be tried with it.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Stripe } from 'stripe';

type Row = Record<string, unknown> & { id: string };
interface Session extends Row {
  status: 'open' | 'complete' | 'expired';
  amount_total: number;
  client_reference_id: string;
  success_url: string;
  cancel_url: string;
  expires_at: number;
  payment_intent: string | null;
}
interface Movement extends Row {
  amount: number;
  fee: number;
  net: number;
  reporting_category: string;
  source: unknown;
  payout: string | null;
}
export interface StandInEvent {
  id: string;
  type: string;
  created: number;
  livemode: boolean;
  data: { object: Row };
}
interface Account {
  id: string;
  key: string;
  webhook: string;
  sessions: Map<string, Session>;
  movements: Movement[];
  events: StandInEvent[];
  answers: Map<string, { body: string; row: unknown }>;
}
export interface StandInOptions {
  accounts: string[];
  port?: number;
  /** Where messages go, with the account at the end. Without it they are only kept. */
  notify?: string;
  now?: () => Date;
}
export type StandIn = Awaited<ReturnType<typeof startStandIn>>;

const FEE = (pence: number) => Math.round(pence * 0.012) + 20;

export async function startStandIn(options: StandInOptions) {
  const now = options.now ?? (() => new Date());
  const seconds = () => Math.floor(now().getTime() / 1000);
  let made = 0;
  const id = (start: string) => `${start}_StandIn${String((made += 1)).padStart(6, '0')}`;
  // Put together here, so that nothing in this file looks like a real key.
  const secretOf = (account: string) => ['whsec', `standin${account.slice(5)}`].join('_');
  const accounts = new Map<string, Account>(
    options.accounts.map((account) => [
      account,
      {
        id: account,
        key: ['rk', 'test', `standin${account.slice(5)}`].join('_'),
        webhook: secretOf(account),
        sessions: new Map(),
        movements: [],
        events: [],
        answers: new Map(),
      },
    ]),
  );
  /** Every call that came in, so that a test can see what was asked and what never was. */
  const calls: { account: string; what: string; body: Record<string, unknown> }[] = [];
  const failures: { status: number; code: string }[] = [];

  const find = (account: string) => {
    const found = accounts.get(account);
    if (!found) throw new Error(`The stand-in has no account ${account}`);
    return found;
  };
  /** The account and the page, whoever asks. */
  const page = (session: string) => {
    for (const a of accounts.values()) {
      const s = a.sessions.get(session);
      if (s) return { a, s };
    }
    throw new Error(`The stand-in has no page ${session}`);
  };
  const move = (a: Account, amount: number, fee: number, category: string, source: unknown) => {
    const row: Movement = {
      id: id('txn'),
      object: 'balance_transaction',
      amount,
      fee,
      net: amount - fee,
      currency: 'gbp',
      reporting_category: category,
      type: category,
      source,
      payout: null,
      created: seconds(),
    };
    a.movements.push(row);
    return row;
  };

  /** One message as the company signs it: the exact bytes, and the header over them. */
  function sign(account: string, event: StandInEvent, o: { secret?: string; at?: number } = {}) {
    const body = JSON.stringify(event);
    const signature = Stripe.webhooks.generateTestHeaderString({
      payload: body,
      secret: o.secret ?? find(account).webhook,
      timestamp: o.at ?? Math.floor(Date.now() / 1000),
    });
    return { body, signature };
  }
  /** Post one message. It answers with the status it got back. */
  async function send(account: string, event: StandInEvent): Promise<number> {
    const url = options.notify;
    if (!url) return 0;
    const { body, signature } = sign(account, event);
    const response = await fetch(url.replace('{account}', account), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      body,
    });
    return response.status;
  }
  /** Keep a message, and post it unless the test holds it back. */
  async function tell(a: Account, type: string, object: Row, quiet = false) {
    const event: StandInEvent = {
      id: id('evt'),
      type,
      created: seconds(),
      livemode: false,
      data: { object: structuredClone(object) },
    };
    Object.assign(event, { object: 'event', api_version: null, pending_webhooks: 1 });
    a.events.push(event);
    const status = quiet ? 0 : await send(a.id, event);
    // The company tries again for days. Here nobody would notice, so it stops at once.
    if (status >= 300) throw new Error(`The platform answered ${String(status)} to ${type}`);
    return event;
  }

  async function pay(session: string, o: { quiet?: boolean; pence?: number } = {}) {
    const { a, s } = page(session);
    if (s.status !== 'open' || s.expires_at <= seconds()) throw new Error('This page is closed');
    s.status = 'complete';
    s.payment_status = 'paid';
    s.payment_intent = id('pi');
    s.amount_total = o.pence ?? s.amount_total;
    const charge = { id: id('ch'), object: 'charge', payment_intent: s.payment_intent };
    move(a, s.amount_total, FEE(s.amount_total), 'charge', charge);
    // A real message holds much more, such as who paid. A test looks for these words afterwards.
    s.customer_details = { name: 'Payername Secret', email: 'payer-secret@example.org' };
    return tell(a, 'checkout.session.completed', s, o.quiet);
  }
  async function expire(session: string, o: { quiet?: boolean } = {}) {
    const { a, s } = page(session);
    s.status = 'expired';
    return tell(a, 'checkout.session.expired', s, o.quiet);
  }
  async function refund(session: string, pence: number, o: { quiet?: boolean } = {}) {
    const { a, s } = page(session);
    const row: Row = {
      id: id('re'),
      object: 'refund',
      amount: pence,
      currency: 'gbp',
      payment_intent: s.payment_intent,
      status: 'succeeded',
      failure_balance_transaction: null,
    };
    row.balance_transaction = move(a, -pence, 0, 'refund', row).id;
    const event = await tell(a, 'refund.created', row, o.quiet);
    return { event, row };
  }
  /** The payer's bank did not take the refund, so the money is back in the balance. */
  async function failRefund(account: string, row: Row, o: { quiet?: boolean } = {}) {
    const a = find(account);
    row.status = 'failed';
    row.failure_balance_transaction = move(a, Number(row.amount), 0, 'refund_failure', row).id;
    return tell(a, 'refund.failed', row, o.quiet);
  }
  async function dispute(session: string, o: { quiet?: boolean } = {}) {
    const { a, s } = page(session);
    const row: Row = {
      id: id('dp'),
      object: 'dispute',
      amount: s.amount_total,
      currency: 'gbp',
      payment_intent: s.payment_intent,
      balance_transactions: [],
    };
    const taken = move(a, -s.amount_total, 2000, 'dispute', { id: row.id, object: 'dispute' });
    row.balance_transactions = [taken];
    const event = await tell(a, 'charge.dispute.funds_withdrawn', row, o.quiet);
    return { event, row };
  }
  async function winDispute(account: string, row: Row, o: { quiet?: boolean } = {}) {
    const a = find(account);
    const back = move(a, Number(row.amount), 0, 'dispute_reversal', { id: row.id });
    row.balance_transactions = [...(row.balance_transactions as unknown[]), back];
    return tell(a, 'charge.dispute.funds_reinstated', row, o.quiet);
  }
  /** Something the company did by itself, such as a monthly fee. */
  const adjust = (account: string, pence: number, category = 'other_adjustment') =>
    move(find(account), pence, 0, category, null);
  /** Send all that is in the balance to the bank. */
  async function deposit(
    account: string,
    o: { quiet?: boolean; automatic?: boolean; day?: string } = {},
  ) {
    const a = find(account);
    const inside = a.movements.filter((m) => m.payout === null);
    const amount = inside.reduce((n, m) => n + m.net, 0);
    const day = o.day ?? now().toISOString().slice(0, 10);
    const row: Row = {
      id: id('po'),
      object: 'payout',
      amount,
      currency: 'gbp',
      arrival_date: Date.parse(`${day}T00:00:00Z`) / 1000,
      automatic: o.automatic ?? true,
      status: 'paid',
    };
    for (const m of inside) m.payout = row.id;
    const own = move(a, -amount, 0, 'payout', row);
    own.payout = row.id;
    await tell(a, 'payout.paid', row, o.quiet);
    if (row.automatic) await tell(a, 'payout.reconciliation_completed', row, o.quiet);
    return row;
  }
  async function failDeposit(account: string, row: Row, o: { quiet?: boolean } = {}) {
    const a = find(account);
    row.status = 'failed';
    move(a, Number(row.amount), 0, 'payout_reversal', { id: row.id, object: 'payout' });
    return tell(a, 'payout.failed', row, o.quiet);
  }

  const server = createServer((request, response) => {
    void answer(request, response).catch((error: unknown) => {
      reply(response, 500, { error: { type: 'api_error', message: String(error) } });
    });
  });
  async function answer(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://stand-in');
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString();
    if (url.pathname.startsWith('/pay/')) return hosted(request, response, url, text);

    const key = request.headers.authorization?.replace('Bearer ', '');
    const a = [...accounts.values()].find((x) => x.key === key);
    if (!a) return refuse(response, 401, 'api_key_invalid', 'authentication_error');
    const body = fromForm(text || url.search.slice(1));
    calls.push({ account: a.id, what: `${request.method ?? ''} ${url.pathname}`, body });
    const failure = failures.shift();
    if (failure) return refuse(response, failure.status, failure.code, 'api_error');

    const [, , ...path] = url.pathname.split('/');
    const again = request.headers['idempotency-key'];
    if (request.method === 'POST' && typeof again === 'string') {
      const before = a.answers.get(again);
      if (before && before.body !== text)
        return refuse(response, 400, 'idempotency_key_in_use', 'idempotency_error');
      if (before) return reply(response, 200, before.row);
    }
    const done = (row: unknown) => {
      if (typeof again === 'string') a.answers.set(again, { body: text, row });
      return reply(response, 200, row);
    };
    if (request.method === 'POST' && path.join('/') === 'checkout/sessions') {
      const expires = Number(body.expires_at);
      if (!(expires >= seconds() + 1800 && expires <= seconds() + 86_400))
        return refuse(response, 400, 'expires_at');
      return done(open(a, body));
    }
    if (path[0] === 'checkout' && path[2]) {
      const session = a.sessions.get(path[2]);
      if (!session) return refuse(response, 404, 'resource_missing');
      if (request.method === 'GET') return reply(response, 200, session);
      if (path[3] === 'expire') {
        if (session.status !== 'open') return refuse(response, 400, 'session_not_open');
        await expire(session.id);
        return done(session);
      }
    }
    if (request.method === 'GET' && path[0] === 'events') {
      const since = Number((body.created as { gte?: string } | undefined)?.gte ?? 0);
      const types = Object.values((body.types as Record<string, string> | undefined) ?? {});
      const found = a.events.filter((e) => e.created >= since && types.includes(e.type));
      return list(response, found.reverse(), body);
    }
    if (request.method === 'GET' && path[0] === 'balance_transactions')
      return list(
        response,
        a.movements.filter((m) => m.payout === body.payout),
        body,
      );
    // Anything else is something the platform must never ask for.
    return refuse(response, 403, 'more_permissions_required');
  }
  function open(a: Account, body: Record<string, unknown>): Session {
    const items = body.line_items as Record<string, { price_data: Record<string, unknown> }>;
    const price = items['0']?.price_data ?? {};
    const product = price.product_data as { name: string; description: string };
    const ref = id('cs_test');
    const session: Session = {
      id: ref,
      object: 'checkout.session',
      url: `${address()}/pay/${ref}`,
      status: 'open',
      payment_status: 'unpaid',
      amount_total: Number(price.unit_amount),
      currency: price.currency,
      client_reference_id: String(body.client_reference_id),
      success_url: String(body.success_url),
      cancel_url: String(body.cancel_url),
      expires_at: Number(body.expires_at),
      payment_intent: null,
      livemode: false,
      purpose: `${product.name}, ${product.description}`,
    };
    a.sessions.set(ref, session);
    return session;
  }
  /** The page that a payer sees. In a test it says plainly that it is not real. */
  async function hosted(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    text: string,
  ) {
    const session = page(url.pathname.slice(5)).s;
    if (request.method === 'POST') {
      if (session.status === 'open' && text.includes('pay')) await pay(session.id);
      response.writeHead(303, { location: session.success_url }).end();
      return;
    }
    const closed = session.status !== 'open' || session.expires_at <= seconds();
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(
      `<!doctype html><html lang="en"><title>Stand-in payment page</title><main>
       <h1>Stand-in payment page</h1><p>No money moves here.</p>
       <p>${plain(String(session.purpose))}: £${(session.amount_total / 100).toFixed(2)}</p>
       ${closed ? '<p>This page is closed.</p>' : '<form method="post"><button name="do" value="pay">Pay</button></form>'}
       <a href="${plain(session.cancel_url)}">Go back</a></main></html>`,
    );
  }
  const plain = (text: string) =>
    text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const reply = (response: ServerResponse, status: number, row: unknown) => {
    response
      .writeHead(status, { 'content-type': 'application/json', 'request-id': id('req') })
      .end(JSON.stringify(row));
  };
  const refuse = (
    r: ServerResponse,
    status: number,
    code: string,
    type = 'invalid_request_error',
  ) => reply(r, status, { error: { type, code, message: `Refused: ${code}` } });
  /** Two at a time, so that reading the next part is always tried. */
  const list = (r: ServerResponse, rows: { id: string }[], body: Record<string, unknown>) => {
    const start = rows.findIndex((x) => x.id === body.starting_after) + 1;
    const data = rows.slice(start, start + 2);
    return reply(r, 200, { object: 'list', data, has_more: start + 2 < rows.length });
  };
  const address = () => `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));

  return {
    url: address(),
    /** What the web service and the worker need in their settings. */
    settings: {
      PAYMENTS: JSON.stringify(
        Object.fromEntries(
          [...accounts.values()].map((a) => [a.id, { key: a.key, webhook: a.webhook }]),
        ),
      ),
      PAYMENTS_MODE: 'test',
      PAYMENTS_STAND_IN: address(),
    },
    calls,
    events: (account: string) => find(account).events,
    session: (ref: string) => page(ref).s,
    pay,
    expire,
    refund,
    failRefund,
    dispute,
    winDispute,
    adjust,
    deposit,
    failDeposit,
    sign,
    send,
    tell: (account: string, type: string, object: Row, quiet?: boolean) =>
      tell(find(account), type, object, quiet),
    /** The next calls fail like this. */
    fail: (...next: { status: number; code: string }[]) => void failures.push(...next),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** a[b][0]=c as nested objects, which is how the library writes what it sends. */
function fromForm(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [name, value] of new URLSearchParams(text)) {
    const path = name.replaceAll(']', '').split('[');
    const last = path.pop() ?? '';
    let at = root;
    for (const part of path) at = (at[part] ??= {}) as Record<string, unknown>;
    at[last] = value;
  }
  return root;
}
