import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  ACCOUNTS,
  ENTRY_KINDS,
  FUND_KINDS,
  GIFT_STATES,
  ITEM_ACCOUNTS,
  LEAST_GIFT_PENCE,
  MOST_GIFT_PENCE,
  REGISTERS,
} from '@mosque/domain';
import { mosque, person } from './registry.js';

/** Finance module: the charity, its funds and campaigns, gifts, the book, claims and statements. */
export const finance = pgSchema('finance');
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const day = (name: string) => date(name, { mode: 'string' });
const pence = (name: string) => bigint(name, { mode: 'number' });
const key = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const scope = { orgId: uuid('org_id').notNull(), mosqueId: uuid('mosque_id').notNull() };
const by = (name: string) => uuid(name).references(() => person.id);
const oneOf = (column: AnyPgColumn, values: readonly string[]) =>
  sql`${column} in (${sql.raw(values.map((v) => `'${v}'`).join(','))})`;
// Neither a space, a digit, a sign nor something that nobody can see, twice. Vowel signs of Bengali
// and Urdu count as letters.
const UNSEEN =
  '\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u2000-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\U000e0000-\\U000e0fff';
const WORD = `[^[:space:]!-@\\u005b-\\u0060{-~${UNSEEN}]{2}`;
/** At least two words, because three dots explain nothing. */
const saysSomething = (column: AnyPgColumn) =>
  sql`${column} ~ ${sql.raw(`'${WORD}.*[[:space:]].*${WORD}'`)}`;
const siteOf = (name: string, t: { orgId: AnyPgColumn; mosqueId: AnyPgColumn }) =>
  foreignKey({ name, columns: [t.orgId, t.mosqueId], foreignColumns: [mosque.orgId, mosque.id] });

/** One person prepares and another one checks. The same six columns wherever two are needed. */
const twoPeople = {
  preparedBy: by('prepared_by').notNull(),
  preparedAt: at('prepared_at').notNull(),
  reviewedBy: by('reviewed_by'),
  reviewedAt: at('reviewed_at'),
  result: text('result', { enum: ['approved', 'refused'] }),
  reason: text('reason'),
};
const checkedBy = (
  name: string,
  t: Record<'preparedBy' | 'reviewedBy' | 'reviewedAt' | 'result' | 'reason', AnyPgColumn>,
) => [
  check(`${name}_two_people`, sql`${t.reviewedBy} <> ${t.preparedBy}`),
  check(
    `${name}_review`,
    sql`num_nonnulls(${t.reviewedBy}, ${t.reviewedAt}, ${t.result}) in (0, 3)
      and (${t.result} = 'refused') is not distinct from (case when ${t.reason} is null then ${t.result} is null and null else true end)`,
  ),
];

/** Who receives the money, and through which accounts. A change is a new row with a new check. */
export const recipient = finance.table(
  'recipient',
  {
    id: key(),
    ...scope,
    legalName: text('legal_name').notNull(),
    register: text('register', { enum: REGISTERS }).notNull(),
    registerNumber: text('register_number').notNull(),
    /** What HMRC calls the charity. Without it no Gift Aid is offered. */
    hmrcRef: text('hmrc_ref'),
    /** What the public may know about that. */
    giftAid: boolean('gift_aid').generatedAlwaysAs(sql`hmrc_ref is not null`),
    /** The payment company's own number for this account. Never a key. */
    providerAccount: text('provider_account').notNull(),
    bankEnding: text('bank_ending').notNull(),
    /** Entered in test mode, so nothing in its book is real. It stays like that. */
    test: boolean('test').notNull().default(true),
    /** Where the trustees' decision is written. */
    authority: text('authority').notNull(),
    ...twoPeople,
    endedAt: at('ended_at'),
  },
  (t) => [
    unique('recipient_scope').on(t.orgId, t.mosqueId, t.id),
    siteOf('recipient_site', t),
    uniqueIndex('recipient_current')
      .on(t.mosqueId)
      .where(sql`${t.result} = 'approved' and ${t.endedAt} is null`),
    uniqueIndex('recipient_waiting')
      .on(t.mosqueId)
      .where(sql`${t.result} is null`),
    index('recipient_account').on(t.providerAccount),
    ...checkedBy('recipient', t),
    check('recipient_register', oneOf(t.register, REGISTERS)),
    check('recipient_provider', sql`${t.providerAccount} ~ '^acct_[A-Za-z0-9]{8,64}$'`),
    check('recipient_bank', sql`${t.bankEnding} ~ '^[0-9]{4}$'`),
    check(
      'recipient_text',
      sql`char_length(${t.legalName}) between 3 and 120 and char_length(${t.registerNumber}) between 3 and 20
        and char_length(${t.hmrcRef}) between 3 and 20 and char_length(${t.authority}) between 3 and 300`,
    ),
  ],
);

