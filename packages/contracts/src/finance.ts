import {
  ACCOUNTS,
  CLAIM_ROWS,
  DEPOSIT_PROBLEMS,
  ENTRY_KINDS,
  fullPostcode,
  FUND_KINDS,
  GIFT_STATES,
  isOneCell,
  ITEM_ACCOUNTS,
  LEAST_GIFT_PENCE,
  MOST_GIFT_PENCE,
  PAYMENT_PROBLEMS,
  REGISTERS,
  saysSomething,
  startsPlain,
} from '@mosque/domain';
import { z } from 'zod';
import { Id, Instant, Language, LocalDate, Ok, Slug, text, TimeInput } from './common.js';
import { IdempotencyHeader, ok, page, pageQuery, params } from './pilot.js';
import { route } from './route.js';

/**
 * Money. The public part opens a payment page and shows one gift to whoever holds its reference.
 * The staff part prepares and checks. Nothing here can refund, pay out or change an account.
 */

const MOST_PENCE = 1_000_000_000;
const Pence = z.number().int().meta({ description: 'Whole pence in pounds sterling.' });
const Amount = z.number().int().min(1).max(MOST_PENCE);
const Register = z.enum(REGISTERS).meta({ id: 'CharityRegister' });
const FundKind = z.enum(FUND_KINDS).meta({ id: 'FundKind' });
const Account = z.enum(ACCOUNTS).meta({
  id: 'BookAccount',
  description: '`provider` is what the payment company holds for the mosque.',
});
const Named = z.strictObject({ id: Id, name: z.string() });
const CharityName = z.strictObject({
  name: z.string(),
  register: Register,
  registerNumber: z.string(),
});
const Test = z.boolean().meta({ description: 'No real money moves here.' });

// For anybody
export const Giving = z
  .strictObject({
    test: Test,
    charity: CharityName.nullable().meta({
      description: 'Who receives the money. Null when nothing can be given now.',
    }),
    campaigns: z
      .array(
        z.strictObject({
          id: Id,
          title: z.string(),
          about: z.string(),
          closesAt: Instant,
          leastPence: Pence,
          mostPence: Pence,
          fund: z.strictObject({
            name: z.string(),
            kind: FundKind,
            rules: z.string(),
            decidedBy: z.string().nullable(),
          }),
          feesFrom: z.string().nullable().meta({
            description: 'The fund that carries the card fee. Null when it is this one.',
          }),
          giftAidTo: z.string().nullable().meta({
            description: 'The fund that receives the Gift Aid. Null when none is claimed.',
          }),
        }),
      )
      .meta({ description: 'What can be given to at this moment, at most 50.' }),
  })
  .meta({ id: 'Giving' });
/** One cell of HMRC's schedule, which takes these lengths. */
const donorText = (max: number) =>
  text(max)
    .refine(startsPlain, 'Start with a letter or a number.')
    .refine(isOneCell, 'Write it on one line, without a long number.');
export const GiftAidInput = z
  .strictObject({
    title: donorText(4).nullable(),
    firstName: donorText(35),
    lastName: donorText(35),
    house: donorText(40).meta({ description: 'The house name or number.' }),
    postcode: z
      .string()
      .trim()
      .max(10)
      .transform((v, ctx) => {
        const found = fullPostcode(v);
        if (found) return found;
        ctx.addIssue({ code: 'custom', message: 'Enter a full UK postcode, such as LS6 2AB.' });
        return z.NEVER;
      }),
    wording: z.string().min(1).max(1000).meta({
      description: 'The declaration exactly as it was shown.',
    }),
  })
  .meta({ id: 'GiftAidInput' });
export const GiftInput = z
  .strictObject({
    campaignId: Id,
    pence: z.number().int().min(LEAST_GIFT_PENCE).max(MOST_GIFT_PENCE),
    language: Language,
    giftAid: GiftAidInput.nullable(),
  })
  .meta({
    id: 'GiftInput',
    description: 'It has no place for a card, an email address or a message.',
  });
export const GiftPage = z
  .strictObject({
    reference: z.string().meta({ description: 'Keep it. Nobody can look it up later.' }),
    url: z.url().meta({ description: 'The payment company’s own page.' }),
  })
  .meta({ id: 'GiftPage' });
