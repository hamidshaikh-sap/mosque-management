'use client';
import { infiniteQueryOptions, queryOptions, useInfiniteQuery } from '@tanstack/react-query';
import { penceOf, pounds, type StatementRow } from '@mosque/domain';
import { api, ask, type Shape } from './staff-api';

export type Fund = Shape<'Fund'>;
export type Entry = Shape<'MoneyEntry'>;
export type Claim = Shape<'GiftAidClaim'>;
export type Statement = Shape<'BankStatement'>;

export const REGISTER: Record<Shape<'CharityRegister'>, string> = {
  england_wales: 'Charity Commission for England and Wales',
  scotland: 'Scottish Charity Regulator (OSCR)',
  northern_ireland: 'Charity Commission for Northern Ireland',
  hmrc_only: 'In no register, but recognised by HMRC',
};
export const KIND: Record<Shape<'FundKind'>, string> = {
  general: 'General',
  restricted: 'Restricted',
  zakat: 'Zakat',
};
export const ACCOUNT: Record<Shape<'BookAccount'>, string> = {
  provider: 'With the payment company',
  bank: 'At the bank',
  donations: 'Donations',
  fees: 'Fees',
  refunds: 'Refunds',
  disputes: 'Disputes',
  gift_aid: 'Gift Aid',
  spending: 'Spending',
};
export const STATE: Record<Shape<'Campaign'>['state'], string> = {
  waiting: 'Waits for the reviewer',
  refused: 'Refused',
  not_open: 'Not open yet',
  open: 'Open',
  over: 'Over',
  stopped: 'Stopped',
};
export const ENTRY: Record<Entry['kind'], string> = {
  payment_out: 'Payment out',
  provider_item: 'Movement explained',
  gift_aid: 'Gift Aid received',
  correction: 'Correction',
};
const JOURNAL: Record<string, string> = {
  gift: 'Gift',
  refund: 'Refund',
  refund_failed: 'Refund that did not arrive',
  dispute: 'Held back for a dispute',
  dispute_won: 'Dispute won',
  deposit: 'Deposit at the bank',
  deposit_failed: 'Deposit that came back',
  entry: 'Written by staff',
};
export const journalText = ({ kind, source }: { kind: string; source?: string }) =>
  source?.startsWith('correction:') ? 'Correction' : (JOURNAL[kind] ?? plainWords(kind));
/** `other_adjustment` is the payment company's own word for a kind of movement. */
export const plainWords = (code: string) => {
  const words = code.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};
export const PROBLEM: Record<Shape<'PaymentProblem'>['problem'], string> = {
  unreadable: 'We cannot read this message.',
  currency: 'It is not in pounds.',
  amount: 'The amount is not the one that the person agreed to.',
  no_gift: 'It does not come from one of our payment pages.',
  other_account: 'It came to a different account than the gift was for.',
  other_page: 'It belongs to another payment page of the same gift.',
  paid_twice: 'Somebody paid for the same gift twice.',
  nothing_to_match: 'The payment or deposit that it belongs to never arrived.',
  answered: 'Staff explained this movement before the message came.',
  by_hand: 'Somebody asked for this deposit by hand, so nobody can say what is inside.',
  not_accepted: 'The book refused the entry.',
};
export const DEPOSIT_PROBLEM: Record<NonNullable<Shape<'Deposit'>['problem']>, string> = {
  currency: 'It is not in pounds.',
  sum: 'What is inside does not add up to the deposit.',
  item_amount: 'One movement is not the amount that is in the book.',
};
const GAP: Record<string, string> = {
  statement_not_next:
    'It does not continue the last approved statement. Its first day and its opening balance have to follow that one.',
  statement_sum: 'The opening balance and the lines do not add up to the closing balance.',
  statement_lines_open: 'Some lines have no entry and no explanation yet.',
  statement_entries_open:
    'Some entries in the book are not on the statement and have no explanation yet.',
};
export const gapText = (gap: string) => GAP[gap] ?? 'Something in it is still open.';

/** An amount as typed. What nobody can read goes on as it is, so that the form refuses it. */
export const amountOf = (typed: string): number | string | undefined =>
  typed.trim() ? (penceOf(typed) ?? typed) : undefined;
export const AMOUNT_WRONG = 'Enter an amount such as 12 or 12.50.';
/** £1,234.50 as it goes back into a box: 1234.50 */
export const typedAmount = (pence: number) => (pence / 100).toFixed(2);

