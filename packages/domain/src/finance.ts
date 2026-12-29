import { isLocalDate } from './local-time.js';

/** Which register names the charity. Small charities may be known to HMRC only. */
export const REGISTERS = ['england_wales', 'scotland', 'northern_ireland', 'hmrc_only'] as const;
export type Register = (typeof REGISTERS)[number];

/** Zakat has its own kind so that nobody has to guess it from a name. */
export const FUND_KINDS = ['general', 'restricted', 'zakat'] as const;
export type FundKind = (typeof FUND_KINDS)[number];

export const ACCOUNTS = [
  'provider',
  'bank',
  'donations',
  'fees',
  'refunds',
  'disputes',
  'gift_aid',
  'spending',
] as const;
export type Account = (typeof ACCOUNTS)[number];

export const GIFT_STATES = ['started', 'paid', 'expired', 'failed'] as const;
export type GiftState = (typeof GIFT_STATES)[number];

/** Where money the payment company moved by itself can belong. */
export const ITEM_ACCOUNTS = ['donations', 'fees', 'refunds', 'disputes'] as const;

/** An entry prepared by a person. Everything else is posted from what the payment company signed. */
export const ENTRY_KINDS = ['payment_out', 'provider_item', 'gift_aid', 'correction'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** HMRC takes 1,000 rows in one schedule. */
export const CLAIM_ROWS = 1000;
/** Stripe takes nothing below 30p. A pound also keeps the fee from eating the gift. */
export const LEAST_GIFT_PENCE = 100;
export const MOST_GIFT_PENCE = 1_000_000;
/** The payment page stays open this long, which is the shortest the company allows. */
export const CHECKOUT_MINUTES = 30;
/** So a second try to open the same page has these minutes. */
export const TRY_AGAIN_MINUTES = 5;
/** The company tries to deliver a message for three days. After that a person has to say what it was. */
export const SIGNED_WAIT_DAYS = 3;

/** Why a signed message is not in the book. A person reads about it and explains it. */
export const PAYMENT_PROBLEMS = [
  /** Not in a shape that we know. */
  'unreadable',
  'currency',
  'amount',
  /** Not one of our payment pages, for example a payment that somebody asked for in the dashboard. */
  'no_gift',
  'other_account',
  'other_page',
  'paid_twice',
  /** Its payment or its deposit never arrived. */
  'nothing_to_match',
  /** Somebody had explained the movement by hand before the message came. */
  'answered',
  /** A deposit that somebody asked for by hand. The company does not say what is inside. */
  'by_hand',
  /** The book refused the entry. */
  'not_accepted',
] as const;
export type PaymentProblem = (typeof PAYMENT_PROBLEMS)[number];
/** Why a deposit stays open although nothing in it is unknown. */
export const DEPOSIT_PROBLEMS = ['currency', 'sum', 'item_amount'] as const;
export type DepositProblem = (typeof DEPOSIT_PROBLEMS)[number];

const GBP = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
/** 123450 is £1,234.50. */
export const pounds = (pence: number): string => GBP.format(pence / 100).replace('-', '−');

/** An amount as people write it: 25, 25.50 or £1,250.50. Null when it is not one exact amount. */
export function penceOf(text: string): number | null {
  const found = /^([-−]?)£?((?:\d{1,3}(?:,\d{3})+|\d{1,9}))(?:\.(\d{2}))?$/.exec(text.trim());
  if (!found) return null;
  const [, sign, whole = '', pence = '00'] = found;
  const total = Number(whole.replaceAll(',', '')) * 100 + Number(pence);
  return sign && total ? -total : total;
}

/** The tax a charity can ask for: 25p in the pound, worked out on the total. */
export const giftAidOn = (pence: number): number => Math.floor(pence / 4);

/**
 * How the Gift Aid of one claim is shared between the funds that receive it. The shares add up to
 * what the whole claim asks for, and none is more than its own part to the next penny.
 */
export function giftAidShares(
  parts: readonly { fundId: string; pence: number }[],
): { fundId: string; pence: number }[] {
  const shares = parts.map((p) => ({ fundId: p.fundId, pence: Math.floor(p.pence / 4) }));
  const rest = parts.map((p) => p.pence - 4 * Math.floor(p.pence / 4));
  const asked = Math.trunc(parts.reduce((n, p) => n + p.pence, 0) / 4);
  const left = asked - shares.reduce((n, s) => n + s.pence, 0);
  const next = rest.map((_, i) => i).sort((a, b) => (rest[b] ?? 0) - (rest[a] ?? 0) || a - b);
  for (const i of next.slice(0, left)) {
    const share = shares[i];
    if (share) share.pence += 1;
  }
  return shares;
}

export type CampaignState = 'waiting' | 'refused' | 'not_open' | 'open' | 'over' | 'stopped';
export function campaignState(
  c: {
    result: 'approved' | 'refused' | null;
    opensAt: number;
    closesAt: number;
    stoppedAt: number | null;
  },
  now: number,
): CampaignState {
  if (c.result !== 'approved') return c.result ?? 'waiting';
  if (c.stoppedAt !== null) return 'stopped';
  if (now < c.opensAt) return 'not_open';
  return now < c.closesAt ? 'open' : 'over';
}

/**
 * HMRC's model declaration for a single donation, with the amount and the charity filled in:
 * https://www.gov.uk/government/publications/charities-gift-aid-declaration-form-for-a-single-donation
 * Do not reword it. The exact words shown are stored with the gift.
 */
export const declarationText = (pence: number, charity: string): string =>
  `I want to Gift Aid my donation of ${pounds(pence)} to ${charity}. ` +
  'I am a UK taxpayer and understand that if I pay less Income Tax and/or Capital Gains Tax in the ' +
  'current tax year than the amount of Gift Aid claimed on all my donations it is my ' +
  'responsibility to pay any difference.';

/** A spreadsheet starts another cell or another row at some of these. */
const NOT_ONE_CELL = /[\p{Cc}\u2028\u2029]+/gu;
/** Text for one cell of the schedule. A number as long as the one on a card has no place there. */
export const isOneCell = (v: string): boolean =>
  v.search(NOT_ONE_CELL) < 0 && (v.match(/\p{Nd}/gu) ?? []).length < 13;
/**
 * A spreadsheet runs a cell that starts with some signs. After a quotation mark it reads on to the
 * next one, over the end of the cell and the row. A name may start with an apostrophe.
 */
const NOT_PLAIN = /^[^\p{L}\p{N}'’‘ʻ]+/u;
export const startsPlain = (v: string): boolean => !NOT_PLAIN.test(v);

/**
 * An explanation has at least two words. Three dots, a number, or signs that nobody can see tell
 * the reviewer nothing. Some of those signs count as letters, such as the Hangul fillers.
 */
const WORD = '(?:(?!\\p{Default_Ignorable_Code_Point})[\\p{L}\\p{M}]){2}';
const WORDS = new RegExp(`${WORD}.*[ \\t\\r\\n].*${WORD}`, 'su');
export const saysSomething = (v: string): boolean => WORDS.test(v);

export interface Donor {
  title: string | null;
  firstName: string;
  lastName: string;
  house: string;
  postcode: string;
}
/** One row of HMRC's schedule, in its order of columns. Two of them never apply here. */
export function scheduleRow(donor: Donor, giftDate: string, pence: number): string[] {
  const [year = '', month = '', day = ''] = giftDate.split('-');
  const cell = (v: string) => v.replaceAll(NOT_ONE_CELL, ' ').replace(NOT_PLAIN, '');
  return [
    cell(donor.title ?? ''),
    cell(donor.firstName),
    // HMRC asks for a space in place of the hyphen of a double-barrelled name.
    cell(donor.lastName).replaceAll('-', ' '),
    cell(donor.house),
    donor.postcode,
    '',
    '',
    `${day}/${month}/${year.slice(2)}`,
    (pence / 100).toFixed(2),
  ];
}
export const SCHEDULE_HEAD = [
  'Title',
  'First name',
  'Last name',
  'House name or number',
  'Postcode',
  'Aggregated donations',
  'Sponsored event',
  'Donation date',
  'Amount',
] as const;

/** A debit is above zero and a credit is below it. */
export interface Line {
  fundId: string;
  account: Account;
  pence: number;
}

/** Whether every fund in an entry adds up to nothing. */
export function isBalanced(lines: readonly Line[]): boolean {
  const sums = new Map<string, number>();
  for (const l of lines) sums.set(l.fundId, (sums.get(l.fundId) ?? 0) + l.pence);
  return lines.length > 1 && [...sums.values()].every((n) => n === 0);
}

/** One movement inside a deposit, with the funds that its own entry named. */
export interface DepositItem {
  pence: number;
  feePence: number;
  funds: readonly { fundId: string; pence: number }[];
}

/**
 * The entry for a deposit at the bank. Each fund gives up what the payment company held for it and
 * gets the same at the bank. The fee is then taken from the fund that carries it, which can be a
 * different one.
 */
export function depositLines(
  items: readonly DepositItem[],
  feesFrom: ReadonlyMap<string, string>,
): Line[] {
  const totals = new Map<string, Line>();
  const add = (fundId: string, account: Account, pence: number) => {
    const key = `${fundId}:${account}`;
    const line = totals.get(key) ?? { fundId, account, pence: 0 };
    line.pence += pence;
    totals.set(key, line);
  };
  for (const item of items) {
    const [first] = item.funds;
    if (!first || item.funds.reduce((n, f) => n + f.pence, 0) !== item.pence)
      throw new Error('This item does not match its entry');
    for (const f of item.funds) {
      add(f.fundId, 'provider', -f.pence);
      add(f.fundId, 'bank', f.pence);
    }
    const payer = feesFrom.get(first.fundId);
    if (!payer) throw new Error('Nobody said who carries this fee');
    add(payer, 'bank', -item.feePence);
    add(payer, 'fees', item.feePence);
  }
  return [...totals.values()].filter((l) => l.pence !== 0);
}

/** The deposit came back: what the bank had is with the payment company again. */
export const returnedDeposit = (lines: readonly Line[]): Line[] =>
  lines
    .filter((l) => l.account === 'bank')
    .flatMap((l) => [
      { ...l, pence: -l.pence },
      { ...l, account: 'provider' as const, pence: l.pence },
    ]);

export interface StatementRow {
  on: string;
  text: string;
  pence: number;
}
/** Rows pasted from a bank's file: a date, some words and one amount, with money out below zero. */
export function readStatement(pasted: string): { rows: StatementRow[]; wrong: number[] } {
  const rows: StatementRow[] = [];
  const wrong: number[] = [];
  pasted.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const cells = line.includes('\t') ? line.split('\t') : splitCommas(line);
    const on = dateOf(cells[0] ?? '');
    const pence = penceOf(cells.at(-1) ?? '');
    const text = (cells[1] ?? '').replace(/\s+/g, ' ').trim();
    // Exactly three. An amount such as 1,250.50 without quotes makes four, and would be misread.
    if (cells.length !== 3 || !on || !pence || !text) wrong.push(i + 1);
    else rows.push({ on, text: text.slice(0, 100), pence });
  });
  return { rows, wrong };
}
const splitCommas = (line: string) =>
  [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) =>
    (m[1]?.replaceAll('""', '"') ?? m[2] ?? '').trim(),
  );
function dateOf(text: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  const uk = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
  const [y, m, d] = iso ? iso.slice(1) : uk ? [uk[3], uk[2], uk[1]] : [];
  if (!y || !m || !d) return null;
  const date = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isLocalDate(date) ? date : null;
}