export const GiftReference = z
  .strictObject({
    reference: z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        /^([2-9A-HJ-NP-Z]{4}[- ]?){2}[2-9A-HJ-NP-Z]{4}$/,
        'Enter the twelve letters and numbers of your reference.',
      ),
  })
  .meta({ id: 'GiftReference' });
export const Gift = z
  .strictObject({
    state: z.enum(GIFT_STATES).meta({
      description:
        '`started` until the payment company tells us. Coming back from its page proves nothing.',
    }),
    test: Test,
    pence: Pence,
    returnedPence: Pence.meta({ description: 'Refunded, or held back for a dispute.' }),
    campaign: z.string(),
    fund: z.string(),
    charity: CharityName,
    startedAt: Instant,
    paidAt: Instant.nullable(),
    receiptNo: z.number().int().nullable(),
    giftAid: z
      .strictObject({ wording: z.string(), givenAt: Instant, withdrawnAt: Instant.nullable() })
      .nullable(),
  })
  .meta({ id: 'Gift', description: 'One gift, without who gave it.' });

// For the treasurer and the finance reviewer
const Checked = {
  preparedBy: z.string(),
  preparedAt: Instant,
  mine: z.boolean().meta({
    description: 'You prepared it or worked on it, so somebody else has to check it.',
  }),
  result: z.enum(['approved', 'refused']).nullable(),
  reviewedBy: z.string().nullable(),
  reviewedAt: Instant.nullable(),
  reason: z.string().nullable(),
};
const CharityFacts = {
  legalName: text(120, 3),
  register: Register,
  registerNumber: text(20, 3),
  hmrcRef: text(20, 3)
    .nullable()
    .meta({ description: 'What HMRC calls the charity. Null when it has no Gift Aid.' }),
  providerAccount: z
    .string()
    .trim()
    .regex(/^acct_[A-Za-z0-9]{8,64}$/, 'Copy the number that starts with acct_.'),
  bankEnding: z
    .string()
    .trim()
    .regex(/^\d{4}$/, 'Enter the last four digits only.'),
  authority: text(300, 3).meta({ description: 'Where the trustees’ decision is written.' }),
};
export const CharityInput = z.strictObject(CharityFacts).meta({ id: 'CharityInput' });
export const Charity = z
  .strictObject({
    id: Id,
    ...CharityFacts,
    test: z.boolean().meta({
      description: 'Entered in test mode. Nothing in its book is real, and it stays like that.',
    }),
    connected: z.boolean().meta({
      description: 'Whether the server has a key for this payment account, in the same mode.',
    }),
    endedAt: Instant.nullable(),
    ...Checked,
  })
  .meta({ id: 'Charity' });

const FundFacts = {
  name: text(80, 3),
  kind: FundKind,
  rules: text(600, 10).meta({
    description: 'What it may be spent on. Shown to everyone who gives.',
  }),
  decidedBy: text(120, 3).nullable().meta({
    description: 'The qualified person who decided the rules. Shown to everyone who gives.',
  }),
  decision: text(300, 3).nullable().meta({ description: 'Where that decision is written.' }),
};
const FundChoice = z.union([z.literal('itself'), Id]);
export const FundInput = z
  .strictObject({
    ...FundFacts,
    feesFrom: FundChoice.meta({ description: 'The fund that carries the card fees.' }),
    giftAidTo: FundChoice.nullable().meta({
      description: 'The fund that receives the Gift Aid. Null when none is claimed.',
    }),
  })
  .meta({ id: 'FundInput' });
export const Fund = z
  .strictObject({
    id: Id,
    ...FundFacts,
    feesFrom: Named,
    giftAidTo: Named.nullable(),
    bankPence: Pence,
    providerPence: Pence,
    closedAt: Instant.nullable(),
    ...Checked,
  })
  .meta({ id: 'Fund' });