export const fund = finance.table(
  'fund',
  {
    id: key(),
    ...scope,
    name: text('name').notNull(),
    kind: text('kind', { enum: FUND_KINDS }).notNull(),
    /** What it may be spent on. Shown to everyone who gives. */
    rules: text('rules').notNull(),
    /** The qualified person who decided the rules, and where that is written. */
    decidedBy: text('decided_by'),
    decision: text('decision'),
    /** The fund that carries the card fees of gifts to this one. It can be this one. */
    feesFrom: uuid('fees_from').notNull(),
    /** The fund that receives the Gift Aid. Null means that none is claimed. */
    giftAidTo: uuid('gift_aid_to'),
    ...twoPeople,
    closedAt: at('closed_at'),
  },
  (t) => [
    unique('fund_scope').on(t.orgId, t.mosqueId, t.id),
    siteOf('fund_site', t),
    foreignKey({
      name: 'fund_fees',
      columns: [t.orgId, t.mosqueId, t.feesFrom],
      foreignColumns: [t.orgId, t.mosqueId, t.id],
    }),
    foreignKey({
      name: 'fund_gift_aid',
      columns: [t.orgId, t.mosqueId, t.giftAidTo],
      foreignColumns: [t.orgId, t.mosqueId, t.id],
    }),
    ...checkedBy('fund', t),
    check('fund_kind', oneOf(t.kind, FUND_KINDS)),
    check(
      'fund_decision',
      sql`${t.kind} = 'general' or num_nulls(${t.decidedBy}, ${t.decision}) = 0`,
    ),
    check(
      'fund_text',
      sql`char_length(${t.name}) between 3 and 80 and char_length(${t.rules}) between 10 and 600
        and char_length(${t.decidedBy}) between 3 and 120 and char_length(${t.decision}) between 3 and 300`,
    ),
  ],
);

export const campaign = finance.table(
  'campaign',
  {
    id: key(),
    ...scope,
    fundId: uuid('fund_id').notNull(),
    title: text('title').notNull(),
    about: text('about').notNull(),
    opensAt: at('opens_at').notNull(),
    closesAt: at('closes_at').notNull(),
    leastPence: integer('least_pence').notNull(),
    mostPence: integer('most_pence').notNull(),
    ...twoPeople,
    stoppedAt: at('stopped_at'),
    stoppedBy: by('stopped_by'),
  },
  (t) => [
    unique('campaign_scope').on(t.orgId, t.mosqueId, t.id),
    foreignKey({
      name: 'campaign_fund',
      columns: [t.orgId, t.mosqueId, t.fundId],
      foreignColumns: [fund.orgId, fund.mosqueId, fund.id],
    }),
    ...checkedBy('campaign', t),
    check(
      'campaign_time',
      sql`${t.closesAt} > ${t.opensAt} and ${t.closesAt} <= ${t.opensAt} + interval '367 days'`,
    ),
    check(
      'campaign_limits',
      sql`${t.leastPence} >= ${sql.raw(String(LEAST_GIFT_PENCE))} and ${t.mostPence} between ${t.leastPence} and ${sql.raw(String(MOST_GIFT_PENCE))}`,
    ),
    // Without a person, a restore stopped it.
    check('campaign_stop', sql`${t.stoppedBy} is null or ${t.stoppedAt} is not null`),
    check(
      'campaign_text',
      sql`char_length(${t.title}) between 3 and 80 and char_length(${t.about}) between 10 and 1000`,
    ),
  ],
);

