import { ruleOf, type JobTx, type MoneySite, type WorkerDatabase } from '@mosque/db';
import {
  campaign,
  claim,
  deposit,
  depositItem,
  entry,
  event,
  fund,
  gift,
  journal,
  line,
  recipient,
  statement,
} from '@mosque/db/schema/finance';
import {
  CHECKOUT_MINUTES,
  depositLines,
  localDateAt,
  returnedDeposit,
  SIGNED_WAIT_DAYS,
  TRY_AGAIN_MINUTES,
  type DepositItem,
  type DepositProblem,
  type Line,
  type PaymentProblem,
} from '@mosque/domain';
import { Facts, PaymentsUnavailable, type Payments, type Provider } from '@mosque/payments';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { daily, type Plan } from './deliver.js';
import { moneyWaiting } from './messages.js';
import { siteName } from './timetable.js';

type Site = Pick<MoneySite, 'orgId' | 'mosqueId'>;
type Paid = Extract<Facts, { kind: 'paid' }>;
type Refund = Extract<Facts, { refund: string }>;
type Dispute = Extract<Facts, { dispute: string }>;
type Payout = Extract<Facts, { deposit: string }>;
type Stored = typeof event.$inferSelect;
/**
 * What became of one message. `waits` means that what it belongs to has not arrived, and that ends
 * after some days. `stays` means that a person has something to do first.
 */
type Outcome = 'done' | 'waits' | 'stays' | { problem: PaymentProblem };

const DAY_MS = 86_400_000;
const WAIT_MS = SIGNED_WAIT_DAYS * DAY_MS;
/** Some deposits can never enter the book. The page goes on showing them, and the emails end. */
const REMIND_MS = 30 * DAY_MS;
const BATCH = 500;
/** How many payment pages are closed at the same time, so that a stop of a busy campaign is quick. */
const PAGES_AT_ONCE = 10;
/** No payment page is open for longer. Five minutes more, because clocks differ. */
const PAGE_MS = (CHECKOUT_MINUTES + TRY_AGAIN_MINUTES + 5) * 60_000;

export interface MoneyParts {
  database: WorkerDatabase;
  payments: Payments;
  now: () => Date;
  /** One thing that went wrong and is tried again. It never holds an amount or a number of theirs. */
  trouble: (site: Site, what: string, error: unknown) => void;
  settled: (outcome: string) => void;
}

/**
 * The book, written from what the payment company signed. Everything here can run twice, or at two
 * workers at once: each mosque has one lock, and the database accepts each payment, refund,
 * dispute and deposit once.
 */
export class Money {
  constructor(private readonly parts: MoneyParts) {}

  /** Work through all that waits at one mosque. */
  async post(site: Site): Promise<Record<string, number>> {
    const total: Record<string, number> = {};
    for (;;) {
      const pass = await this.pass(site);
      // These were tried again just now, so only the last answer counts.
      delete total.waits;
      delete total.failed;
      for (const [k, n] of Object.entries(pass)) total[k] = (total[k] ?? 0) + n;
      // A deposit in the book can be what a failed deposit waited for, and that a later deposit.
      if (!pass.posted) return total;
    }
  }

  private async pass(site: Site): Promise<Record<string, number>> {
    const total: Record<string, number> = {};
    const waiting = await this.parts.database.withMoney(site, ({ db }) =>
      db
        .select({ id: event.id })
        .from(event)
        .where(eq(event.state, 'waiting'))
        // Payments first, because a refund or a dispute needs its payment.
        .orderBy(sql`(${event.facts} ->> 'kind') <> 'paid'`, asc(event.happenedAt), asc(event.id))
        .limit(BATCH),
    );
    for (const { id } of waiting) {
      const outcome = await this.settle(site, id);
      if (outcome) total[outcome] = (total[outcome] ?? 0) + 1;
    }
    const posted = await this.postDeposits(site);
    return posted ? { ...total, posted } : total;
  }