const Moment = z.strictObject({ date: LocalDate, time: TimeInput });
const CampaignFacts = {
  title: text(80, 3),
  about: text(1000, 10),
  leastPence: z.number().int().min(LEAST_GIFT_PENCE).max(MOST_GIFT_PENCE),
  mostPence: z.number().int().min(LEAST_GIFT_PENCE).max(MOST_GIFT_PENCE),
};
export const CampaignInput = z
  .strictObject({ fundId: Id, ...CampaignFacts, opens: Moment, closes: Moment })
  .meta({ id: 'CampaignInput' });
export const Campaign = z
  .strictObject({
    id: Id,
    fund: Named,
    ...CampaignFacts,
    opensAt: Instant,
    closesAt: Instant,
    state: z.enum(['waiting', 'refused', 'not_open', 'open', 'over', 'stopped']),
    stoppedAt: Instant.nullable(),
    stoppedBy: z.string().nullable(),
    ...Checked,
  })
  .meta({ id: 'Campaign' });

const Purpose = text(500, 3);
const Parts = z
  .array(z.strictObject({ fundId: Id, pence: Amount }))
  .min(1)
  .max(20)
  .refine(
    (parts) => new Set(parts.map((p) => p.fundId)).size === parts.length,
    'Name each fund once.',
  );
export const MoneyEntryInput = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('payment_out'),
      payee: text(120, 2),
      purpose: Purpose,
      parts: Parts,
    }),
    z.strictObject({
      kind: z.literal('provider_item'),
      itemId: z.string().max(255),
      account: z.enum(ITEM_ACCOUNTS),
      fundId: Id,
      purpose: Purpose,
    }),
    z.strictObject({ kind: z.literal('gift_aid'), claimId: Id, purpose: Purpose, parts: Parts }),
    z.strictObject({ kind: z.literal('correction'), corrects: Id, purpose: Purpose }),
  ])
  .meta({ id: 'MoneyEntryInput' });
export const MoneyEntry = z
  .strictObject({
    id: Id,
    kind: z.enum(ENTRY_KINDS),
    pence: Pence,
    payee: z.string().nullable(),
    purpose: z.string(),
    parts: z.array(z.strictObject({ fund: Named, pence: Pence })).meta({
      description: 'For a correction, the parts of the entry that it takes back.',
    }),
    item: z
      .strictObject({
        id: z.string(),
        kind: z.string(),
        pence: Pence,
        account: z.enum(ITEM_ACCOUNTS),
      })
      .nullable(),
    claim: z
      .strictObject({ id: Id, sentOn: LocalDate.nullable(), asksPence: Pence, paidPence: Pence })
      .nullable()
      .meta({ description: 'The claim that HMRC paid, for Gift Aid received.' }),
    corrects: z
      .strictObject({
        id: Id,
        kind: z.enum(ENTRY_KINDS),
        payee: z.string().nullable(),
        purpose: z.string(),
        bookedOn: LocalDate,
      })
      .nullable(),
    ...Checked,
  })
  .meta({ id: 'MoneyEntry' });
export const JournalEntry = z
  .strictObject({
    id: Id,
    kind: z.string(),
    source: z.string().meta({ description: 'The one thing that this entry is about.' }),
    bookedOn: LocalDate,
    receiptNo: z.number().int().nullable(),
    purpose: z.string().nullable(),
    lines: z.array(z.strictObject({ fund: z.string(), account: Account, pence: Pence })),
    corrected: z.boolean(),
    correctable: z
      .boolean()
      .meta({ description: 'People wrote it, and it was not corrected yet.' }),
  })
  .meta({ id: 'JournalEntry', description: 'A debit is above zero and a credit is below it.' });

const DepositItem = z.strictObject({
  id: z.string(),
  kind: z.string(),
  pence: Pence,
  feePence: Pence,
  /** No signed message comes for it, or none came in time. */
  needsPerson: z.boolean(),
  cameBack: z.boolean().meta({
    description:
      'An earlier deposit that the bank refused. Its entry comes by itself once that deposit is in the book.',
  }),
  prepared: z.boolean().meta({ description: 'An entry for it waits for the reviewer.' }),
});
export const Deposit = z
  .strictObject({
    id: z.string(),
    pence: Pence,
    arrivesOn: LocalDate,
    status: z.enum(['open', 'posted', 'failed']),
    problem: z.enum(DEPOSIT_PROBLEMS).nullable(),
    items: z.number().int(),
    unknown: z.array(DepositItem).meta({ description: 'Not in the book yet, at most 100.' }),
  })
  .meta({ id: 'Deposit' });
