import { Stripe } from 'stripe';
import { factsOf, EVENT_TYPES, type Facts } from './facts.js';
import type { AccountSettings, PaymentSettings } from './settings.js';

/** The payment company did not answer, or refused. It holds a code and never their words. */
export class PaymentsUnavailable extends Error {
  constructor(
    readonly code: string,
    /** Their number for the request, for a question to them. */
    readonly requestId: string | undefined,
  ) {
    super('The payment company could not do this.');
    this.name = 'PaymentsUnavailable';
  }
}
/** The message was not signed with this account's secret, or it is too old. */
export class NotSigned extends Error {
  constructor() {
    super('This message is not signed by the payment company.');
    this.name = 'NotSigned';
  }
}

export interface ProviderEvent {
  id: string;
  type: string;
  happenedAt: Date;
  facts: Facts;
}
/** One movement inside a deposit. */
export interface ProviderItem {
  id: string;
  kind: string;
  pence: number;
  feePence: number;
  /** The entry of the book that this movement belongs to, or "item:" for one that a person explains. */
  source: string;
}
export interface PageRequest {
  gift: string;
  pence: number;
  /** What the payer reads there: the purpose, and who receives it. */
  purpose: string;
  charity: string;
  language: string;
  closesAt: Date;
  successUrl: string;
  cancelUrl: string;
}

/**
 * The payment company, as far as we need it. This is the whole list: it opens a page, closes a page
 * and reads. Nothing here can refund, pay out or change an account.
 */
export class Provider {
  private readonly stripe: Stripe;
  constructor(
    readonly account: string,
    private readonly settings: AccountSettings,
    private readonly standIn?: string,
  ) {
    const local = standIn ? new URL(standIn) : undefined;
    this.stripe = new Stripe(settings.key, {
      timeout: 10_000,
      maxNetworkRetries: 2,
      telemetry: false,
      ...(local && { protocol: 'http' as const, host: local.hostname, port: local.port }),
    });
  }

  private get live() {
    return this.settings.key.startsWith('rk_live_');
  }

  /** Ask for a payment page. The same gift always gets the same page. */
  async openPage(o: PageRequest): Promise<{ ref: string; url: string }> {
    const session = await this.ask(() =>
      this.stripe.checkout.sessions.create(
        {
          mode: 'payment',
          submit_type: 'donate',
          // Cards only: no loans to pay later, and no payment that takes days to be known.
          allowed_payment_method_types: ['card'],
          // Another currency would leave the book with an amount that nobody agreed to.
          adaptive_pricing: { enabled: false },
          client_reference_id: o.gift,
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'gbp',
                unit_amount: o.pence,
                product_data: { name: o.purpose, description: o.charity },
              },
            },
          ],
          payment_intent_data: { metadata: { gift: o.gift } },
          expires_at: Math.floor(o.closesAt.getTime() / 1000),
          locale: PAGE_LANGUAGES.has(o.language) ? o.language : 'en-GB',
          success_url: o.successUrl,
          cancel_url: o.cancelUrl,
        },
        { idempotencyKey: `gift:${o.gift}` },
      ),
    );
    const url = session.url ?? '';
    // The browser is sent there next, so it must be a real page of theirs.
    if (!url.startsWith(this.standIn ? 'http://' : 'https://'))
      throw new PaymentsUnavailable('no_page', undefined);
    return { ref: session.id, url };
  }

  /**
   * Close a page so that nobody can pay on it any more. Nobody paid on one that was closed now, or
   * that had `expired`. Somebody went through one that is `complete`.
   */
  async closePage(ref: string): Promise<'closed' | 'expired' | 'complete'> {
    try {
      await this.ask(() => this.stripe.checkout.sessions.expire(ref));
      return 'closed';
    } catch (error) {
      // They refuse to close a page that is not open. Ask what it is, instead of reading the words.
      const session = await this.ask(() => this.stripe.checkout.sessions.retrieve(ref));
      if (session.status === 'expired') return 'expired';
      if (session.status === 'complete') return 'complete';
      throw error;
    }
  }

  /**
   * Check the signature over the exact bytes that arrived, then keep the few facts that matter.
   * Null for a message that we did not ask for.
   */
  readEvent(body: Buffer, signature: string): ProviderEvent | null {
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(body, signature, this.settings.webhook);
    } catch {
      throw new NotSigned();
    }
    if (event.livemode !== this.live) throw new NotSigned();
    return toEvent(event);
  }

  /** What happened since a moment, for messages that got lost. The company keeps 30 days. */
  async *eventsSince(since: Date): AsyncGenerator<ProviderEvent> {
    const list = this.stripe.events.list({
      created: { gte: Math.floor(since.getTime() / 1000) },
      types: [...EVENT_TYPES],
      limit: 100,
    });
    for await (const event of this.each(list)) {
      const found = toEvent(event);
      if (found) yield found;
    }
  }

  /** Everything inside one deposit that the company sent to the bank. */
  async depositItems(deposit: string): Promise<{ currency: string; items: ProviderItem[] }> {
    const list = this.stripe.balanceTransactions.list({
      payout: deposit,
      limit: 100,
      expand: ['data.source'],
    });
    const items: ProviderItem[] = [];
    let currency = 'gbp';
    for await (const t of this.each(list)) {
      if (t.currency !== 'gbp') currency = t.currency;
      // The deposit itself is on the list too.
      if (t.reporting_category === 'payout') continue;
      items.push({
        id: t.id,
        kind: t.reporting_category,
        pence: t.amount,
        feePence: t.fee,
        source: sourceOf(t),
      });
    }
    return { currency, items };
  }

  private async *each<T>(list: AsyncIterable<T>): AsyncGenerator<T> {
    try {
      yield* list;
    } catch (error) {
      throw safe(error);
    }
  }
  private async ask<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw safe(error);
    }
  }
}

