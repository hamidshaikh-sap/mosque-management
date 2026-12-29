import type { Stripe } from 'stripe';
import { z } from 'zod';

const pence = z.number().int();
const id = (start: string) => z.string().regex(new RegExp(`^${start}_[A-Za-z0-9_]{1,250}$`));
const currency = z.string().regex(/^[a-z]{3}$/);

/**
 * All that is kept of a message from the payment company: amounts, states and its own numbers.
 * Never a name, an email address, a card or the message itself.
 */
export const Facts = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('paid'),
    /** Our own number of the gift. Null when the page was not opened by us. */
    gift: z.uuid().nullable(),
    session: id('cs'),
    payment: id('pi'),
    pence,
    currency,
  }),
  z.object({
    kind: z.literal('ended'),
    gift: z.uuid().nullable(),
    session: id('cs'),
    why: z.enum(['expired', 'failed']),
  }),
  z.object({
    kind: z.literal('refund'),
    refund: id('(?:re|pyr)'),
    payment: id('pi').nullable(),
    pence,
    currency,
    /** Whether the money has left the balance, and whether it came back because the refund failed. */
    moved: z.boolean(),
    failed: z.boolean(),
  }),
  z.object({
    kind: z.enum(['dispute', 'dispute_won']),
    dispute: id('(?:dp|du)'),
    payment: id('pi').nullable(),
    pence,
    currency,
  }),
  z.object({
    kind: z.enum(['deposit', 'deposit_failed']),
    deposit: id('po'),
    pence,
    currency,
    arrivesOn: z.iso.date(),
    /** The company lists what is inside a deposit only when it chose the day itself. */
    automatic: z.boolean(),
  }),
  /** One of the messages we ask for, in a shape we do not know. A person looks at it. */
  z.object({ kind: z.literal('unreadable') }),
]);
export type Facts = z.output<typeof Facts>;

/** The messages to choose in the payment company's settings. Everything else is ignored. */
export const EVENT_TYPES = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.funds_reinstated',
  'payout.paid',
  'payout.failed',
  'payout.reconciliation_completed',
] as const satisfies Stripe.WebhookEndpointCreateParams.EnabledEvent[];

const Ref = z.union([z.string(), z.object({ id: z.string() }).transform((o) => o.id)]);
const Session = z.object({
  id: z.string(),
  client_reference_id: z.string().nullish(),
  payment_intent: Ref.nullish(),
  payment_status: z.string(),
  amount_total: z.number().nullish(),
  currency: z.string().nullish(),
});
const Refund = z.object({
  id: z.string(),
  payment_intent: Ref.nullish(),
  amount: z.number(),
  currency: z.string(),
  status: z.string().nullish(),
  balance_transaction: Ref.nullish(),
  failure_balance_transaction: Ref.nullish(),
});
const Dispute = z.object({
  id: z.string(),
  payment_intent: Ref.nullish(),
  currency: z.string(),
  balance_transactions: z.array(z.object({ amount: z.number(), reporting_category: z.string() })),
});
const Payout = z.object({
  id: z.string(),
  amount: z.number(),
  currency: z.string(),
  arrival_date: z.number(),
  automatic: z.boolean(),
});

const giftOf = (text: string | null | undefined) => z.uuid().safeParse(text).data ?? null;

function read(type: (typeof EVENT_TYPES)[number], object: unknown): unknown {
  switch (type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const s = Session.parse(object);
      // Completed says only that the page was sent off. The money can still be on its way.
      if (s.payment_status !== 'paid') return null;
      return {
        kind: 'paid',
        gift: giftOf(s.client_reference_id),
        session: s.id,
        payment: s.payment_intent,
        pence: s.amount_total,
        currency: s.currency,
      };
    }
    case 'checkout.session.async_payment_failed':
    case 'checkout.session.expired': {
      const s = Session.parse(object);
      const why = type.endsWith('expired') ? 'expired' : 'failed';
      return { kind: 'ended', gift: giftOf(s.client_reference_id), session: s.id, why };
    }
    case 'refund.created':
    case 'refund.updated':
    case 'refund.failed': {
      const r = Refund.parse(object);
      return {
        kind: 'refund',
        refund: r.id,
        payment: r.payment_intent ?? null,
        pence: r.amount,
        currency: r.currency,
        moved: Boolean(r.balance_transaction),
        failed: Boolean(r.failure_balance_transaction),
      };
    }
    case 'charge.dispute.funds_withdrawn':
    case 'charge.dispute.funds_reinstated': {
      const d = Dispute.parse(object);
      const won = type.endsWith('reinstated');
      const category = won ? 'dispute_reversal' : 'dispute';
      const moves = d.balance_transactions.filter((t) => t.reporting_category === category);
      return {
        kind: won ? 'dispute_won' : 'dispute',
        dispute: d.id,
        payment: d.payment_intent ?? null,
        pence: Math.abs(moves.reduce((n, t) => n + t.amount, 0)),
        currency: d.currency,
      };
    }
    case 'payout.paid':
    case 'payout.failed':
    case 'payout.reconciliation_completed': {
      const p = Payout.parse(object);
      // The list of what is inside is complete only at the later message. A deposit that a person
      // asked for has no such list and no such message.
      if (type === 'payout.paid' && p.automatic) return null;
      return {
        kind: type === 'payout.failed' ? 'deposit_failed' : 'deposit',
        deposit: p.id,
        pence: p.amount,
        currency: p.currency,
        arrivesOn: new Date(p.arrival_date * 1000).toISOString().slice(0, 10),
        automatic: p.automatic,
      };
    }
  }
}

const isWanted = (type: string): type is (typeof EVENT_TYPES)[number] =>
  (EVENT_TYPES as readonly string[]).includes(type);

/** What a message says, or null when it says nothing that the book needs. */
export function factsOf(type: string, object: unknown): Facts | null {
  if (!isWanted(type)) return null;
  try {
    const found = read(type, object);
    return found === null ? null : Facts.parse(found);
  } catch {
    // The reason would quote the message, so it is left out.
    return { kind: 'unreadable' };
  }
}