  private async settle(site: Site, id: string): Promise<string | null> {
    try {
      const found = await this.parts.database.withMoney(site, async ({ db }) => {
        const [row] = await db.select().from(event).where(eq(event.id, id));
        return row;
      });
      // The list of a deposit is asked for first, so that no lock is held while they answer.
      const list = found && (await this.listFor(site, found));
      const outcome = await this.locked(site, async (tx) => {
        const [row] = await tx.db.select().from(event).where(eq(event.id, id)).for('update');
        if (row?.state !== 'waiting') return null;
        const result = await book(tx, row, list);
        const late = tx.now.getTime() - row.receivedAt.getTime() > WAIT_MS;
        if (result === 'stays' || (result === 'waits' && !late)) return 'waits';
        const problem =
          result === 'done' ? null : result === 'waits' ? 'nothing_to_match' : result.problem;
        await tx.db
          .update(event)
          .set({ state: problem ? 'set_aside' : 'done', problem, handledAt: tx.now })
          .where(eq(event.id, id));
        return problem ? 'set_aside' : 'done';
      });
      if (outcome && outcome !== 'waits') this.parts.settled(outcome);
      return outcome;
    } catch (error) {
      if (!ruleOf(error)) {
        this.parts.trouble(site, 'event', error);
        return 'failed';
      }
      // The database refused the entry and would refuse it again. A person looks at the message.
      this.parts.trouble(site, 'refused', error);
      await this.locked(site, (tx) =>
        tx.db
          .update(event)
          .set({ state: 'set_aside', problem: 'not_accepted', handledAt: tx.now })
          .where(and(eq(event.id, id), eq(event.state, 'waiting'))),
      );
      this.parts.settled('set_aside');
      return 'set_aside';
    }
  }

  private async listFor(site: Site, row: Stored) {
    const facts = Facts.safeParse(row.facts).data;
    if (row.state !== 'waiting' || facts?.kind !== 'deposit' || !facts.automatic) return undefined;
    const known = await this.parts.database.withMoney(site, ({ db }) =>
      db.select({ id: deposit.id }).from(deposit).where(eq(deposit.id, facts.deposit)),
    );
    return known.length ? undefined : this.provider(row.account).depositItems(facts.deposit);
  }

  /**
   * A deposit that came back stands on the signed list of a later one. That proves it, also when
   * the message about it is lost. So nobody has to say what it was, and no gift counts twice.
   */
  private async takeBack(site: Site): Promise<void> {
    const listed = await this.parts.database.withMoney(site, ({ db }) =>
      db
        .selectDistinct({ id: deposit.id })
        .from(depositItem)
        .innerJoin(deposit, eq(depositItem.source, sql`'deposit_failed:' || ${deposit.id}`))
        .where(
          and(sql`${depositItem.source} like 'deposit_failed:%'`, eq(deposit.status, 'posted')),
        ),
    );
    for (const { id } of listed)
      try {
        await this.locked(site, async (tx) => {
          const [message] = await tx.db
            .select()
            .from(event)
            .where(
              sql`${event.facts} ->> 'kind' = 'deposit_failed' and ${event.facts} ->> 'deposit' = ${id}`,
            )
            .orderBy(asc(event.happenedAt))
            .limit(1);
          await returned(tx, id, message ? dayOf(message) : localDateAt(tx.now.getTime()));
        });
      } catch (error) {
        this.parts.trouble(site, 'deposit', error);
      }
  }

  /** Put every deposit whose movements are all known into the book. */
  private async postDeposits(site: Site): Promise<number> {
    await this.takeBack(site);
    const open = await this.parts.database.withMoney(site, ({ db }) =>
      db
        .select({ id: deposit.id })
        .from(deposit)
        .where(eq(deposit.status, 'open'))
        // A deposit that failed comes back inside a later one, so the older one goes first.
        .orderBy(asc(deposit.arrivesOn), asc(deposit.id)),
    );
    let posted = 0;
    for (const { id } of open)
      try {
        if (await this.locked(site, (tx) => postDeposit(tx, id))) posted += 1;
      } catch (error) {
        this.parts.trouble(site, 'deposit', error);
      }
    return posted;
  }