export const PaymentProblem = z
  .strictObject({
    id: z.string(),
    type: z.string(),
    account: z.string(),
    happenedAt: Instant,
    problem: z.enum(PAYMENT_PROBLEMS),
    pence: Pence.nullable(),
    currency: z.string().nullable(),
    refs: z.array(z.string()).meta({ description: 'The payment company’s own numbers.' }),
    explanation: z.string().nullable(),
    explainedBy: z.string().nullable(),
  })
  .meta({
    id: 'PaymentProblem',
    description: 'A signed message that did not fit. Nothing was posted.',
  });

export const GiftRecord = z
  .strictObject({
    receiptNo: z.number().int(),
    pence: Pence,
    returnedPence: Pence,
    paidAt: Instant,
    paymentRef: z.string(),
    campaign: z.string(),
    fund: z.string(),
    giftAid: z
      .strictObject({
        name: z.string(),
        givenAt: Instant,
        withdrawnAt: Instant.nullable(),
        claimed: z.boolean(),
      })
      .nullable()
      .meta({ description: 'Opening it is written in the record of the mosque.' }),
  })
  .meta({ id: 'GiftRecord' });

export const Claim = z
  .strictObject({
    id: Id,
    hmrcRef: z.string(),
    gifts: z.number().int(),
    giftPence: Pence,
    backPence: Pence.meta({
      description: 'Of gifts claimed before that came back or were withdrawn.',
    }),
    asksPence: Pence.meta({ description: 'The Gift Aid that this claim asks for.' }),
    paidPence: Pence.meta({ description: 'What HMRC has paid for it, by approved entries.' }),
    shares: z.array(z.strictObject({ fund: Named, pence: Pence })),
    sentOn: LocalDate.nullable(),
    held: z.boolean().meta({ description: 'HMRC is asking about it, so nothing is cleared.' }),
    ...Checked,
  })
  .meta({ id: 'GiftAidClaim' });
export const ClaimSchedule = z
  .strictObject({
    head: z.array(z.string()),
    rows: z.array(z.array(z.string())).max(CLAIM_ROWS),
    totalPence: Pence,
    backPence: Pence.meta({ description: 'Goes in the box for adjustments, not in the schedule.' }),
  })
  .meta({ id: 'ClaimSchedule', description: 'In the order of HMRC’s own spreadsheet.' });

export const ClaimMark = z
  .strictObject({ sentOn: LocalDate.optional(), held: z.boolean().optional() })
  .refine((v) => v.sentOn !== undefined || v.held !== undefined, 'Say what changed.')
  .meta({ id: 'ClaimMark' });
const explanation = (max: number) => text(max).refine(saysSomething, 'Say it in a few words.');
export const ProblemExplanation = z
  .strictObject({ explanation: explanation(500) })
  .meta({ id: 'ProblemExplanation' });
export const EntryExplanation = z
  .strictObject({ explanation: explanation(300) })
  .meta({ id: 'EntryExplanation' });

const Balance = z.number().int().min(-MOST_PENCE).max(MOST_PENCE);
export const STATEMENT_LINES = 2000;
export const StatementInput = z
  .strictObject({
    fromOn: LocalDate,
    toOn: LocalDate,
    openingPence: Balance,
    closingPence: Balance,
    rows: z
      .array(
        z.strictObject({
          on: LocalDate,
          text: text(100),
          pence: Balance.refine((n) => n !== 0, 'A line moves some money.'),
        }),
      )
      .max(STATEMENT_LINES),
  })
  .meta({ id: 'StatementInput' });