/** The languages of ours that their page knows. The others see English. */
const PAGE_LANGUAGES = new Set(['ar']);

/** Their words can repeat what we sent or part of the key, so only a code goes on. */
const safe = (error: unknown): unknown =>
  error instanceof Stripe.errors.StripeError
    ? new PaymentsUnavailable(error.code ?? error.type, error.requestId)
    : error;

function toEvent(event: Stripe.Event): ProviderEvent | null {
  const facts = factsOf(event.type, event.data.object);
  return (
    facts && { id: event.id, type: event.type, happenedAt: new Date(event.created * 1000), facts }
  );
}

const idOf = (ref: unknown): string | null =>
  typeof ref === 'string'
    ? ref
    : ref && typeof ref === 'object' && 'id' in ref
      ? String(ref.id)
      : null;

/** The name that the same movement has in the book. */
function sourceOf(t: Stripe.BalanceTransaction): string {
  const own = `item:${t.id}`;
  const about = t.source;
  if (!about || typeof about === 'string') return own;
  switch (t.reporting_category) {
    case 'charge': {
      const payment = 'payment_intent' in about ? idOf(about.payment_intent) : null;
      return payment ? `payment:${payment}` : own;
    }
    case 'refund':
      return `refund:${about.id}`;
    case 'refund_failure':
      return `refund_failed:${about.id}`;
    case 'dispute':
      return `dispute:${about.id}`;
    case 'dispute_reversal':
      return `dispute_won:${about.id}`;
    // The bank did not take a deposit, so its money is in this one.
    case 'payout_reversal':
      return `deposit_failed:${about.id}`;
    default:
      return own;
  }
}

/** The accounts that have a key here. An account without one can take no gift. */
export class Payments {
  private readonly providers = new Map<string, Provider>();
  readonly test: boolean;
  constructor(settings: PaymentSettings) {
    this.test = settings.PAYMENTS_MODE === 'test';
    for (const [account, own] of Object.entries(settings.PAYMENTS))
      this.providers.set(account, new Provider(account, own, settings.PAYMENTS_STAND_IN));
  }
  for(account: string): Provider | undefined {
    return this.providers.get(account);
  }
}