  /**
   * Close every payment page that should not be open: its campaign was stopped or is over, its fund
   * was closed, the charity's account changed, or giving is off at this mosque.
   */
  async closePages(site: Site, givingIsOn: boolean): Promise<number> {
    const now = this.parts.now();
    const pages = await this.parts.database.withMoney(site, ({ db }) =>
      db
        .select({ id: gift.id, ref: gift.sessionRef, account: recipient.providerAccount })
        .from(gift)
        .innerJoin(recipient, eq(recipient.id, gift.recipientId))
        .innerJoin(campaign, eq(campaign.id, gift.campaignId))
        .innerJoin(fund, eq(fund.id, gift.fundId))
        .where(
          and(
            eq(gift.status, 'started'),
            isNotNull(gift.sessionRef),
            gt(gift.createdAt, new Date(now.getTime() - PAGE_MS)),
            givingIsOn
              ? sql`(${campaign.stoppedAt} is not null or ${campaign.closesAt} <= ${now} or ${fund.closedAt} is not null
                  or ${recipient.endedAt} is not null or exists (select from finance.fund payer
                    where payer.id = ${fund.feesFrom} and payer.closed_at is not null))`
              : undefined,
          ),
        )
        .orderBy(asc(gift.id)),
    );
    let closed = 0;
    for (let i = 0; i < pages.length; i += PAGES_AT_ONCE) {
      const answers = await Promise.allSettled(
        pages.slice(i, i + PAGES_AT_ONCE).map(async ({ id, ref, account }) =>
          // When somebody went through it, a signed message says what became of it.
          ref && (await this.provider(account).closePage(ref)) !== 'complete' ? id : null,
        ),
      );
      const ids: string[] = [];
      for (const answer of answers)
        if (answer.status === 'rejected') this.parts.trouble(site, 'page', answer.reason);
        else if (answer.value) ids.push(answer.value);
      if (ids.length)
        await this.locked(site, (tx) =>
          tx.db
            .update(gift)
            .set({ status: 'expired' })
            .where(and(inArray(gift.id, ids), eq(gift.status, 'started'))),
        );
      closed += ids.length;
    }
    return closed;
  }

  /** Ask for the messages of the last days, in case one never arrived. */
  async catchUp(site: MoneySite, days: number): Promise<number> {
    const provider = this.provider(site.account);
    const since = new Date(this.parts.now().getTime() - days * DAY_MS);
    let found = 0;
    let batch: Omit<typeof event.$inferInsert, 'receivedAt'>[] = [];
    const keep = async () => {
      if (batch.length === 0) return;
      found += await this.parts.database.withMoney(site, async (tx) => {
        const { rowCount } = await tx.db
          .insert(event)
          .values(batch.map((e) => ({ ...e, receivedAt: tx.now })))
          .onConflictDoNothing();
        return rowCount ?? 0;
      });
      batch = [];
    };
    for await (const { id, type, happenedAt, facts } of provider.eventsSince(since)) {
      const { orgId, mosqueId, account } = site;
      batch.push({ id, orgId, mosqueId, account, type, facts, happenedAt });
      if (batch.length === 100) await keep();
    }
    await keep();
    return found;
  }

  private provider(account: string): Provider {
    const provider = this.parts.payments.for(account);
    if (!provider) throw new PaymentsUnavailable('no_key', undefined);
    return provider;
  }

