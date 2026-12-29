import { desc, eq, sql } from 'drizzle-orm';
import { AccessError, type Credential, type Database, type SiteTx } from '@mosque/db';
import { recipient } from '@mosque/db/schema/finance';
import type { Payments } from '@mosque/payments';
import { ApiProblem } from '../http/problem.js';
import { ruleOf } from '../registry/shared.js';

export const DONE = { ok: true } as const;
/** Something that decides whether a payment page may be open. The worker closes the pages. */
export const MONEY_CHANGED = 'money.changed';
/** The payment company signed something. The worker writes the book from it. */
export const MONEY_ARRIVED = 'money.arrived';

/** For what either of the two may do alone: the safe direction, or opening a name on record. */
export async function eitherOfThem<T>(
  database: Database,
  credential: Credential,
  mosqueId: string,
  fn: (tx: SiteTx) => Promise<T>,
): Promise<T> {
  try {
    return await database.withSite(credential, mosqueId, 'finance:prepare', fn);
  } catch (error) {
    if (!(error instanceof AccessError) || error.code !== 'forbidden') throw error;
    return database.withSite(credential, mosqueId, 'finance:review', fn);
  }
}

interface TwoPeople {
  preparedBy: string;
  preparedAt: Date;
  result: 'approved' | 'refused' | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reason: string | null;
}
export const peopleOf = (r: TwoPeople) => [r.preparedBy, r.reviewedBy];
export const checked = (tx: SiteTx, r: TwoPeople, name: (id: string | null) => string) => ({
  preparedBy: name(r.preparedBy),
  preparedAt: r.preparedAt.toISOString(),
  mine: r.preparedBy === tx.actor.personId,
  result: r.result,
  reviewedBy: r.reviewedBy && name(r.reviewedBy),
  reviewedAt: r.reviewedAt?.toISOString() ?? null,
  reason: r.reason,
});
/** What a new record starts with. The database compares both with who is signed in, and when. */
export const preparedNow = (tx: SiteTx) => ({
  orgId: tx.orgId,
  mosqueId: tx.mosqueId,
  preparedBy: tx.actor.personId,
  preparedAt: tx.now,
});
/** Test or real: what the charity that was approved last was entered in. A book never changes. */
export const modeOfBook = async (tx: SiteTx): Promise<boolean | undefined> =>
  (
    await tx.db
      .select({ test: recipient.test })
      .from(recipient)
      .where(eq(recipient.result, 'approved'))
      .orderBy(desc(recipient.reviewedAt))
      .limit(1)
  )[0]?.test;
/** Money leaves, or is claimed, only from a book that was made in the mode that runs now. */
export async function sameMode(tx: SiteTx, payments: Payments): Promise<void> {
  const book = await modeOfBook(tx);
  if (book !== undefined && book !== payments.test)
    throw new ApiProblem(
      409,
      'other_mode',
      payments.test
        ? 'This book is for real money, and the platform runs in test mode. Ask the person who runs it.'
        : 'This book was made in test mode, so nothing in it is real. Do not pay from it, and claim nothing from HMRC.',
    );
}
/** Numbers in time order, for a row that has to name itself. */
export async function newId(tx: SiteTx): Promise<string> {
  const { rows } = await tx.db.execute<{ id: string }>(sql`select uuidv7() as id`);
  if (!rows[0]) throw new Error('The database gave no number');
  return rows[0].id;
}

export const RETURNED_FIRST =
  'This is a deposit that came back. Its entry comes by itself once that deposit is in the book, so explain what is still open in that deposit first.';