export const Statement = z
  .strictObject({
    id: Id,
    fromOn: LocalDate,
    toOn: LocalDate,
    openingPence: Pence,
    closingPence: Pence,
    state: z.enum(['matching', 'ready', 'approved', 'dropped']),
    note: z.string().nullable().meta({ description: 'Why the reviewer sent it back.' }),
    gap: z.string().nullable().meta({ description: 'What still keeps it from being closed.' }),
    lines: z.number().int(),
    openLines: z.number().int(),
    openEntries: z.number().int(),
    explained: z
      .strictObject({
        lines: z.number().int(),
        linesPence: Pence,
        linesOutPence: Pence,
        entries: z.number().int(),
        entriesPence: Pence,
        entriesOutPence: Pence,
      })
      .meta({
        description:
          'What has an explanation in place of a match. Money in less money out, and the money out by itself.',
      }),
    bookPence: Pence.meta({ description: 'At the bank on the last day, as the book has it.' }),
    workedBy: z.array(z.string()).meta({
      description: 'Who entered, matched, explained or finished it. None of them can approve it.',
    }),
    ...Checked,
  })
  .meta({ id: 'BankStatement' });
const InTheBook = {
  journalId: Id,
  kind: z.string(),
  label: z.string().meta({ description: 'Its purpose, or the payment company’s own number.' }),
  bookedOn: LocalDate,
};
const Match = z.strictObject(InTheBook);
export const StatementLine = z
  .strictObject({
    id: Id,
    onDay: LocalDate,
    text: z.string(),
    pence: Pence,
    match: Match.nullable(),
    explanation: z.string().nullable(),
    answeredBy: z.string().nullable(),
    could: z.array(Match).meta({
      description:
        'Entries of the same amount without a line, nearest day first. A person chooses.',
    }),
  })
  .meta({ id: 'StatementLine' });
export const StatementEntry = z
  .strictObject({
    ...InTheBook,
    pence: Pence,
    explanation: z.string().nullable(),
    explainedBy: z.string().nullable(),
  })
  .meta({ id: 'StatementEntry', description: 'In the book, and not on the statement.' });
export const LineAnswer = z
  .union([
    z.strictObject({ journalId: Id }),
    z.strictObject({ explanation: explanation(300) }),
    z.strictObject({ open: z.literal(true) }),
  ])
  .meta({ id: 'LineAnswer' });

const Count = z.number().int();
export const FinanceOverview = z
  .strictObject({
    test: Test,
    bookTest: z.boolean().nullable().meta({
      description:
        'Whether this book is a rehearsal, whatever the platform runs in now. Null before the first charity.',
    }),
    charity: Charity.nullable(),
    funds: z.array(z.strictObject({ ...Named.shape, bankPence: Pence, providerPence: Pence })),
    toCheck: z.strictObject({
      charity: Count,
      fund: Count,
      campaign: Count,
      entry: Count,
      claim: Count,
      statement: Count,
    }),
    problems: Count,
    openDeposits: Count,
  })
  .meta({ id: 'FinanceOverview' });

const WHAT = ['charity', 'fund', 'campaign', 'entry', 'claim'] as const;
export const MoneyDecision = z
  .discriminatedUnion('result', [
    z.strictObject({
      result: z.literal('approved'),
      what: z.enum([...WHAT, 'statement']),
      id: Id,
      independent: z.boolean().default(false).meta({
        description: 'For a payment out or a correction: you and your family gain nothing from it.',
      }),
    }),
    z.strictObject({
      result: z.literal('refused'),
      what: z.enum(WHAT),
      id: Id,
      reason: text(500, 3),
    }),
  ])
  .meta({ id: 'MoneyDecision' });

const at = params({ slug: Slug });
const mosque = params({ mosqueId: Id });
const paged = z.strictObject(pageQuery);
const one = <K extends string>(name: K) =>
  params({ mosqueId: Id, [name]: Id } as Record<'mosqueId' | K, typeof Id>);
const FINANCE = '/v1/mosques/{mosqueId}/finance';
const staff = { tag: 'Finance', access: 'staff' } as const;