  /** One at a time at each mosque. Approving an entry takes the same lock. */
  private locked<T>(site: Site, fn: (tx: JobTx) => Promise<T>): Promise<T> {
    return this.parts.database.withMoney(site, async (tx) => {
      await tx.db.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('book:' || ${tx.mosqueId}, 0))`,
      );
      return fn(tx);
    });
  }
}

type List = Awaited<ReturnType<Provider['depositItems']>>;

async function book(tx: JobTx, row: Stored, list: List | undefined): Promise<Outcome> {
  const read = Facts.safeParse(row.facts);
  if (!read.success || read.data.kind === 'unreadable') return { problem: 'unreadable' };
  const facts = read.data;
  if ('currency' in facts && facts.currency !== 'gbp') return { problem: 'currency' };
  // Only a deposit can be below zero: the company takes from the bank what refunds left open.
  if ('pence' in facts && (facts.pence === 0 || (facts.pence < 0 && !('deposit' in facts))))
    return { problem: 'amount' };
  switch (facts.kind) {
    case 'paid':
      return paid(tx, row, facts);
    case 'ended':
      if (facts.gift)
        await tx.db
          .update(gift)
          .set({ status: facts.why })
          .where(
            and(
              eq(gift.id, facts.gift),
              eq(gift.sessionRef, facts.session),
              eq(gift.status, 'started'),
            ),
          );
      return 'done';
    case 'refund':
      // Asked for and not sent yet, or refused before any money moved.
      if (!facts.moved && !facts.failed) return 'done';
      return wentBack(tx, row, facts, [
        ['refund', facts.refund, -1],
        ...(facts.failed ? [['refund_failed', facts.refund, 1] as const] : []),
      ]);
    case 'dispute':
      return wentBack(tx, row, facts, [['dispute', facts.dispute, -1]]);
    case 'dispute_won':
      return wentBack(tx, row, facts, [['dispute_won', facts.dispute, 1]]);
    case 'deposit':
      return deposited(tx, facts, list);
    case 'deposit_failed':
      return depositFailed(tx, row, facts);
  }
}

async function paid(tx: JobTx, row: Stored, facts: Paid): Promise<Outcome> {
  const [mine] = facts.gift
    ? await tx.db.select().from(gift).where(eq(gift.id, facts.gift)).for('update')
    : [];
  if (!mine) return { problem: 'no_gift' };
  if ((await accountOf(tx, mine.recipientId)) !== row.account) return { problem: 'other_account' };
  if (mine.sessionRef !== facts.session) return { problem: 'other_page' };
  if (mine.status === 'paid')
    return mine.paymentRef === facts.payment ? 'done' : { problem: 'paid_twice' };
  if (mine.pence !== facts.pence) return { problem: 'amount' };
  if (await answered(tx, `payment:${facts.payment}`)) return { problem: 'answered' };
  await write(tx, 'gift', `payment:${facts.payment}`, mine.id, dayOf(row), [
    { fundId: mine.fundId, account: 'provider', pence: mine.pence },
    { fundId: mine.fundId, account: 'donations', pence: -mine.pence },
  ]);
  await tx.db
    .update(gift)
    .set({ status: 'paid', paymentRef: facts.payment, paidAt: row.happenedAt })
    .where(eq(gift.id, mine.id));
  return 'done';
}

type Back = readonly [
  kind: 'refund' | 'refund_failed' | 'dispute' | 'dispute_won',
  id: string,
  1 | -1,
];
/** Money of one gift that left the balance again, or that came back to it. */
async function wentBack(
  tx: JobTx,
  row: Stored,
  facts: Refund | Dispute,
  moves: Back[],
): Promise<Outcome> {
  const [found] = facts.payment
    ? await tx.db.select().from(gift).where(eq(gift.paymentRef, facts.payment))
    : [];
  if (!found) return facts.payment ? 'waits' : { problem: 'no_gift' };
  if ((await accountOf(tx, found.recipientId)) !== row.account) return { problem: 'other_account' };
  if (facts.pence > found.pence) return { problem: 'amount' };
  for (const [kind, id, sign] of moves) {
    const source = `${kind}:${id}`;
    if (await inTheBook(tx, source)) continue;
    if (await answered(tx, source)) return { problem: 'answered' };
    const pence = sign * facts.pence;
    const other = kind.startsWith('refund') ? 'refunds' : 'disputes';
    await write(tx, kind, source, found.id, dayOf(row), [
      { fundId: found.fundId, account: 'provider', pence },
      { fundId: found.fundId, account: other, pence: -pence },
    ]);
  }
  return 'done';
}

/** Keep the list of a deposit. It goes into the book once every movement on it is known. */
async function deposited(tx: JobTx, facts: Payout, list: List | undefined): Promise<Outcome> {
  if (!facts.automatic) return { problem: 'by_hand' };
  if (!list) return 'done';
  const { orgId, mosqueId } = tx;
  const { rowCount } = await tx.db
    .insert(deposit)
    .values({
      id: facts.deposit,
      orgId,
      mosqueId,
      pence: facts.pence,
      arrivesOn: facts.arrivesOn,
      problem: list.currency === 'gbp' ? null : ('currency' satisfies DepositProblem),
      seenAt: tx.now,
    })
    .onConflictDoNothing();
  if (rowCount && list.items.length)
    await tx.db
      .insert(depositItem)
      .values(list.items.map((i) => ({ ...i, orgId, mosqueId, depositId: facts.deposit })));
  return 'done';
}

async function postDeposit(tx: JobTx, id: string): Promise<boolean> {
  const [row] = await tx.db.select().from(deposit).where(eq(deposit.id, id)).for('update');
  if (row?.status !== 'open' || row.problem === 'currency') return false;
  await tx.db.execute(sql`update finance.deposit_item i set journal_id = j.id from finance.journal j
    where i.deposit_id = ${id} and i.journal_id is null
      and j.mosque_id = i.mosque_id and j.source = i.source
      and not exists (select from finance.deposit_item o where o.journal_id = j.id)`);
  const items = await tx.db
    .select({
      id: depositItem.id,
      pence: depositItem.pence,
      feePence: depositItem.feePence,
      journalId: depositItem.journalId,
    })
    .from(depositItem)
    .where(eq(depositItem.depositId, id));
  const say = async (problem: DepositProblem | null) => {
    if (problem !== row.problem)
      await tx.db.update(deposit).set({ problem }).where(eq(deposit.id, id));
    return false;
  };
  if (items.reduce((n, i) => n + i.pence - i.feePence, 0) !== row.pence) return say('sum');
  const journals = items.flatMap((i) => (i.journalId ? [i.journalId] : []));
  if (journals.length === 0 || journals.length < items.length) return say(null);

  const held = await tx.db
    .select({ journalId: line.journalId, fundId: line.fundId, pence: line.pence })
    .from(line)
    .where(and(inArray(line.journalId, journals), eq(line.account, 'provider')))
    .orderBy(asc(line.fundId));
  const known: DepositItem[] = items.map((i) => ({
    pence: i.pence,
    feePence: i.feePence,
    funds: held.filter((l) => l.journalId === i.journalId),
  }));
  if (known.some((i) => i.funds.reduce((n, f) => n + f.pence, 0) !== i.pence))
    return say('item_amount');
  const funds = await tx.db.select({ id: fund.id, feesFrom: fund.feesFrom }).from(fund);
  await tx.db.update(deposit).set({ status: 'posted', problem: null }).where(eq(deposit.id, id));
  await write(
    tx,
    'deposit',
    `deposit:${id}`,
    null,
    row.arrivesOn,
    depositLines(known, new Map(funds.map((f) => [f.id, f.feesFrom]))),
  );
  return true;
}

/** The bank did not take a deposit. The company puts the money into a later one. */
async function depositFailed(tx: JobTx, row: Stored, facts: Payout): Promise<Outcome> {
  // Nobody could list a deposit that a person asked for, so there is nothing to take back.
  if (!facts.automatic) return { problem: 'by_hand' };
  const [known] = await tx.db
    .select()
    .from(deposit)
    .where(eq(deposit.id, facts.deposit))
    .for('update');
  if (!known) {
    // Its list can still be on the way, however long the company does not give it.
    const [listed] = await tx.db
      .select({ id: event.id })
      .from(event)
      .where(
        and(
          eq(event.state, 'waiting'),
          sql`${event.facts} ->> 'kind' = 'deposit' and ${event.facts} ->> 'deposit' = ${facts.deposit}`,
        ),
      )
      .limit(1);
    return listed ? 'stays' : 'waits';
  }
  // It goes into the book first, however long somebody needs to explain what is inside. That is a
  // step of its own, because the database looks at a deposit when its step ends.
  if (known.status === 'open') return 'stays';
  await returned(tx, known.id, dayOf(row));
  return 'done';
}

/** Book a deposit back that is in the book. Once is enough. */
async function returned(tx: JobTx, id: string, bookedOn: string): Promise<void> {
  const { rowCount } = await tx.db
    .update(deposit)
    .set({ status: 'failed' })
    .where(and(eq(deposit.id, id), eq(deposit.status, 'posted')));
  if (!rowCount) return;
  const lines = await tx.db
    .select({ fundId: line.fundId, account: line.account, pence: line.pence })
    .from(line)
    .innerJoin(journal, eq(journal.id, line.journalId))
    .where(eq(journal.source, `deposit:${id}`));
  await write(tx, 'deposit_failed', `deposit_failed:${id}`, null, bookedOn, returnedDeposit(lines));
}

const accountOf = async (tx: JobTx, recipientId: string) =>
  (
    await tx.db
      .select({ account: recipient.providerAccount })
      .from(recipient)
      .where(eq(recipient.id, recipientId))
  )[0]?.account;
const dayOf = (row: Stored) => localDateAt(row.happenedAt.getTime());

const inTheBook = async (tx: JobTx, source: string) =>
  (await tx.db.select({ id: journal.id }).from(journal).where(eq(journal.source, source))).length >
  0;
/** Somebody has already said what this movement was, because its message took too long. */
const answered = async (tx: JobTx, source: string) =>
  (
    await tx.db
      .select({ id: depositItem.id })
      .from(depositItem)
      .where(and(eq(depositItem.source, source), isNotNull(depositItem.journalId)))
  ).length > 0;

async function write(
  tx: JobTx,
  kind: (typeof journal.$inferInsert)['kind'],
  source: string,
  giftId: string | null,
  bookedOn: string,
  lines: Line[],
): Promise<void> {
  const { orgId, mosqueId } = tx;
  const [made] = await tx.db
    .insert(journal)
    .values({ orgId, mosqueId, kind, source, giftId, bookedOn, postedAt: tx.now })
    .returning({ id: journal.id });
  if (!made) throw new Error('The entry was not stored');
  await tx.db
    .insert(line)
    .values(lines.map((l) => ({ ...l, orgId, mosqueId, journalId: made.id })));
}

/** Something waits for the second person. */
export function moneyToCheck(tx: JobTx, staffOrigin: string): Promise<Plan | null> {
  const waiting = async ({ db }: JobTx) => {
    const found: { by: string }[] = [];
    for (const table of [recipient, fund, campaign, entry, claim])
      found.push(
        ...(await db
          .selectDistinct({ by: table.preparedBy })
          .from(table)
          .where(isNull(table.result))),
      );
    found.push(
      ...(await db
        .selectDistinct({ by: statement.preparedBy })
        .from(statement)
        .where(
          and(isNull(statement.result), isNotNull(statement.readyAt), isNull(statement.droppedAt)),
        )),
    );
    return found;
  };
  return daily(
    tx,
    'money.check',
    ['finance:review'],
    waiting,
    async (now) => moneyWaiting('check', await siteName(now), pageOf(now, staffOrigin)),
    // Nobody checks what they prepared.
    ([first, ...rest]) => (rest.every((r) => r.by === first?.by) ? first?.by : undefined),
  );
}

/** A message that fits nothing, or a deposit that stays open. */
export function moneyToExplain(tx: JobTx, staffOrigin: string): Promise<Plan | null> {
  const stuck = async (now: JobTx) => [
    ...(await now.db
      .select({ id: event.id })
      .from(event)
      .where(eq(event.state, 'set_aside'))
      .limit(1)),
    ...(await now.db
      .select({ id: deposit.id })
      .from(deposit)
      .where(
        and(
          eq(deposit.status, 'open'),
          lt(deposit.seenAt, new Date(now.now.getTime() - WAIT_MS)),
          gt(deposit.seenAt, new Date(now.now.getTime() - REMIND_MS)),
        ),
      )
      .limit(1)),
  ];
  return daily(tx, 'money.explain', ['finance:prepare'], stuck, async (now) =>
    moneyWaiting('explain', await siteName(now), pageOf(now, staffOrigin)),
  );
}
const pageOf = (tx: JobTx, staffOrigin: string) => `${staffOrigin}/sites/${tx.mosqueId}/money`;