/** The answer for each rule that the database can refuse by. */
const PROBLEMS: Record<string, [code: string, detail: string]> = {
  already_decided: ['already_decided', 'Somebody has decided this already. Load the page again.'],
  // The charity
  recipient_waiting: [
    'charity_waiting',
    'Another change waits for the reviewer. It needs an answer before you prepare the next one.',
  ],
  recipient_current: ['already_decided', 'Another account was approved at the same moment.'],
  recipient_one_mosque: [
    'account_in_use',
    'Another mosque uses this payment account. Each mosque needs its own, so that no money can mix.',
  ],
  recipient_other_charity: [
    'other_charity',
    'This book belongs to another charity. A Gift Aid declaration cannot move, so a new charity needs a new mosque record. Ask the network team.',
  ],
  recipient_other_mode: [
    'other_mode',
    'This book already holds records of the other mode, test or real, and the two never mix. If no gift, message, deposit or entry has come yet and no bank statement was approved, stop its open campaigns, drop its bank statement and answer the entries that wait. Then try again. Otherwise this needs a new mosque record with another payment account. Ask the network team.',
  ],
  // Funds and campaigns
  fund_fees_from: [
    'fees_fund',
    'The fund that carries the card fees has to be approved, open and carry its own fees.',
  ],
  fund_gift_aid_to: [
    'gift_aid_fund',
    'The fund that receives the Gift Aid has to be approved and open.',
  ],
  campaign_fund_open: ['fund_not_open', 'The fund has to be approved and open first.'],
  campaign_over: ['campaign_over', 'The end of this campaign has passed. Prepare a new one.'],
  // Giving
  campaign_closed: [
    'campaign_closed',
    'This campaign does not take gifts at the moment. Nothing was paid.',
  ],
  gift_amount: ['gift_amount', 'This amount is outside the limits of the campaign.'],
  account_not_checked: [
    'giving_closed',
    'This mosque cannot take gifts at the moment. Nothing was paid.',
  ],
  gift_aid_not_offered: ['gift_aid_not_offered', 'Gift Aid is not claimed here.'],
  declaration_charity: [
    'wording_changed',
    'The declaration has changed. Read it again before you agree.',
  ],
  // Entries
  entry_parts: ['entry_parts', 'The parts do not add up to the amount.'],
  fund_too_little: [
    'fund_too_little',
    'A fund does not hold this much at the bank. Money that is still with the payment company does not count.',
  ],
  entry_item: ['item_explained', 'This item is in the book already.'],
  entry_item_waits: ['item_will_come', RETURNED_FIRST],
  entry_independent: ['say_independent', 'Confirm that you and your family gain nothing from it.'],
  entry_claim: [
    'claim_not_sent',
    'The claim has to be approved and sent to HMRC first, and the money goes to the funds that it names.',
  ],
  claim_overpaid: ['claim_overpaid', 'This is more than the claim asked for.'],
  entry_corrects: [
    'not_correctable',
    'Only an entry that people wrote can be corrected, once, and not after its deposit is in the book.',
  ],
  journal_source: ['already_corrected', 'This entry was corrected already.'],
  // Gift Aid claims
  claim_waiting: ['claim_waiting', 'Another claim waits for the reviewer.'],
  claim_empty: ['claim_empty', 'No gift can be claimed at the moment.'],
  claim_out_of_date: [
    'claim_out_of_date',
    'A gift in this claim came back, its declaration was withdrawn, or a refund did not arrive. Refuse it and prepare a new one.',
  ],
  claim_sent_on: ['claim_sent_on', 'Enter a day from the approval of the claim until today.'],
  // Bank statements
  statement_open: ['statement_open', 'Another statement is still open. Finish or drop it first.'],
  statement_from: ['already_decided', 'A statement for these days was approved already.'],
  statement_future: ['statement_future', 'The statement ends on a day that is still to come.'],
  statement_not_next: [
    'statement_not_next',
    'This statement does not follow the last approved one. Its first day and opening balance have to continue it.',
  ],
  statement_sum: [
    'statement_sum',
    'The opening balance and the lines do not add up to the closing balance.',
  ],
  statement_lines_open: [
    'statement_lines_open',
    'Some lines have no entry and no explanation yet.',
  ],
  statement_entries_open: [
    'statement_entries_open',
    'Some entries in the book are not on the statement and have no explanation yet.',
  ],
  statement_worked_on: [
    'another_person',
    'You matched, explained or finished part of this statement, or nobody wrote down who did. Somebody else has to check it. If nobody else can, send it back: the treasurer then takes each answer back and gives it again.',
  ],
  statement_not_ready: ['statement_not_ready', 'The treasurer has not marked it ready.'],
  statement_locked: [
    'statement_locked',
    'This statement is ready, approved or dropped, so it does not change now.',
  ],
  line_day: ['line_day', 'A line has a day that is outside the statement.'],
  match_amount: ['match_amount', 'The entry and the line are not the same amount.'],
  statement_line_once: ['already_matched', 'Another line has this entry already.'],
  entry_not_open: ['already_matched', 'This entry is on a statement already.'],
};

/** Turn the name of the rule that refused into an answer that a person can act on. */
export function explain(error: unknown): never {
  const rule = ruleOf(error) ?? '';
  if (rule.endsWith('_two_people'))
    throw new ApiProblem(
      409,
      'another_person',
      'You prepared this yourself, so somebody else has to check it.',
    );
  const known = Object.hasOwn(PROBLEMS, rule) ? PROBLEMS[rule] : undefined;
  if (known) throw new ApiProblem(409, ...known);
  throw error;
}