/** What a pasted statement adds up to, in words, or null while its balances are not readable. */
export function statementSum(rows: readonly StatementRow[], opening: string, closing: string) {
  const [from, to] = [penceOf(opening), penceOf(closing)];
  if (from === null || to === null) return null;
  const end = rows.reduce((n, r) => n + r.pence, from);
  return end === to
    ? { ok: true, text: `The lines lead to the closing balance of ${pounds(to)}.` }
    : {
        ok: false,
        text: `The lines lead to ${pounds(end)}, but the closing balance is ${pounds(to)}. The difference is ${pounds(to - end)}.`,
      };
}

export const moneyKey = (mosqueId: string) => ['money', mosqueId];
const paged = {
  initialPageParam: '',
  getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor,
};
const from = (cursor: string, limit = 20) => ({ limit, ...(cursor ? { cursor } : {}) });

export const moneyQuery = (mosqueId: string) =>
  queryOptions({
    queryKey: [...moneyKey(mosqueId), 'overview'],
    refetchInterval: 60_000,
    queryFn: () =>
      ask(api.GET('/v1/mosques/{mosqueId}/finance', { params: { path: { mosqueId } } })),
  });
export const charitiesQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...moneyKey(mosqueId), 'charities'],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/charities', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
  });
export const fundsQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...moneyKey(mosqueId), 'funds'],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/funds', {
          params: { path: { mosqueId }, query: from(pageParam, 100) },
        }),
      ),
  });
/** The funds that a new fund or campaign can name. */
export function useOpenFunds(mosqueId: string): Fund[] {
  const { data } = useInfiniteQuery(fundsQuery(mosqueId));
  return (data?.pages ?? [])
    .flatMap((p) => p.items)
    .filter((f) => f.result === 'approved' && !f.closedAt);
}
export const campaignsQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...moneyKey(mosqueId), 'campaigns'],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/campaigns', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
  });
export const entriesQuery = (mosqueId: string, view: 'waiting' | 'all') =>
  infiniteQueryOptions({
    queryKey: [...moneyKey(mosqueId), 'entries', view],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/entries', {
          params: { path: { mosqueId }, query: { view, ...from(pageParam) } },
        }),
      ),
  });
export const bookQuery = (mosqueId: string, fundId: string) =>
  infiniteQueryOptions({
    queryKey: [...moneyKey(mosqueId), 'book', fundId],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/journal', {
          params: {
            path: { mosqueId },
            query: { ...from(pageParam), ...(fundId ? { fundId } : {}) },
          },
        }),
      ),
  });
export const depositsQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...moneyKey(mosqueId), 'deposits'],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/deposits', {
          params: { path: { mosqueId }, query: from(pageParam, 10) },
        }),
      ),
  });
export const problemsQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...moneyKey(mosqueId), 'problems'],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/payment-problems', {
          params: { path: { mosqueId }, query: from(pageParam, 10) },
        }),
      ),
  });
export const claimsQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...moneyKey(mosqueId), 'claims'],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/claims', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
  });
export const statementsQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...moneyKey(mosqueId), 'statements'],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/statements', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
  });
export const statementKey = (mosqueId: string, statementId: string) => [
  ...moneyKey(mosqueId),
  'statement',
  statementId,
];
export const statementQuery = (mosqueId: string, statementId: string) =>
  queryOptions({
    queryKey: [...statementKey(mosqueId, statementId), 'itself'],
    queryFn: () =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/statements/{statementId}', {
          params: { path: { mosqueId, statementId } },
        }),
      ),
  });
export const linesQuery = (
  mosqueId: string,
  statementId: string,
  view: 'open' | 'explained' | 'all',
) =>
  infiniteQueryOptions({
    queryKey: [...statementKey(mosqueId, statementId), 'lines', view],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/statements/{statementId}/lines', {
          params: { path: { mosqueId, statementId }, query: { view, ...from(pageParam, 50) } },
        }),
      ),
  });
export const notOnItQuery = (mosqueId: string, statementId: string) =>
  infiniteQueryOptions({
    queryKey: [...statementKey(mosqueId, statementId), 'entries'],
    ...paged,
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/finance/statements/{statementId}/entries', {
          params: { path: { mosqueId, statementId }, query: from(pageParam, 50) },
        }),
      ),
  });