/** One try to give. It names nobody. */
export const gift = finance.table(
  'gift',
  {
    id: key(),
    ...scope,
    campaignId: uuid('campaign_id').notNull(),
    /** Copied from the campaign by the database. */
    fundId: uuid('fund_id').notNull(),
    recipientId: uuid('recipient_id').notNull(),
    referenceHash: text('reference_hash').notNull(),
    pence: integer('pence').notNull(),
    status: text('status', { enum: GIFT_STATES }).notNull().default('started'),
    sessionRef: text('session_ref'),
    paymentRef: text('payment_ref'),
    createdAt: at('created_at').notNull(),
    paidAt: at('paid_at'),
    /** Refunded, or held back for a dispute. The book keeps it up to date. */
    returnedPence: integer('returned_pence').notNull().default(0),
    /** One number for each paid gift, given out by the database. */
    receiptNo: integer('receipt_no'),
  },
  (t) => [
    unique('gift_scope').on(t.orgId, t.mosqueId, t.id),
    foreignKey({
      name: 'gift_campaign',
      columns: [t.orgId, t.mosqueId, t.campaignId],
      foreignColumns: [campaign.orgId, campaign.mosqueId, campaign.id],
    }),
    foreignKey({
      name: 'gift_fund',
      columns: [t.orgId, t.mosqueId, t.fundId],
      foreignColumns: [fund.orgId, fund.mosqueId, fund.id],
    }),
    foreignKey({
      name: 'gift_recipient',
      columns: [t.orgId, t.mosqueId, t.recipientId],
      foreignColumns: [recipient.orgId, recipient.mosqueId, recipient.id],
    }),
    uniqueIndex('gift_reference').on(t.referenceHash),
    uniqueIndex('gift_session').on(t.sessionRef),
    uniqueIndex('gift_payment').on(t.paymentRef),
    uniqueIndex('gift_receipt').on(t.mosqueId, t.receiptNo),
    index('gift_started')
      .on(t.mosqueId, t.createdAt)
      .where(sql`${t.status} = 'started'`),
    check('gift_status', oneOf(t.status, GIFT_STATES)),
    check('gift_hash', sql`${t.referenceHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'gift_paid',
      sql`num_nonnulls(${t.paymentRef}, ${t.paidAt}, ${t.receiptNo}) = case when ${t.status} = 'paid' then 3 else 0 end`,
    ),
    check(
      'gift_returned',
      sql`${t.returnedPence} between 0 and case when ${t.status} = 'paid' then ${t.pence} else 0 end`,
    ),
  ],
);

/** Who gave, and the words they agreed to. It shares its number with the gift. */
export const declaration = finance.table(
  'declaration',
  {
    id: uuid('id').primaryKey(),
    ...scope,
    title: text('title'),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    house: text('house').notNull(),
    postcode: text('postcode').notNull(),
    wording: text('wording').notNull(),
    givenAt: at('given_at').notNull(),
    cancelledAt: at('cancelled_at'),
    cancelledBy: by('cancelled_by'),
  },
  (t) => [
    foreignKey({
      name: 'declaration_gift',
      columns: [t.orgId, t.mosqueId, t.id],
      foreignColumns: [gift.orgId, gift.mosqueId, gift.id],
    }).onDelete('cascade'),
    check('declaration_cancel', sql`num_nonnulls(${t.cancelledAt}, ${t.cancelledBy}) in (0, 2)`),
    // The lengths that HMRC's schedule takes.
    check(
      'declaration_text',
      sql`char_length(${t.title}) between 1 and 4 and char_length(${t.firstName}) between 1 and 35
        and char_length(${t.lastName}) between 1 and 35 and char_length(${t.house}) between 1 and 40
        and ${t.postcode} ~ '^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}$'`,
    ),
    // A spreadsheet runs a cell that starts with some signs, and reads on after a quotation mark.
    // Only the apostrophe may come first. An older record can always be withdrawn.
    check(
      'declaration_plain',
      sql`${t.cancelledAt} is not null or concat_ws(E'\n', ${t.title}, ${t.firstName}, ${t.lastName}, ${t.house}) !~ '(^|\n)[!-&(-/:-@\\u005b-\\u0060{-~\\uff01-\\uff0f\\uff1a-\\uff20]'`,
    ),
    // A tab or a new line would start another cell, and a long number may be a card.
    check(
      'declaration_one_cell',
      sql`${t.cancelledAt} is not null or concat_ws(' / ', ${t.title}, ${t.firstName}, ${t.lastName}, ${t.house}) !~ '[\\u0001-\\u001f\\u007f-\\u009f\\u2028\\u2029]'
        and greatest(regexp_count(${t.title}, '[0-9]'), regexp_count(${t.firstName}, '[0-9]'), regexp_count(${t.lastName}, '[0-9]'), regexp_count(${t.house}, '[0-9]')) < 13`,
    ),
  ],
);

/** What the payment company signed: numbers, amounts and states only. */
export const event = finance.table(
  'event',
  {
    id: text('id').primaryKey(),
    ...scope,
    account: text('account').notNull(),
    type: text('type').notNull(),
    facts: jsonb('facts').$type<Record<string, unknown>>().notNull(),
    happenedAt: at('happened_at').notNull(),
    receivedAt: at('received_at').notNull(),
    state: text('state', { enum: ['waiting', 'done', 'set_aside', 'explained'] })
      .notNull()
      .default('waiting'),
    /** A code from our own list. */
    problem: text('problem'),
    handledAt: at('handled_at'),
    explanation: text('explanation'),
    explainedBy: by('explained_by'),
  },
  (t) => [
    siteOf('event_site', t),
    index('event_waiting')
      .on(t.mosqueId, t.receivedAt)
      .where(sql`${t.state} = 'waiting'`),
    index('event_problem')
      .on(t.mosqueId)
      .where(sql`${t.state} = 'set_aside'`),
    check('event_state', oneOf(t.state, ['waiting', 'done', 'set_aside', 'explained'])),
    check(
      'event_explained',
      sql`num_nonnulls(${t.explanation}, ${t.explainedBy}) = case when ${t.state} = 'explained' then 2 else 0 end
        and char_length(${t.explanation}) between 3 and 500`,
    ),
    check('event_says', saysSomething(t.explanation)),
  ],
);

export const JOURNAL_KINDS = [
  'gift',
  'refund',
  'refund_failed',
  'dispute',
  'dispute_won',
  'deposit',
  'deposit_failed',
  'entry',
] as const;

/** The book. Never changed and never removed. */
export const journal = finance.table(
  'journal',
  {
    id: key(),
    ...scope,
    kind: text('kind', { enum: JOURNAL_KINDS }).notNull(),
    /** The one thing this entry is about, such as payment:pi_123. No thing is posted twice. */
    source: text('source').notNull(),
    giftId: uuid('gift_id'),
    bookedOn: day('booked_on').notNull(),
    postedAt: at('posted_at').notNull(),
    /** The transaction that made it. Lines can only be added in the same one. */
    madeIn: text('made_in')
      .notNull()
      .default(sql`pg_current_xact_id()::text`),
  },
  (t) => [
    unique('journal_scope').on(t.orgId, t.mosqueId, t.id),
    siteOf('journal_site', t),
    foreignKey({
      name: 'journal_gift',
      columns: [t.orgId, t.mosqueId, t.giftId],
      foreignColumns: [gift.orgId, gift.mosqueId, gift.id],
    }),
    uniqueIndex('journal_source').on(t.mosqueId, t.source),
    index('journal_booked').on(t.mosqueId, t.bookedOn),
    check('journal_kind', oneOf(t.kind, JOURNAL_KINDS)),
    check(
      'journal_gift_is',
      sql`(${t.kind} in ('gift','refund','refund_failed','dispute','dispute_won')) = (${t.giftId} is not null)`,
    ),
  ],
);

export const line = finance.table(
  'line',
  {
    id: key(),
    ...scope,
    journalId: uuid('journal_id').notNull(),
    fundId: uuid('fund_id').notNull(),
    account: text('account', { enum: ACCOUNTS }).notNull(),
    /** A debit is above zero and a credit is below it. */
    pence: pence('pence').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'line_journal',
      columns: [t.orgId, t.mosqueId, t.journalId],
      foreignColumns: [journal.orgId, journal.mosqueId, journal.id],
    }),
    foreignKey({
      name: 'line_fund',
      columns: [t.orgId, t.mosqueId, t.fundId],
      foreignColumns: [fund.orgId, fund.mosqueId, fund.id],
    }),
    uniqueIndex('line_once').on(t.journalId, t.fundId, t.account),
    index('line_balance').on(t.mosqueId, t.fundId, t.account),
    check('line_account', oneOf(t.account, ACCOUNTS)),
    check('line_pence', sql`${t.pence} <> 0`),
  ],
);

/** A deposit that the payment company sent to the bank, and every movement inside it. */
export const deposit = finance.table(
  'deposit',
  {
    id: text('id').primaryKey(),
    ...scope,
    pence: pence('pence').notNull(),
    arrivesOn: day('arrives_on').notNull(),
    status: text('status', { enum: ['open', 'posted', 'failed'] })
      .notNull()
      .default('open'),
    problem: text('problem'),
    seenAt: at('seen_at').notNull(),
  },
  (t) => [
    unique('deposit_scope').on(t.orgId, t.mosqueId, t.id),
    siteOf('deposit_site', t),
    index('deposit_open')
      .on(t.mosqueId)
      .where(sql`${t.status} = 'open'`),
    check('deposit_status', oneOf(t.status, ['open', 'posted', 'failed'])),
  ],
);
export const depositItem = finance.table(
  'deposit_item',
  {
    id: text('id').primaryKey(),
    ...scope,
    depositId: text('deposit_id').notNull(),
    kind: text('kind').notNull(),
    pence: pence('pence').notNull(),
    feePence: pence('fee_pence').notNull(),
    /** The entry it should belong to, by its source. */
    source: text('source').notNull(),
    journalId: uuid('journal_id'),
  },
  (t) => [
    unique('deposit_item_scope').on(t.orgId, t.mosqueId, t.id),
    foreignKey({
      name: 'deposit_item_deposit',
      columns: [t.orgId, t.mosqueId, t.depositId],
      foreignColumns: [deposit.orgId, deposit.mosqueId, deposit.id],
    }),
    foreignKey({
      name: 'deposit_item_journal',
      columns: [t.orgId, t.mosqueId, t.journalId],
      foreignColumns: [journal.orgId, journal.mosqueId, journal.id],
    }),
    uniqueIndex('deposit_item_once').on(t.journalId),
    index('deposit_item_of').on(t.depositId),
    // The worker asks for these at every mosque once a minute, and there are very few.
    index('deposit_item_returned')
      .on(t.orgId, t.mosqueId)
      .where(sql`${t.source} like 'deposit_failed:%'`),
  ],
);

export const claim = finance.table(
  'claim',
  {
    id: key(),
    ...scope,
    /** What HMRC knows the charity by, at the time of the claim. */
    hmrcRef: text('hmrc_ref').notNull(),
    ...twoPeople,
    sentOn: day('sent_on'),
    /** HMRC is asking about it, so nothing in it may be cleared away. */
    held: boolean('held').notNull().default(false),
  },
  (t) => [
    unique('claim_scope').on(t.orgId, t.mosqueId, t.id),
    siteOf('claim_site', t),
    uniqueIndex('claim_waiting')
      .on(t.mosqueId)
      .where(sql`${t.result} is null`),
    ...checkedBy('claim', t),
  ],
);
export const claimItem = finance.table(
  'claim_item',
  {
    ...scope,
    claimId: uuid('claim_id').notNull(),
    giftId: uuid('gift_id').notNull(),
    /** A gift to claim, or an amount claimed before that has to go back. */
    kind: text('kind', { enum: ['gift', 'give_back'] }).notNull(),
    pence: integer('pence').notNull(),
    /** The claim was refused, so this may go into another one. */
    releasedAt: at('released_at'),
  },
  (t) => [
    primaryKey({ name: 'claim_item_pk', columns: [t.claimId, t.giftId] }),
    foreignKey({
      name: 'claim_item_claim',
      columns: [t.orgId, t.mosqueId, t.claimId],
      foreignColumns: [claim.orgId, claim.mosqueId, claim.id],
    }),
    foreignKey({
      name: 'claim_item_gift',
      columns: [t.orgId, t.mosqueId, t.giftId],
      foreignColumns: [gift.orgId, gift.mosqueId, gift.id],
    }),
    uniqueIndex('claim_item_once')
      .on(t.giftId)
      .where(sql`${t.kind} = 'gift' and ${t.releasedAt} is null`),
    index('claim_item_gift_is').on(t.giftId),
    check('claim_item_kind', oneOf(t.kind, ['gift', 'give_back'])),
    check('claim_item_pence', sql`${t.pence} > 0`),
  ],
);

/** An entry that a person prepares and another one approves. The database then writes the book. */
export const entry = finance.table(
  'entry',
  {
    id: key(),
    ...scope,
    kind: text('kind', { enum: ENTRY_KINDS }).notNull(),
    pence: pence('pence').notNull(),
    /** Who is paid, for a payment out. */
    payee: text('payee'),
    purpose: text('purpose').notNull(),
    itemId: text('item_id'),
    itemAccount: text('item_account', { enum: ITEM_ACCOUNTS }),
    claimId: uuid('claim_id'),
    corrects: uuid('corrects'),
    ...twoPeople,
    /** The reviewer says that they and their family gain nothing from a payment or a correction. */
    independent: boolean('independent'),
  },
  (t) => [
    unique('entry_scope').on(t.orgId, t.mosqueId, t.id),
    siteOf('entry_site', t),
    foreignKey({
      name: 'entry_item',
      columns: [t.orgId, t.mosqueId, t.itemId],
      foreignColumns: [depositItem.orgId, depositItem.mosqueId, depositItem.id],
    }),
    foreignKey({
      name: 'entry_claim',
      columns: [t.orgId, t.mosqueId, t.claimId],
      foreignColumns: [claim.orgId, claim.mosqueId, claim.id],
    }),
    foreignKey({
      name: 'entry_corrects',
      columns: [t.orgId, t.mosqueId, t.corrects],
      foreignColumns: [journal.orgId, journal.mosqueId, journal.id],
    }),
    index('entry_prepared').on(t.mosqueId, t.preparedAt),
    ...checkedBy('entry', t),
    check('entry_kind', oneOf(t.kind, ENTRY_KINDS)),
    check(
      'entry_shape',
      sql`case ${t.kind}
        when 'payment_out' then ${t.payee} is not null and num_nonnulls(${t.itemId}, ${t.itemAccount}, ${t.claimId}, ${t.corrects}) = 0
        when 'provider_item' then num_nulls(${t.itemId}, ${t.itemAccount}) = 0 and num_nonnulls(${t.payee}, ${t.claimId}, ${t.corrects}) = 0
        when 'gift_aid' then ${t.claimId} is not null and num_nonnulls(${t.payee}, ${t.itemId}, ${t.itemAccount}, ${t.corrects}) = 0
        else ${t.corrects} is not null and num_nonnulls(${t.payee}, ${t.itemId}, ${t.itemAccount}, ${t.claimId}) = 0 end`,
    ),
    check('entry_pence', sql`${t.pence} between 1 and 1000000000`),
    check('entry_item_account', oneOf(t.itemAccount, ITEM_ACCOUNTS)),
    check(
      'entry_independent',
      sql`(${t.kind} in ('payment_out','correction') and ${t.result} is not distinct from 'approved') = coalesce(${t.independent}, false)`,
    ),
    check(
      'entry_text',
      sql`char_length(${t.payee}) between 2 and 120 and char_length(${t.purpose}) between 3 and 500`,
    ),
  ],
);
export const entryPart = finance.table(
  'entry_part',
  {
    ...scope,
    entryId: uuid('entry_id').notNull(),
    fundId: uuid('fund_id').notNull(),
    pence: pence('pence').notNull(),
  },
  (t) => [
    primaryKey({ name: 'entry_part_pk', columns: [t.entryId, t.fundId] }),
    foreignKey({
      name: 'entry_part_entry',
      columns: [t.orgId, t.mosqueId, t.entryId],
      foreignColumns: [entry.orgId, entry.mosqueId, entry.id],
    }),
    foreignKey({
      name: 'entry_part_fund',
      columns: [t.orgId, t.mosqueId, t.fundId],
      foreignColumns: [fund.orgId, fund.mosqueId, fund.id],
    }),
    check('entry_part_pence', sql`${t.pence} > 0`),
  ],
);

/**
 * A bank statement. The treasurer matches its lines, then marks it ready, and from then on it does
 * not change. The reviewer approves it, which closes it, or sends it back with a note.
 */
export const statement = finance.table(
  'statement',
  {
    id: key(),
    ...scope,
    fromOn: day('from_on').notNull(),
    toOn: day('to_on').notNull(),
    openingPence: pence('opening_pence').notNull(),
    closingPence: pence('closing_pence').notNull(),
    ...twoPeople,
    readyAt: at('ready_at'),
    /** Written by the database. Nobody approves a statement that they worked on. */
    readyBy: by('ready_by'),
    /** Why the reviewer sent it back. */
    note: text('note'),
    droppedAt: at('dropped_at'),
  },
  (t) => [
    unique('statement_scope').on(t.orgId, t.mosqueId, t.id),
    siteOf('statement_site', t),
    uniqueIndex('statement_open')
      .on(t.mosqueId)
      .where(sql`${t.result} is null and ${t.droppedAt} is null`),
    uniqueIndex('statement_from')
      .on(t.mosqueId, t.fromOn)
      .where(sql`${t.result} = 'approved'`),
    ...checkedBy('statement', t),
    check(
      'statement_state',
      sql`(${t.result} is null or (${t.result} = 'approved' and ${t.readyAt} is not null and ${t.droppedAt} is null)) and char_length(${t.note}) between 3 and 500`,
    ),
    check('statement_days', sql`${t.toOn} between ${t.fromOn} and ${t.fromOn} + 99`),
  ],
);
export const statementLine = finance.table(
  'statement_line',
  {
    id: key(),
    ...scope,
    statementId: uuid('statement_id').notNull(),
    onDay: day('on_day').notNull(),
    text: text('text').notNull(),
    pence: pence('pence').notNull(),
    /** The entry in the book that it is, or a reason why the book has none. */
    journalId: uuid('journal_id'),
    explanation: text('explanation'),
    /** Who gave that answer. Written by the database. */
    answeredBy: by('answered_by'),
  },
  (t) => [
    foreignKey({
      name: 'statement_line_statement',
      columns: [t.orgId, t.mosqueId, t.statementId],
      foreignColumns: [statement.orgId, statement.mosqueId, statement.id],
    }),
    foreignKey({
      name: 'statement_line_journal',
      columns: [t.orgId, t.mosqueId, t.journalId],
      foreignColumns: [journal.orgId, journal.mosqueId, journal.id],
    }),
    uniqueIndex('statement_line_once').on(t.journalId),
    index('statement_line_of').on(t.statementId),
    check('statement_line_pence', sql`${t.pence} <> 0`),
    check('statement_line_one', sql`num_nonnulls(${t.journalId}, ${t.explanation}) <= 1`),
    check(
      'statement_line_text',
      sql`char_length(${t.text}) between 1 and 100 and char_length(${t.explanation}) between 3 and 300`,
    ),
    check('statement_line_says', saysSomething(t.explanation)),
  ],
);
/** An entry in the book that the bank does not show yet, and why. */
export const openItem = finance.table(
  'open_item',
  {
    ...scope,
    statementId: uuid('statement_id').notNull(),
    journalId: uuid('journal_id').notNull(),
    explanation: text('explanation').notNull(),
    /** Who wrote that. Written by the database. */
    explainedBy: by('explained_by'),
  },
  (t) => [
    primaryKey({ name: 'open_item_pk', columns: [t.statementId, t.journalId] }),
    foreignKey({
      name: 'open_item_statement',
      columns: [t.orgId, t.mosqueId, t.statementId],
      foreignColumns: [statement.orgId, statement.mosqueId, statement.id],
    }),
    foreignKey({
      name: 'open_item_journal',
      columns: [t.orgId, t.mosqueId, t.journalId],
      foreignColumns: [journal.orgId, journal.mosqueId, journal.id],
    }),
    check('open_item_text', sql`char_length(${t.explanation}) between 3 and 300`),
    check('open_item_says', saysSomething(t.explanation)),
  ],
);