export const financeRoutes = {
  // For anybody, without an account
  getGiving: route({
    method: 'get',
    path: '/v1/public/mosques/{slug}/giving',
    tag: 'Giving',
    access: 'public',
    summary: 'What can be given to now, who receives it and what it is spent on',
    params: at,
    responses: { 200: ok(Giving) },
  }),
  startGift: route({
    method: 'post',
    path: '/v1/public/mosques/{slug}/gifts',
    tag: 'Giving',
    access: 'public',
    summary: 'Open a payment page. The same key and details always open the same one.',
    params: at,
    headers: IdempotencyHeader,
    body: GiftInput,
    responses: { 201: ok(GiftPage) },
  }),
  findGift: route({
    method: 'post',
    path: '/v1/public/mosques/{slug}/gifts/status',
    tag: 'Giving',
    access: 'public',
    summary: 'One gift, for whoever holds its reference',
    params: at,
    body: GiftReference,
    responses: { 200: ok(Gift) },
  }),
  receivePayment: route({
    method: 'post',
    path: '/v1/payments/{account}/events',
    tag: 'Giving',
    access: 'provider',
    summary: 'Signed messages from the payment company. Nobody else can call it.',
    params: params({ account: z.string().regex(/^acct_[A-Za-z0-9]{8,64}$/) }),
    headers: z.object({ 'stripe-signature': z.string().min(1).max(2000) }),
    responses: { 200: ok(Ok) },
  }),

  // For the treasurer and the reviewer
  getFinance: route({
    ...staff,
    method: 'get',
    path: FINANCE,
    summary: 'What each fund holds, and what waits for somebody',
    params: mosque,
    responses: { 200: ok(FinanceOverview) },
  }),
  decideMoney: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/decisions`,
    summary: 'Check what somebody else prepared',
    params: mosque,
    body: MoneyDecision,
    responses: { 200: ok(Ok) },
  }),
  listCharities: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/charities`,
    summary: 'The charity and its accounts, newest first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(Charity)) },
  }),
  prepareCharity: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/charities`,
    summary: 'Enter the charity, or a new payment or bank account of the same charity',
    params: mosque,
    headers: IdempotencyHeader,
    body: CharityInput,
    responses: { 201: ok(Charity) },
  }),
  listFunds: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/funds`,
    summary: 'Funds with their rules, newest first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(Fund)) },
  }),
  prepareFund: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/funds`,
    summary: 'Prepare a fund. Its rules never change later.',
    params: mosque,
    headers: IdempotencyHeader,
    body: FundInput,
    responses: { 201: ok(Fund) },
  }),
  closeFund: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/funds/{fundId}/closure`,
    summary: 'Close a fund at once. Its campaigns take nothing any more, and it stays in the book.',
    params: one('fundId'),
    responses: { 200: ok(Fund) },
  }),
  listCampaigns: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/campaigns`,
    summary: 'Campaigns, newest first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(Campaign)) },
  }),
  prepareCampaign: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/campaigns`,
    summary: 'Prepare a campaign for one fund, with limits and an end',
    params: mosque,
    headers: IdempotencyHeader,
    body: CampaignInput,
    responses: { 201: ok(Campaign) },
  }),
  stopCampaign: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/campaigns/{campaignId}/stop`,
    summary: 'Stop a campaign at once. It cannot be started again.',
    params: one('campaignId'),
    responses: { 200: ok(Campaign) },
  }),
  listMoneyEntries: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/entries`,
    summary: 'Entries that people prepared, newest first',
    params: mosque,
    query: z.strictObject({ ...pageQuery, view: z.enum(['waiting', 'all']).default('all') }),
    responses: { 200: ok(page(MoneyEntry)) },
  }),
  prepareMoneyEntry: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/entries`,
    summary: 'Prepare a payment out, Gift Aid received, an explanation or a correction',
    params: mosque,
    headers: IdempotencyHeader,
    body: MoneyEntryInput,
    responses: { 201: ok(MoneyEntry) },
  }),
  listJournal: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/journal`,
    summary: 'The book, newest first',
    params: mosque,
    query: z.strictObject({ ...pageQuery, fundId: Id.optional() }),
    responses: { 200: ok(page(JournalEntry)) },
  }),
  listDeposits: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/deposits`,
    summary: 'What the payment company sent to the bank, newest first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(Deposit)) },
  }),
  listPaymentProblems: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/payment-problems`,
    summary: 'Signed messages that did not fit, open ones first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(PaymentProblem)) },
  }),
  explainPaymentProblem: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/payment-problems/{eventId}/explanation`,
    summary: 'Say what it was. Nothing is posted.',
    params: params({ mosqueId: Id, eventId: z.string().max(255) }),
    body: ProblemExplanation,
    responses: { 200: ok(Ok) },
  }),
  getGiftRecord: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/gifts/{receiptNo}`,
    summary: 'One gift by the number on its receipt. There is no list and no search by name.',
    params: params({ mosqueId: Id, receiptNo: z.coerce.number().int().min(1).max(2_000_000_000) }),
    responses: { 200: ok(GiftRecord) },
  }),
  withdrawGiftAid: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/gifts/{receiptNo}/gift-aid-withdrawal`,
    summary: 'The donor withdrew their declaration. What was claimed is given back.',
    params: params({ mosqueId: Id, receiptNo: z.coerce.number().int().min(1).max(2_000_000_000) }),
    responses: { 200: ok(GiftRecord) },
  }),
  listClaims: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/claims`,
    summary: 'Gift Aid claims, newest first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(Claim)) },
  }),
  prepareClaim: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/claims`,
    summary: 'Prepare a claim of every gift that may be claimed now',
    params: mosque,
    headers: IdempotencyHeader,
    responses: { 201: ok(Claim) },
  }),
  getClaimSchedule: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/claims/{claimId}/schedule`,
    summary: 'The rows for HMRC, with names. Opening it is written in the record of the mosque.',
    params: one('claimId'),
    responses: { 200: ok(ClaimSchedule) },
  }),
  markClaim: route({
    ...staff,
    method: 'patch',
    path: `${FINANCE}/claims/{claimId}`,
    summary: 'Say when it was sent to HMRC, or that HMRC is asking about it',
    params: one('claimId'),
    body: ClaimMark,
    responses: { 200: ok(Claim) },
  }),
  listStatements: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/statements`,
    summary: 'Bank statements, newest first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(Statement)) },
  }),
  enterStatement: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/statements`,
    summary: 'Enter a bank statement with all its lines',
    params: mosque,
    headers: IdempotencyHeader,
    body: StatementInput,
    responses: { 201: ok(Statement) },
  }),
  getStatement: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/statements/{statementId}`,
    summary: 'One statement, and what is still open',
    params: one('statementId'),
    responses: { 200: ok(Statement) },
  }),
  listStatementLines: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/statements/{statementId}/lines`,
    summary: 'Its lines in the order they were entered',
    params: one('statementId'),
    query: z.strictObject({
      ...pageQuery,
      view: z.enum(['open', 'explained', 'all']).default('all'),
    }),
    responses: { 200: ok(page(StatementLine)) },
  }),
  answerStatementLine: route({
    ...staff,
    method: 'put',
    path: `${FINANCE}/statements/{statementId}/lines/{lineId}`,
    summary: 'Match a line with an entry, or say why the book has none',
    params: params({ mosqueId: Id, statementId: Id, lineId: Id }),
    body: LineAnswer,
    responses: { 200: ok(Statement) },
  }),
  listStatementEntries: route({
    ...staff,
    method: 'get',
    path: `${FINANCE}/statements/{statementId}/entries`,
    summary: 'Entries in the book that are not on this statement',
    params: one('statementId'),
    query: paged,
    responses: { 200: ok(page(StatementEntry)) },
  }),
  explainStatementEntry: route({
    ...staff,
    method: 'put',
    path: `${FINANCE}/statements/{statementId}/entries/{journalId}`,
    summary: 'Say why the bank does not show it yet',
    params: params({ mosqueId: Id, statementId: Id, journalId: Id }),
    body: EntryExplanation,
    responses: { 200: ok(Statement) },
  }),
  moveStatement: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/statements/{statementId}/state`,
    summary: 'Mark a statement ready to check, take it back, or drop it',
    params: one('statementId'),
    body: z
      .strictObject({ to: z.enum(['ready', 'matching', 'dropped']) })
      .meta({ id: 'StatementMove' }),
    responses: { 200: ok(Statement) },
  }),
  returnStatement: route({
    ...staff,
    method: 'post',
    path: `${FINANCE}/statements/{statementId}/return`,
    summary: 'The reviewer sends it back with a note',
    params: one('statementId'),
    body: z.strictObject({ note: text(500, 3) }).meta({ id: 'StatementReturn' }),
    responses: { 200: ok(Statement) },
  }),
} as const;
