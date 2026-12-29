import { declarationText, depositLines, type Line } from '@mosque/domain';
import { eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Database,
  sha256,
  WorkerDatabase,
  type Credential,
  type GiftTx,
  type JobTx,
  type SiteTx,
} from '../src/index.js';
import {
  campaign,
  claim,
  claimItem,
  declaration,
  deposit,
  depositItem,
  entry,
  entryPart,
  event,
  fund,
  gift,
  journal,
  line,
  openItem,
  recipient,
  statement,
  statementLine,
} from '../src/schema/finance.js';
import {
  createTestDatabase,
  enableModule,
  IDS,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertSession,
  siteOf,
  type TestDatabase,
} from '../src/testing.js';

let t: TestDatabase;
let db: Database;
let worker: WorkerDatabase;
const NOW = new Date('2027-07-05T14:00:00+01:00');
const DAY = 86_400_000;
let now = NOW;
const id: Record<string, string> = {};
const ROLES = {
  tess: ['treasurer'],
  theo: ['treasurer'],
  rita: ['finance_reviewer'],
  /** Holds both roles, as in a small mosque. */
  both: ['treasurer', 'finance_reviewer'],
  admin: ['site_admin'],
} as const;

/** What the database said no to: its own name for the rule. */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => 'allowed',
    (
      e: Error & {
        cause?: { constraint?: string; code?: string };
        constraint?: string;
        code?: string;
      },
    ) => e.cause?.constraint ?? e.constraint ?? e.cause?.code ?? e.code ?? e.message,
  );
const cred = (who: string): Credential => ({ token: `${who} ${now.getTime()}`, host: 'staff' });
async function moveTo(time: Date) {
  now = time;
  await t.admin.query('delete from identity.session');
  for (const who of Object.keys(id))
    await insertSession(t.admin, id[who] ?? '', cred(who).token ?? '', { at: now });
}
const later = (ms: number) => moveTo(new Date(now.getTime() + ms));

type Site = 'a1' | 'a2' | 'b1';
type Work<T> = (tx: SiteTx) => Promise<T>;
/** Work at Example North unless another mosque is named. Its own people have a name such as tess-b1. */
const name = (who: string, site: Site) => (site === 'a1' ? who : `${who}-${site}`);
const prepares = <T>(fn: Work<T>, who = 'tess', site: Site = 'a1') =>
  db.withSite(cred(name(who, site)), IDS[site], 'finance:prepare', fn);
const reviews = <T>(fn: Work<T>, who = 'rita', site: Site = 'a1') =>
  db.withSite(cred(name(who, site)), IDS[site], 'finance:review', fn);
const reads = <T>(fn: Work<T>, who = 'tess', site: Site = 'a1') =>
  db.withSite(cred(name(who, site)), IDS[site], 'finance:read', fn);
const here = (tx: { orgId: string; mosqueId: string }) => ({
  orgId: tx.orgId,
  mosqueId: tx.mosqueId,
});
const mine = (tx: SiteTx) => ({
  ...here(tx),
  preparedBy: tx.actor.personId,
  preparedAt: tx.now,
});

const TWO = { recipient, fund, campaign, claim, entry, statement };
/** Somebody else decides. */
const decide = (
  table: keyof typeof TWO,
  row: string,
  o: { who?: string; site?: Site; no?: string; also?: Record<string, unknown> } = {},
) =>
  reviews(
    async (tx) => {
      const { rowCount } = await tx.db
        .update(TWO[table])
        .set({
          reviewedBy: tx.actor.personId,
          reviewedAt: tx.now,
          result: o.no ? 'refused' : 'approved',
          reason: o.no ?? null,
          ...o.also,
        })
        .where(eq(TWO[table].id, row));
      if (!rowCount) throw new Error('nothing to decide');
    },
    o.who,
    o.site,
  );

const charity = (over: Partial<typeof recipient.$inferInsert> = {}, site: Site = 'a1') =>
  prepares(
    async (tx) => {
      const [row] = await tx.db
        .insert(recipient)
        .values({
          ...mine(tx),
          legalName: 'Example Trust (fictional)',
          register: 'england_wales',
          registerNumber: '0000001',
          hmrcRef: 'ZZ00001',
          providerAccount: `acct_Example${site}`,
          bankEnding: '0000',
          authority: 'Fictional minutes for testing',
          ...over,
        })
        .returning({ id: recipient.id });
      return row?.id ?? '';
    },
    'tess',
    site,
  );
const GENERAL = { a1: '1', a2: '2', b1: '3' };
const general = (site: Site) => `10000000-0000-7000-8000-00000000000${GENERAL[site]}`;
const newFund = (over: Partial<typeof fund.$inferInsert> = {}, site: Site = 'a1') =>
  prepares(
    async (tx) => {
      const [row] = await tx.db
        .insert(fund)
        .values({
          ...mine(tx),
          name: 'Zakat',
          kind: 'zakat',
          rules: 'Paid out as the named person decided',
          decidedBy: 'Example Scholar (fictional)',
          decision: 'Fictional letter for testing',
          feesFrom: general(site),
          giftAidTo: general(site),
          ...over,
        })
        .returning({ id: fund.id });
      return row?.id ?? '';
    },
    'tess',
    site,
  );
const newCampaign = (over: Partial<typeof campaign.$inferInsert> = {}, site: Site = 'a1') =>
  prepares(
    async (tx) => {
      const [row] = await tx.db
        .insert(campaign)
        .values({
          ...mine(tx),
          fundId: at[site].zakat,
          title: 'Zakat at Example Mosque',
          about: 'A fictional campaign for testing',
          opensAt: tx.now,
          closesAt: new Date(tx.now.getTime() + 30 * DAY),
          leastPence: 100,
          mostPence: 50_000,
          ...over,
        })
        .returning({ id: campaign.id });
      return row?.id ?? '';
    },
    'tess',
    site,
  );

/** What stands ready at each mosque before a test. */
const at: Record<Site, { recipient: string; zakat: string; campaign: string }> = {
  a1: { recipient: '', zakat: '', campaign: '' },
  a2: { recipient: '', zakat: '', campaign: '' },
  b1: { recipient: '', zakat: '', campaign: '' },
};
async function open(site: Site) {
  const key = { site };
  at[site].recipient = await charity({}, site);
  await decide('recipient', at[site].recipient, key);
  const main = general(site);
  await newFund(
    {
      id: main,
      name: 'General fund',
      kind: 'general',
      rules: 'Running the mosque',
      decidedBy: null,
      decision: null,
    },
    site,
  );
  await decide('fund', main, key);
  at[site].zakat = await newFund({}, site);
  await decide('fund', at[site].zakat, key);
  at[site].campaign = await newCampaign({}, site);
  await decide('campaign', at[site].campaign, key);
}

const giving = <T>(ref: string, fn: (tx: GiftTx) => Promise<T>, site: Site = 'a1') =>
  db.withGift(IDS[site], sha256(ref), fn);
let made = 0;
const DONOR = { firstName: 'Secretname', lastName: 'Donor', house: '1', postcode: 'ZZ1 1ZZ' };
type GiftOptions = {
  pence?: number;
  campaignId?: string;
  aid?: boolean;
  wording?: string;
  site?: Site;
  over?: Partial<typeof gift.$inferInsert>;
};
/** Somebody starts to give. */
async function start(o: GiftOptions = {}) {
  const ref = `GIFT ${String((made += 1))}`;
  const site = o.site ?? 'a1';
  const pence = o.pence ?? 10_000;
  const giftId = await giving(
    ref,
    async (tx) => {
      const [row] = await tx.db
        .insert(gift)
        .values({
          ...here(tx),
          campaignId: o.campaignId ?? at[site].campaign,
          // The database fills in both.
          fundId: at[site].zakat,
          recipientId: at[site].recipient,
          referenceHash: sha256(ref),
          pence,
          createdAt: tx.now,
          ...o.over,
        })
        .returning({ id: gift.id });
      if (o.aid ?? true)
        await tx.db.insert(declaration).values({
          ...here(tx),
          id: row?.id ?? '',
          ...DONOR,
          wording: o.wording ?? declarationText(pence, 'Example Trust (fictional)'),
          givenAt: tx.now,
        });
      return row?.id ?? '';
    },
    site,
  );
  return { ref, id: giftId, payment: `pi_${String(made)}`, pence, site };
}
type Started = Awaited<ReturnType<typeof start>>;

const money = <T>(fn: (tx: JobTx) => Promise<T>, site: Site = 'a1') =>
  worker.withMoney(siteOf(site), fn);
type JournalRow = typeof journal.$inferInsert;
/** Write one entry of the book as the worker does. */
async function post(
  tx: JobTx,
  row: Pick<JournalRow, 'kind' | 'source'> & Partial<JournalRow>,
  lines: Line[],
) {
  const [made] = await tx.db
    .insert(journal)
    .values({ ...here(tx), bookedOn: day(tx.now), postedAt: tx.now, ...row })
    .returning({ id: journal.id });
  const journalId = made?.id ?? '';
  if (lines.length)
    await tx.db.insert(line).values(lines.map((l) => ({ ...here(tx), journalId, ...l })));
  return journalId;
}
const day = (date: Date) => date.toISOString().slice(0, 10);
const pay = (g: Started) =>
  money(async (tx) => {
    await tx.db
      .update(gift)
      .set({ status: 'paid', paymentRef: g.payment, paidAt: tx.now })
      .where(eq(gift.id, g.id));
    return post(tx, { kind: 'gift', source: `payment:${g.payment}`, giftId: g.id }, [
      { fundId: at[g.site].zakat, account: 'provider', pence: g.pence },
      { fundId: at[g.site].zakat, account: 'donations', pence: -g.pence },
    ]);
  }, g.site);
const back = (
  g: Started,
  pence = g.pence,
  source = `refund:re_${g.payment}`,
  kind: 'refund' | 'dispute' | 'refund_failed' | 'dispute_won' = 'refund',
) =>
  money((tx) => {
    const sign = kind === 'refund' || kind === 'dispute' ? -1 : 1;
    const account = kind.startsWith('refund') ? 'refunds' : 'disputes';
    return post(tx, { kind, source, giftId: g.id }, [
      { fundId: at.a1.zakat, account: 'provider', pence: sign * pence },
      { fundId: at.a1.zakat, account, pence: -sign * pence },
    ]);
  });
async function paid(o: GiftOptions = {}) {
  const g = await start(o);
  return { ...g, journal: await pay(g) };
}
type Item = Omit<typeof depositItem.$inferInsert, 'orgId' | 'mosqueId' | 'depositId'>;
const seen = (poId: string, pence: number, items: Item[]) =>
  money(async (tx) => {
    await tx.db
      .insert(deposit)
      .values({ ...here(tx), id: poId, pence, arrivesOn: day(tx.now), seenAt: tx.now });
    await tx.db
      .insert(depositItem)
      .values(items.map((i) => ({ ...here(tx), depositId: poId, ...i })));
  });
/** The payment company sends what it holds for these gifts, less 3%, to the bank. */
async function bank(gifts: Awaited<ReturnType<typeof paid>>[], poId = `po_${String((made += 1))}`) {
  const items = gifts.map((g) => ({
    id: `txn_${g.payment}`,
    kind: 'charge',
    pence: g.pence,
    feePence: g.pence * 0.03,
    source: `payment:${g.payment}`,
    journalId: g.journal,
  }));
  const net = items.reduce((n, i) => n + i.pence - i.feePence, 0);
  await seen(poId, net, items);
  const lines = depositLines(
    items.map((i) => ({ ...i, funds: [{ fundId: at.a1.zakat, pence: i.pence }] })),
    new Map([[at.a1.zakat, general('a1')]]),
  );
  const journalId = await postDeposit(poId, lines);
  return { id: poId, journal: journalId, pence: net };
}
const postDeposit = (poId: string, lines: Line[]) =>
  money(async (tx) => {
    await tx.db.update(deposit).set({ status: 'posted' }).where(eq(deposit.id, poId));
    return post(tx, { kind: 'deposit', source: `deposit:${poId}` }, lines);
  });
type EntryRow = Partial<typeof entry.$inferInsert> & Pick<typeof entry.$inferInsert, 'kind'>;
/** The treasurer prepares an entry. */
const propose = (row: EntryRow, parts: Record<string, number>, who = 'tess') =>
  prepares(async (tx) => {
    const pence = Object.values(parts).reduce((n, p) => n + p, 0);
    const [made] = await tx.db
      .insert(entry)
      .values({ ...mine(tx), purpose: 'Fictional purpose', pence, ...row })
      .returning({ id: entry.id });
    for (const [fundId, p] of Object.entries(parts))
      await tx.db
        .insert(entryPart)
        .values({ ...here(tx), entryId: made?.id ?? '', fundId, pence: p });
    return made?.id ?? '';
  }, who);
const spend = (pence: number, fundId = at.a1.zakat, who = 'tess') =>
  propose({ kind: 'payment_out', payee: 'Example Charity' }, { [fundId]: pence }, who);
const OK = { also: { independent: true } };
const balance = async (fundId: string, account: string) =>
  Number(
    (
      await t.admin.query<{ n: string }>(
        'select coalesce(sum(pence), 0) as n from finance.line where fund_id = $1 and account = $2',
        [fundId, account],
      )
    ).rows[0]?.n,
  );
const count = async (table: string, where = 'true') =>
  Number(
    (
      await t.admin.query<{ n: string }>(
        `select count(*) as n from finance.${table} where ${where}`,
      )
    ).rows[0]?.n,
  );
const newClaim = (who = 'tess') =>
  prepares(async (tx) => {
    const [row] = await tx.db
      .insert(claim)
      .values({ ...mine(tx), hmrcRef: 'filled in by the database' })
      .returning({ id: claim.id, hmrcRef: claim.hmrcRef });
    return row?.id ?? '';
  }, who);
const items = async (claimId: string) =>
  (
    await t.admin.query<{ kind: string; gift_id: string; pence: number }>(
      'select kind, gift_id, pence from finance.claim_item where claim_id = $1 order by kind, pence',
      [claimId],
    )
  ).rows.map((r) => [r.kind, r.gift_id, r.pence]);
async function claimed() {
  const claimId = await newClaim();
  await decide('claim', claimId);
  return claimId;
}
const mark = (claimId: string, set: Partial<typeof claim.$inferInsert>, who = 'tess') =>
  prepares((tx) => tx.db.update(claim).set(set).where(eq(claim.id, claimId)), who).then(
    (r) => r.rowCount,
  );
const stop = (campaignId = at.a1.campaign, as = prepares) =>
  as((tx) =>
    tx.db
      .update(campaign)
      .set({ stoppedAt: tx.now, stoppedBy: tx.actor.personId })
      .where(eq(campaign.id, campaignId)),
  ).then((r) => r.rowCount);
const anotherCampaign = async () => {
  at.a1.campaign = await newCampaign({});
  await decide('campaign', at.a1.campaign);
};
const close = (fundId: string) =>
  prepares((tx) => tx.db.update(fund).set({ closedAt: tx.now }).where(eq(fund.id, fundId))).then(
    (r) => r.rowCount,
  );

beforeEach(async () => {
  t = await createTestDatabase();
  now = NOW;
  db = new Database({
    url: t.url('mosque_api'),
    publicUrl: t.url('mosque_public'),
    now: () => now,
  });
  worker = new WorkerDatabase({ url: t.url('mosque_worker'), now: () => now });
  await insertNetwork(t.admin);
  const until = new Date('2040-01-01');
  for (const [who, roles] of Object.entries(ROLES)) {
    id[who] = await insertPerson(t.admin, who, who);
    for (const role of roles) await insertGrant(t.admin, id[who], role, siteOf('a1'), until);
  }
  for (const site of ['a2', 'b1'] as const)
    for (const [who, role] of [
      ['tess', 'treasurer'],
      ['rita', 'finance_reviewer'],
    ] as const) {
      const key = name(who, site);
      id[key] = await insertPerson(t.admin, key, key);
      await insertGrant(t.admin, id[key], role, siteOf(site), until);
    }
  await moveTo(NOW);
  for (const site of ['a1', 'a2', 'b1'] as const)
    await enableModule(t.admin, site, 'finance', id.admin ?? '');
  await open('a1');
});
afterEach(async () => {
  await db.close();
  await worker.close();
  await t.drop();
});

describe('the charity behind the money', () => {
  const next = { providerAccount: 'acct_ExampleNew1' };

  it('needs two people, also when one person holds both roles', async () => {
    const row = await prepares(async (tx) => {
      const [made] = await tx.db
        .insert(recipient)
        .values({
          ...mine(tx),
          legalName: 'Example Trust (fictional)',
          register: 'england_wales',
          registerNumber: '0000001',
          providerAccount: 'acct_ExampleNew1',
          bankEnding: '0000',
          authority: 'Fictional minutes',
        })
        .returning({ id: recipient.id });
      return made?.id ?? '';
    }, 'both');
    expect(await refusal(decide('recipient', row, { who: 'both' }))).toBe('recipient_two_people');
    await decide('recipient', row);
  });

  it('starts without a decision, in the name of whoever prepares it', async () => {
    for (const over of [
      { reviewedBy: id.rita ?? '', reviewedAt: NOW, result: 'approved' as const },
      { preparedAt: new Date(NOW.getTime() - DAY) },
      { endedAt: NOW },
    ])
      expect(await refusal(charity({ ...next, ...over }))).toBe('23001');
    expect(await refusal(charity({ ...next, preparedBy: id.theo ?? '' }))).toBe('23001');
    expect(await refusal(reviews((tx) => tx.db.insert(recipient).values(BLANK(tx))))).toBe('42501');
  });
  const BLANK = (tx: SiteTx) => ({
    ...mine(tx),
    legalName: 'Example Trust (fictional)',
    register: 'england_wales' as const,
    registerNumber: '0000001',
    providerAccount: 'acct_ExampleNew1',
    bankEnding: '0000',
    authority: 'Fictional minutes',
  });

  it('is decided once, and says nothing else than what was prepared', async () => {
    const row = await charity(next);
    expect(await refusal(decide('recipient', row, { also: { bankEnding: '9999' } }))).toBe('42501');
    await decide('recipient', row, { no: 'The account is not ours' });
    // A decided record is out of reach for good.
    expect(await refusal(decide('recipient', row))).toBe('nothing to decide');
    const [other] = [await charity(next)];
    await decide('recipient', other);
    expect(await refusal(decide('recipient', other, { no: 'Changed my mind' }))).toBe(
      'nothing to decide',
    );
    for (const set of ["result = 'refused', reason = 'x'", "legal_name = 'Another'"])
      expect(
        await refusal(t.admin.query(`update finance.recipient set ${set} where id = $1`, [other])),
        set,
      ).toMatch(/already_decided|23001/);
  });

  it('is not approved and stopped in one step', async () => {
    const [aFund, aCampaign] = [await newFund(), await newCampaign()];
    const stopNow = { stoppedAt: now, stoppedBy: id.rita };
    expect(await refusal(decide('campaign', aCampaign, { also: stopNow }))).toBe('23001');
    expect(await refusal(decide('fund', aFund, { also: { closedAt: now } }))).toBe('23001');
  });

  it('can only be refused with a reason', async () => {
    const row = await charity(next);
    expect(await refusal(decide('recipient', row, { also: { result: 'refused' } }))).toBe(
      'recipient_review',
    );
    expect(await refusal(decide('recipient', row, { also: { reason: 'but' } }))).toBe(
      'recipient_review',
    );
  });

  it('goes from test to real money only while its book is empty', async () => {
    // A campaign that was only practised would take real money at once.
    const first = await charity({ ...next, test: false });
    expect(await refusal(decide('recipient', first))).toBe('recipient_other_mode');
    await stop();
    await decide('recipient', first);
    await decide('recipient', await charity({ providerAccount: 'acct_ExampleNew2', test: true }));
    // One gift that somebody only started is enough: test and real gifts never share a book.
    await anotherCampaign();
    await start({ aid: false });
    await stop();
    const real = await charity({ providerAccount: 'acct_ExampleNew3', test: false });
    expect(await refusal(decide('recipient', real))).toBe('recipient_other_mode');
    await decide('recipient', real, { no: 'This mosque was the rehearsal' });
    await decide('recipient', await charity({ providerAccount: 'acct_ExampleNew3' }));
  });

  it('goes to real money also when a practised campaign is over and nobody stopped it', async () => {
    const first = await charity({ ...next, test: false });
    await later(31 * DAY);
    await decide('recipient', first);
  });

  it('asks the mode of the account in use, not of the first one', async () => {
    // The book opened in test mode and went to real money while it was empty.
    await stop();
    await decide('recipient', await charity({ ...next, test: false }));
    await anotherCampaign();
    await start({ aid: false });
    await decide('recipient', await charity({ providerAccount: 'acct_ExampleNew2', test: false }));
    await stop();
    const test = await charity({ providerAccount: 'acct_ExampleNew3' });
    expect(await refusal(decide('recipient', test))).toBe('recipient_other_mode');
  });

  it.each([
    [
      'a payment message',
      () =>
        db.withProvider('acct_Examplea1', true, (tx) =>
          tx.db.insert(event).values({
            ...here(tx),
            id: 'evt_1',
            account: 'acct_Examplea1',
            type: 'x',
            facts: {},
            happenedAt: tx.now,
            receivedAt: tx.now,
          }),
        ),
    ],
    [
      'a deposit',
      () =>
        money((tx) =>
          tx.db.insert(deposit).values({
            ...here(tx),
            id: 'po_1',
            pence: 100,
            arrivesOn: day(tx.now),
            seenAt: tx.now,
          }),
        ),
    ],
  ])('keeps its mode once the book holds only %s', async (_what, arrives) => {
    await stop();
    await arrives();
    const real = await charity({ ...next, test: false });
    expect(await refusal(decide('recipient', real))).toBe('recipient_other_mode');
  });

  it('keeps its mode while an entry waits, and may change it once that is refused', async () => {
    await stop();
    const waits = await spend(100);
    const real = await charity({ ...next, test: false });
    expect(await refusal(decide('recipient', real))).toBe('recipient_other_mode');
    await decide('entry', waits, { no: 'Only practice' });
    await decide('recipient', real);
  });

  it('ends the account before it, and one waits at a time', async () => {
    const row = await charity(next);
    expect(await refusal(charity({ providerAccount: 'acct_ExampleNew2' }))).toBe(
      'recipient_waiting',
    );
    await decide('recipient', row);
    const { rows } = await t.admin.query<{ id: string }>(
      `select id from finance.recipient where result = 'approved' and ended_at is null`,
    );
    expect(rows).toEqual([{ id: row }]);
  });

  it('never becomes another charity', async () => {
    const row = await charity({ ...next, registerNumber: '0000002' });
    expect(await refusal(decide('recipient', row))).toBe('recipient_other_charity');
    const same = await charity().catch(() => '');
    expect(same).toBe('');
  });

  it('never shares its account with another mosque, under the same operator or another', async () => {
    for (const site of ['a2', 'b1'] as const) {
      const row = await charity({ providerAccount: 'acct_Examplea1' }, site);
      expect(await refusal(decide('recipient', row, { site }))).toBe('recipient_one_mosque');
    }
  });
});

describe('a fund', () => {
  it('for zakat or another purpose names who decided its rules, and where', async () => {
    for (const kind of ['zakat', 'restricted'] as const)
      for (const gap of [{ decidedBy: null }, { decision: null }])
        expect(await refusal(newFund({ kind, ...gap }))).toBe('fund_decision');
  });

  it('gives its fees only to an approved fund that carries its own', async () => {
    const waiting = await newFund({ name: 'Waiting fund' });
    expect(await refusal(newFund({ feesFrom: waiting }))).toBe('fund_fees_from');
    expect(await refusal(newFund({ feesFrom: at.a1.zakat }))).toBe('fund_fees_from');
    expect(await refusal(newFund({ giftAidTo: waiting }))).toBe('fund_gift_aid_to');
  });

  it('is asked the same again when it is approved', async () => {
    const payer = await prepares(async (tx) => {
      const own = '40000000-0000-7000-8000-000000000001';
      await tx.db.insert(fund).values({
        ...mine(tx),
        id: own,
        name: 'Fees fund',
        kind: 'general',
        rules: 'Carries the card fees',
        feesFrom: own,
      });
      return own;
    });
    await decide('fund', payer);
    const row = await newFund({ feesFrom: payer, giftAidTo: null });
    await close(payer);
    expect(await refusal(decide('fund', row))).toBe('fund_fees_from');
  });

  it('closes once, by either person, and nothing else about it changes', async () => {
    expect(await close(at.a1.zakat)).toBe(1);
    expect(await close(at.a1.zakat)).toBe(0);
    for (const as of [prepares, reviews])
      expect(
        await refusal(
          as((tx) =>
            tx.db
              .update(fund)
              .set({ closedAt: new Date(NOW.getTime() - DAY) })
              .where(eq(fund.id, general('a1'))),
          ),
        ),
      ).toBe('23001');
    expect(
      await refusal(prepares((tx) => tx.db.update(fund).set({ rules: 'Something else entirely' }))),
    ).toBe('42501');
    for (const set of ['closed_at = null', `rules = 'Something else'`])
      expect(
        await refusal(t.admin.query(`update finance.fund set ${set} where id = $1`, [at.a1.zakat])),
      ).toBe('23001');
  });
});

describe('F01: a campaign takes money only while it may', () => {
  it('needs an open fund and an end that lies ahead when it is approved', async () => {
    const waiting = await newFund({ name: 'Waiting fund' });
    expect(await refusal(newCampaign({ fundId: waiting }))).toBe('campaign_fund_open');
    const late = await newCampaign({ closesAt: new Date(NOW.getTime() + 3_600_000) });
    const orphan = await newCampaign();
    await later(3_600_000);
    expect(await refusal(decide('campaign', late))).toBe('campaign_over');
    await close(at.a1.zakat);
    expect(await refusal(decide('campaign', orphan))).toBe('campaign_fund_open');
  });

  it('refuses an end in the past, a year too long, and limits outside ours', async () => {
    const start = NOW.getTime();
    expect(await refusal(newCampaign({ opensAt: new Date(start - DAY), closesAt: NOW }))).toBe(
      'campaign_over',
    );
    expect(await refusal(newCampaign({ closesAt: new Date(start + 368 * DAY) }))).toBe(
      'campaign_time',
    );
    expect(await refusal(newCampaign({ leastPence: 99 }))).toBe('campaign_limits');
    expect(await refusal(newCampaign({ mostPence: 1_000_001 }))).toBe('campaign_limits');
    expect(await refusal(newCampaign({ leastPence: 200, mostPence: 199 }))).toBe('campaign_limits');
  });

  it('takes no gift before it is approved, or after it was refused', async () => {
    const row = await newCampaign();
    expect(await refusal(start({ campaignId: row }))).toBe('campaign_closed');
    await decide('campaign', row, { no: 'The words are not right' });
    expect(await refusal(start({ campaignId: row }))).toBe('campaign_closed');
  });

  it('opens at its first moment and closes at its last', async () => {
    const [from, to] = [new Date(NOW.getTime() + DAY), new Date(NOW.getTime() + 2 * DAY)];
    const row = await newCampaign({ opensAt: from, closesAt: to });
    await decide('campaign', row);
    const giveAt = async (ms: number) => {
      await moveTo(new Date(ms));
      return refusal(start({ campaignId: row }));
    };
    expect(await giveAt(from.getTime() - 1)).toBe('campaign_closed');
    expect(await giveAt(from.getTime())).toBe('allowed');
    expect(await giveAt(to.getTime() - 1)).toBe('allowed');
    expect(await giveAt(to.getTime())).toBe('campaign_closed');
  });

  it('takes nothing after a stop by either person, and no page opens for a gift under way', async () => {
    const early = await start();
    expect(await stop(at.a1.campaign, reviews)).toBe(1);
    expect(await refusal(start())).toBe('campaign_closed');
    const show = (g: Started) =>
      giving(g.ref, (tx) => tx.db.update(gift).set({ sessionRef: `cs_${g.id}` }));
    expect(await refusal(show(early))).toBe('campaign_closed');
    // Nobody starts it again.
    expect(await stop()).toBe(0);
    expect(
      await refusal(
        t.admin.query('update finance.campaign set stopped_at = null, stopped_by = null'),
      ),
    ).toBe('23001');
  });

  it('is stopped in one’s own name and at this moment', async () => {
    const wrong = (as: typeof reviews, set: Partial<typeof campaign.$inferInsert>) =>
      refusal(
        as((tx) =>
          tx.db
            .update(campaign)
            .set({ stoppedAt: tx.now, stoppedBy: tx.actor.personId, ...set })
            .where(eq(campaign.id, at.a1.campaign)),
        ),
      );
    // Rita approved this campaign, so another rule already lets Rita write to it.
    for (const as of [prepares, reviews]) {
      expect(await wrong(as, { stoppedBy: id.theo ?? null })).toBe('23001');
      expect(await wrong(as, { stoppedAt: new Date(NOW.getTime() - DAY) })).toBe('23001');
      expect(await wrong(as, { stoppedBy: null })).toBe('23001');
    }
  });

  it('takes nothing once its fund, or the fund that carries the fees, is closed', async () => {
    const early = await start();
    await close(general('a1'));
    expect(await refusal(start())).toBe('campaign_closed');
    expect(
      await refusal(giving(early.ref, (tx) => tx.db.update(gift).set({ sessionRef: 'cs_late' }))),
    ).toBe('campaign_closed');
  });

  it('takes nothing without an account that two people checked', async () => {
    const early = await start();
    const row = await charity({ providerAccount: 'acct_ExampleNew1' });
    await decide('recipient', row);
    // The page would still open at the account that has just ended.
    expect(
      await refusal(giving(early.ref, (tx) => tx.db.update(gift).set({ sessionRef: 'cs_old' }))),
    ).toBe('account_not_checked');
    const { rows } = await t.admin.query<{ recipient_id: string }>(
      'select recipient_id from finance.gift where id = $1',
      [(await start()).id],
    );
    expect(rows).toEqual([{ recipient_id: row }]);
    await t.admin.query('alter table finance.recipient disable trigger user');
    await t.admin.query('update finance.recipient set ended_at = now() where ended_at is null');
    expect(await refusal(start())).toBe('account_not_checked');
  });

  it('takes an amount inside its limits, and works out fund and charity itself', async () => {
    expect(await refusal(start({ pence: 99 }))).toBe('gift_amount');
    expect(await refusal(start({ pence: 50_001 }))).toBe('gift_amount');
    await start({ pence: 100 });
    const g = await start({ pence: 50_000, over: { fundId: general('a1') } });
    const { rows } = await t.admin.query(
      'select fund_id, recipient_id from finance.gift where id = $1',
      [g.id],
    );
    expect(rows).toEqual([{ fund_id: at.a1.zakat, recipient_id: at.a1.recipient }]);
  });

  it('takes nothing while the service is off or the mosque suspended, and still shows a gift', async () => {
    const g = await start();
    const look = () =>
      db.withGift(IDS.a1, sha256(g.ref), (tx) => tx.db.select({ id: gift.id }).from(gift), {
        reading: true,
      });
    await t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [IDS.a1]);
    expect(await refusal(start())).toMatch(/suspended/);
    expect(await look()).toEqual([{ id: g.id }]);
    await t.admin.query(`update registry.mosque set status = 'listed' where id = $1`, [IDS.a1]);
    await t.admin.query('alter table registry.module_state disable trigger user');
    await t.admin.query(`update registry.module_state set enabled = false where mosque_id = $1`, [
      IDS.a1,
    ]);
    expect(await refusal(start())).toMatch(/module_disabled/);
    expect(await look()).toEqual([{ id: g.id }]);
    // Looking changes nothing.
    expect(
      await refusal(
        db.withGift(IDS.a1, sha256(g.ref), (tx) => tx.db.update(gift).set({ sessionRef: 'cs_x' }), {
          reading: true,
        }),
      ),
    ).toBe('25006');
  });

  it('lets a stop that is under way finish before the next gift', async () => {
    let gave: Promise<string> | undefined;
    await prepares(async (tx) => {
      await tx.db
        .update(campaign)
        .set({ stoppedAt: tx.now, stoppedBy: tx.actor.personId })
        .where(eq(campaign.id, at.a1.campaign));
      gave = refusal(start());
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(await gave).toBe('campaign_closed');
    expect(await count('gift')).toBe(0);
  });
});

describe('F02: a gift says nothing about a card, and little about a person', () => {
  it('has no place for a card or a full bank number', async () => {
    const { rows } = await t.admin.query<{ name: string }>(
      `select table_name || '.' || column_name as name from information_schema.columns
        where table_schema = 'finance'`,
    );
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.filter((r) => /card|cvc|cvv|pan\b|sort_code|iban|expiry/.test(r.name))).toEqual([]);
  });

  it('opens for its own reference and no other', async () => {
    const g = await start();
    const seen = (ref: string, site: Site = 'a1') =>
      giving(
        ref,
        async (tx) => [
          (await tx.db.select({ id: gift.id }).from(gift)).length,
          (await tx.db.select({ id: declaration.id }).from(declaration)).length,
        ],
        site,
      );
    expect(await seen(g.ref)).toEqual([1, 1]);
    expect(await seen('GIFT 999')).toEqual([0, 0]);
    expect(await seen(g.ref, 'b1')).toEqual([0, 0]);
    await charity({ providerAccount: 'acct_ExampleWait' });
    await newCampaign();
    for (const table of [recipient, fund, campaign])
      expect(
        await giving('GIFT 999', (tx) =>
          tx.db.select({ id: table.id }).from(table).where(isNull(table.result)),
        ),
      ).toEqual([]);
    for (const table of [event, journal, line, deposit, claim, entry, statement])
      expect(await giving(g.ref, (tx) => tx.db.select({ id: table.id }).from(table))).toEqual([]);
  });

  it('starts unpaid, in this moment and under its own reference', async () => {
    for (const over of [
      { status: 'paid' as const, paymentRef: 'pi_x', paidAt: NOW, receiptNo: 1 },
      { sessionRef: 'cs_x' },
      { returnedPence: 1 },
    ])
      expect(await refusal(start({ over })), JSON.stringify(over)).toBe('23001');
    // The bare insert, so that neither the answer nor a declaration can be what refuses it.
    const bare = (over: Partial<typeof gift.$inferInsert> = {}) =>
      refusal(
        giving('GIFT bare', (tx) =>
          tx.db.insert(gift).values({
            ...here(tx),
            campaignId: at.a1.campaign,
            fundId: at.a1.zakat,
            recipientId: at.a1.recipient,
            referenceHash: sha256('GIFT bare'),
            pence: 100,
            createdAt: tx.now,
            ...over,
          }),
        ),
      );
    expect(await bare({ referenceHash: sha256('another') })).toBe('42501');
    expect(await bare({ createdAt: new Date(0) })).toBe('42501');
    expect(await bare()).toBe('allowed');
  });

  it('is never marked as paid by the web service, and its page never changes', async () => {
    const g = await start();
    const move = (set: Partial<typeof gift.$inferInsert>) =>
      refusal(giving(g.ref, (tx) => tx.db.update(gift).set(set)));
    expect(await move({ status: 'paid' })).toBe('42501');
    expect(await move({ pence: 1 })).toBe('42501');
    expect(await move({ sessionRef: 'cs_1' })).toBe('allowed');
    expect(await move({ sessionRef: 'cs_2' })).toBe('23001');
  });
});

describe('a Gift Aid declaration', () => {
  it('is taken only where the charity and the fund offer it, in words that name the charity', async () => {
    expect(await refusal(start({ wording: 'I want to Gift Aid my donation' }))).toBe(
      'declaration_charity',
    );
    const plain = await newFund({ name: 'No Gift Aid', giftAidTo: null });
    await decide('fund', plain);
    const row = await newCampaign({ fundId: plain });
    await decide('campaign', row);
    expect(await refusal(start({ campaignId: row }))).toBe('gift_aid_not_offered');
    await start({ campaignId: row, aid: false });
    const small = await charity({ providerAccount: 'acct_ExampleNew1', hmrcRef: null });
    await decide('recipient', small);
    expect(await refusal(start())).toBe('gift_aid_not_offered');
    await start({ aid: false });
  });

  it('comes with the gift and never afterwards', async () => {
    const g = await start({ aid: false });
    await later(1000);
    expect(
      await refusal(
        giving(g.ref, (tx) =>
          tx.db.insert(declaration).values({
            ...here(tx),
            id: g.id,
            ...DONOR,
            wording: declarationText(g.pence, 'Example Trust (fictional)'),
            givenAt: tx.now,
          }),
        ),
      ),
    ).toBe('42501');
  });

  it('holds nothing that a spreadsheet would run', async () => {
    const add = (over: Partial<typeof declaration.$inferInsert>) =>
      refusal(
        giving(`PLAIN ${String((made += 1))}`, async (tx) => {
          const [row] = await tx.db
            .insert(gift)
            .values({
              ...here(tx),
              campaignId: at.a1.campaign,
              fundId: at.a1.zakat,
              recipientId: at.a1.recipient,
              referenceHash: sha256(`PLAIN ${String(made)}`),
              pence: 100,
              createdAt: tx.now,
            })
            .returning({ id: gift.id });
          await tx.db.insert(declaration).values({
            ...here(tx),
            id: row?.id ?? '',
            ...DONOR,
            wording: declarationText(100, 'Example Trust (fictional)'),
            givenAt: tx.now,
            ...over,
          });
        }),
      );
    for (const field of ['firstName', 'lastName', 'house'] as const) {
      for (const bad of ['=1+1', '+44', '-1', '@x', '"1', '"=1+1"', '＝1', '＂1'])
        expect(await add({ [field]: bad }), `${field} ${bad}`).toBe('declaration_plain');
      // Each of these starts another cell or row where the schedule is pasted, or is a card number.
      for (const bad of [
        '7\t=1+1',
        '7\nMr',
        '7\rMr',
        'a\u0085b',
        'a\u2028b',
        'a\u2029b',
        '4242 4242-42424242',
        '4242.4242.4242.4242',
        '4242  4242  4242  4242',
      ])
        expect(await add({ [field]: bad }), `${field} ${bad}`).toBe('declaration_one_cell');
    }
    expect(await add({ house: '7', title: 'Mr\tx' })).toBe('declaration_one_cell');
    // The rule looks at each part alone, so a long house name with a short number is fine.
    expect(await add({ firstName: 'Ann 123456', house: 'Flat 1234567' })).toBe('allowed');
    expect(await add({ title: '=1' })).toBe('declaration_plain');
    expect(await add({ postcode: 'ZZ11ZZ' })).toBe('declaration_text');
    expect(await add({ lastName: 'x'.repeat(36) })).toBe('declaration_text');
    expect(await add({ firstName: 'Anne-Marie', lastName: "'t Hooft" })).toBe('allowed');
  });

  it('is withdrawn once, by the treasurer', async () => {
    const g = await paid();
    const withdraw = (set = {}, as = prepares) =>
      as((tx) =>
        tx.db
          .update(declaration)
          .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId, ...set })
          .where(eq(declaration.id, g.id)),
      ).then((r) => r.rowCount);
    expect(await withdraw({}, reviews)).toBe(0);
    expect(await refusal(withdraw({ cancelledBy: id.rita }))).toBe('42501');
    expect(await withdraw()).toBe(1);
    expect(await withdraw()).toBe(0);
    for (const set of ['cancelled_at = null, cancelled_by = null', `last_name = 'Other'`])
      expect(await refusal(t.admin.query(`update finance.declaration set ${set}`))).toBe('23001');
  });
});

describe('F03: what the payment company signed', () => {
  const ACCOUNT = 'acct_Examplea1';
  const arrive = (evt: string, over: Partial<typeof event.$inferInsert> = {}, account = ACCOUNT) =>
    db.withProvider(account, true, async (tx) => {
      const { rowCount } = await tx.db
        .insert(event)
        .values({
          ...here(tx),
          id: evt,
          account,
          type: 'checkout.session.completed',
          facts: { gift: 'x' },
          happenedAt: tx.now,
          receivedAt: tx.now,
          ...over,
        })
        .onConflictDoNothing();
      if (rowCount) await tx.emit({ topic: 'money.arrived', payload: { event: evt } });
      return rowCount;
    });

  it('is stored once, at the mosque of its account', async () => {
    expect(await arrive('evt_1')).toBe(1);
    expect(await arrive('evt_1')).toBe(0);
    expect(await arrive('evt_2', {}, 'acct_Unknown000')).toBeNull();
    const { rows } = await t.admin.query(
      `select mosque_id, topic from ops.outbox where topic = 'money.arrived'`,
    );
    expect(rows).toEqual([{ mosque_id: IDS.a1, topic: 'money.arrived' }]);
  });

  it('is taken in for an account that has ended, and while the mosque is suspended', async () => {
    await decide('recipient', await charity({ providerAccount: 'acct_ExampleNew1' }));
    await t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [IDS.a1]);
    expect(await arrive('evt_1')).toBe(1);
    expect(await arrive('evt_2', {}, 'acct_ExampleNew1')).toBe(1);
  });

  it('is not taken in for the other mode, test or real, of the same account', async () => {
    const seen = (test: boolean) =>
      db.withProvider(ACCOUNT, test, (tx) => Promise.resolve(tx.mosqueId));
    expect([await seen(true), await seen(false)]).toEqual([IDS.a1, null]);
    expect([(await worker.moneySites(true)).length, await worker.moneySites(false)]).toEqual([
      1,
      [],
    ]);
  });

  it('is not taken in for an account that nobody approved', async () => {
    const row = await charity({ providerAccount: 'acct_ExampleNew1' });
    expect(await arrive('evt_1', {}, 'acct_ExampleNew1')).toBeNull();
    await decide('recipient', row, { no: 'Not ours' });
    expect(await arrive('evt_1', {}, 'acct_ExampleNew1')).toBeNull();
  });

  it('cannot name another account, another time or an end', async () => {
    await open('b1');
    for (const over of [
      { account: 'acct_Exampleb1' },
      { receivedAt: new Date(0) },
      { state: 'done' as const },
      siteOf('b1'),
    ])
      expect(await refusal(arrive('evt_9', over)), JSON.stringify(over)).toBe('42501');
  });

  it('opens nothing else, and queues nothing else', async () => {
    await paid();
    await arrive('evt_1');
    const seen = await db.withProvider(ACCOUNT, true, async (tx) => {
      const n = [];
      for (const table of [gift, declaration, journal, line, claim, entry, fund, campaign])
        n.push((await tx.db.select({ id: table.id }).from(table)).length);
      return n;
    });
    expect(seen).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(
      await refusal(
        db.withProvider(ACCOUNT, true, (tx) => tx.emit({ topic: 'draft.submitted', payload: {} })),
      ),
    ).toBe('42501');
    expect(
      await refusal(
        db.withProvider(ACCOUNT, true, (tx) => tx.db.update(event).set({ state: 'explained' })),
      ),
    ).toBe('allowed');
    expect(await count('event', `state = 'waiting'`), 'nothing moved').toBe(1);
  });

  it('moves in one direction, and only a person explains what was set aside', async () => {
    await arrive('evt_1');
    await arrive('evt_2');
    const settle = (evt: string, state: 'done' | 'set_aside' | 'waiting' | 'explained') =>
      refusal(
        money((tx) =>
          tx.db.update(event).set({ state, handledAt: tx.now }).where(eq(event.id, evt)),
        ),
      );
    const explain = (evt: string, set = {}) =>
      prepares((tx) =>
        tx.db
          .update(event)
          .set({
            state: 'explained',
            explanation: 'A test by the company',
            explainedBy: tx.actor.personId,
            ...set,
          })
          .where(eq(event.id, evt)),
      ).then((r) => r.rowCount);
    expect(await explain('evt_1')).toBe(0);
    expect(await settle('evt_1', 'set_aside')).toBe('allowed');
    for (const nothing of [
      '...',
      'Fine',
      '12 34',
      '?? !!',
      'a b',
      '“” ‘’',
      '\u200b\u200b \u200b\u200b',
      '\u00ad\u00ad \ufeff\ufeff',
      ...['\u034f', '\u115f', '\u3164', '\ufe0f', '\uffa0', '\u{e0100}'].map(
        (c) => `${c}${c} ${c}${c}`,
      ),
    ])
      expect(await refusal(explain('evt_1', { explanation: nothing })), nothing).toBe('event_says');
    expect(await settle('evt_1', 'done')).toBe('23001');
    expect(await settle('evt_1', 'explained'), 'a program').toBe('event_explained');
    expect(await refusal(explain('evt_1', { explainedBy: id.rita }))).toBe('42501');
    expect(await refusal(explain('evt_1', { explanation: null }))).toBe('event_explained');
    expect(await explain('evt_1')).toBe(1);
    expect(await explain('evt_1')).toBe(0);
    expect(await settle('evt_2', 'explained')).toBe('23001');
    expect(await settle('evt_2', 'done')).toBe('allowed');
    expect(await settle('evt_2', 'waiting')).toBe('23001');
    expect(await refusal(t.admin.query(`update finance.event set facts = '{"a":1}'`))).toBe(
      '23001',
    );
  });

  it('is posted once, whatever number the event had', async () => {
    const g = await paid();
    expect(await refusal(pay(g))).toBe('journal_source');
    await back(g, 4_000, 'refund:re_1');
    expect(await refusal(back(g, 4_000, 'refund:re_1'))).toBe('journal_source');
    expect(await balance(at.a1.zakat, 'provider')).toBe(6_000);
    expect(await count('journal')).toBe(2);
  });
});

describe('F04: the book', () => {
  const zakat = () => at.a1.zakat;
  const two = (pence: number): Line[] => [
    { fundId: zakat(), account: 'provider', pence },
    { fundId: zakat(), account: 'donations', pence: -pence },
  ];
  const payWith = (
    g: Started,
    lines: Line[],
    row: Partial<JournalRow> = {},
    set: Partial<typeof gift.$inferInsert> = {},
  ) =>
    refusal(
      money(async (tx) => {
        await tx.db
          .update(gift)
          .set({ status: 'paid', paymentRef: g.payment, paidAt: tx.now, ...set })
          .where(eq(gift.id, g.id));
        await post(
          tx,
          { kind: 'gift', source: `payment:${g.payment}`, giftId: g.id, ...row },
          lines,
        );
      }),
    );

  it('refuses an entry that does not balance to the penny inside each fund', async () => {
    const g = await start();
    expect(await payWith(g, [])).toBe('journal_unbalanced');
    expect(await payWith(g, two(10_000).slice(0, 1))).toBe('journal_unbalanced');
    const [a, b] = two(10_000);
    if (!a || !b) throw new Error('two lines');
    expect(await payWith(g, [a, { ...b, pence: -9_999 }])).toBe('journal_unbalanced');
    // As a whole it balances. One fund would have paid for the other.
    expect(await payWith(g, [a, { ...b, fundId: general('a1') }])).toBe('journal_unbalanced');
    expect(await count('journal')).toBe(0);
    expect(await payWith(g, two(10_000))).toBe('allowed');
  });

  it('refuses a gift with another amount, fund, payment or account than its own', async () => {
    const g = await start();
    expect(await payWith(g, two(9_999))).toBe('journal_gift');
    expect(await payWith(g, two(-10_000))).toBe('journal_gift');
    expect(
      await payWith(
        g,
        two(10_000).map((l) => ({ ...l, fundId: general('a1') })),
      ),
    ).toBe('journal_gift');
    expect(await payWith(g, two(10_000), { source: 'payment:pi_other' })).toBe('journal_gift');
    const bankIt = two(10_000).map((l) =>
      l.account === 'donations' ? { ...l, account: 'bank' as const } : l,
    );
    expect(await payWith(g, bankIt)).toBe('journal_gift');
    expect(await payWith(g, two(10_000), { giftId: null })).toBe('journal_gift_is');
  });

  it('marks no gift as paid without its entry, and books no gift that is not paid', async () => {
    const g = await start();
    expect(
      await refusal(
        money((tx) =>
          tx.db
            .update(gift)
            .set({ status: 'paid', paymentRef: g.payment, paidAt: tx.now })
            .where(eq(gift.id, g.id)),
        ),
      ),
    ).toBe('gift_not_booked');
    expect(
      await refusal(
        money((tx) =>
          post(tx, { kind: 'gift', source: `payment:${g.payment}`, giftId: g.id }, two(10_000)),
        ),
      ),
    ).toBe('journal_gift');
  });

  it('never changes, never shrinks and never grows afterwards', async () => {
    const g = await paid();
    for (const table of ['journal', 'line'])
      for (const change of [
        `update finance.${table} set mosque_id = mosque_id`,
        `delete from finance.${table}`,
      ])
        expect(await refusal(t.admin.query(change)), change).toBe('23001');
    expect(await refusal(money((tx) => tx.db.delete(line)))).toBe('42501');
    expect(
      await refusal(money((tx) => tx.db.update(journal).set({ bookedOn: '2027-01-01' }))),
    ).toBe('42501');
    const more: Line[] = [
      { fundId: zakat(), account: 'fees', pence: 5 },
      { fundId: zakat(), account: 'spending', pence: -5 },
    ];
    expect(
      await refusal(
        money((tx) =>
          tx.db.insert(line).values(more.map((l) => ({ ...here(tx), journalId: g.journal, ...l }))),
        ),
      ),
    ).toBe('23001');
    // Nor can an entry be left open for a later transaction.
    expect(
      await refusal(
        money((tx) => post(tx, { kind: 'deposit', source: 'deposit:po_x', madeIn: '1' }, two(100))),
      ),
    ).toBe('42501');
  });

  it('takes an entry of people from their approval and never from a program', async () => {
    expect(
      await refusal(money((tx) => post(tx, { kind: 'entry', source: 'entry:x' }, two(100)))),
    ).toBe('42501');
    expect(
      await refusal(prepares((tx) => post(tx, { kind: 'entry', source: 'entry:x' }, two(100)))),
    ).toBe('42501');
  });

  it('numbers receipts in order, also when two gifts are paid at the same moment', async () => {
    const gifts = [await start(), await start(), await start(), await start()];
    await Promise.all(gifts.map(pay));
    const { rows } = await t.admin.query<{ n: number }>(
      'select receipt_no as n from finance.gift order by 1',
    );
    expect(rows.map((r) => r.n)).toEqual([1, 2, 3, 4]);
  });

  it('counts what went back from each gift, and what came again', async () => {
    const g = await paid();
    const returned = async () =>
      (await t.admin.query<{ n: number }>('select returned_pence as n from finance.gift')).rows[0]
        ?.n;
    await back(g, 4_000, 'refund:re_1');
    expect(await returned()).toBe(4_000);
    await back(g, 6_000, 'dispute:dp_1', 'dispute');
    expect(await returned()).toBe(10_000);
    await back(g, 6_000, 'dispute_won:dp_1', 'dispute_won');
    await back(g, 4_000, 'refund_failed:re_1', 'refund_failed');
    expect(await returned()).toBe(0);
    expect(await balance(zakat(), 'provider')).toBe(10_000);
    // The direction belongs to the kind.
    expect(await refusal(back(g, -100, 'refund:re_2'))).toBe('journal_gift');
    expect(await refusal(back(g, -100, 'dispute_won:dp_2', 'dispute_won'))).toBe('journal_gift');
  });

  it('pays out only what two people approved, and no more than the fund has', async () => {
    await bank([await paid()]);
    const own = await spend(4_000, zakat(), 'both');
    expect(await refusal(decide('entry', own, { who: 'both', ...OK }))).toBe('entry_two_people');
    expect(await refusal(decide('entry', own))).toBe('entry_independent');
    await decide('entry', own, OK);
    expect(await balance(zakat(), 'bank')).toBe(6_000);
    expect(await balance(zakat(), 'spending')).toBe(4_000);
    const tooMuch = await spend(6_001);
    expect(await refusal(decide('entry', tooMuch, OK))).toBe('fund_too_little');
    await decide('entry', await spend(6_000), OK);
    expect(await balance(zakat(), 'bank')).toBe(0);
    // The other fund carried the fee, so it has less than nothing.
    expect(await refusal(decide('entry', await spend(1, general('a1')), OK))).toBe(
      'fund_too_little',
    );
  });

  it('writes nothing when an entry is refused, and lets nobody decide twice', async () => {
    await bank([await paid()]);
    const before = await count('journal');
    const row = await spend(1_000);
    await decide('entry', row, { no: 'No invoice' });
    expect(await count('journal')).toBe(before);
    expect(await refusal(decide('entry', row, OK))).toBe('nothing to decide');
  });

  it('does not spend the same money twice when two reviewers approve at once', async () => {
    await bank([await paid()]);
    const [a, b] = [await spend(6_000), await spend(6_000)];
    const results = await Promise.all([
      refusal(decide('entry', a, OK)),
      refusal(decide('entry', b, OK)),
    ]);
    expect(results.sort()).toEqual(['allowed', 'fund_too_little']);
    expect(await balance(zakat(), 'bank')).toBe(4_000);
  });

  it('needs parts that add up, from the person who prepares and in the same step', async () => {
    await bank([await paid()]);
    const row = await propose(
      { kind: 'payment_out', payee: 'Example Charity', pence: 500 },
      { [zakat()]: 400 },
    );
    expect(await refusal(decide('entry', row, OK))).toBe('entry_parts');
    const none = await propose({ kind: 'payment_out', payee: 'Example Charity', pence: 500 }, {});
    expect(await refusal(decide('entry', none, OK))).toBe('entry_parts');
    const add = (who: string) =>
      refusal(
        prepares(
          (tx) =>
            tx.db
              .insert(entryPart)
              .values({ ...here(tx), entryId: row, fundId: general('a1'), pence: 100 }),
          who,
        ),
      );
    expect(await add('theo')).toBe('42501');
    await later(1000);
    expect(await add('tess')).toBe('42501');
  });

  it('refuses an entry whose details belong to another kind', async () => {
    for (const row of [
      { kind: 'payment_out' as const },
      { kind: 'gift_aid' as const, payee: 'Example' },
      { kind: 'correction' as const },
      { kind: 'provider_item' as const },
    ])
      expect(await refusal(propose(row, { [zakat()]: 100 })), row.kind).toBe('entry_shape');
  });

  it('corrects what people wrote with the exact opposite, once', async () => {
    await bank([await paid()]);
    await decide('entry', await spend(4_000), OK);
    const [wrong] = (
      await t.admin.query<{ id: string }>(`select id from finance.journal where kind = 'entry'`)
    ).rows;
    const correct = (corrects: string, pence = 4_000) =>
      propose({ kind: 'correction', corrects, pence }, {});
    const less = await correct(wrong?.id ?? '', 3_999);
    expect(await refusal(decide('entry', less, OK))).toBe('entry_parts');
    const [first, second] = [await correct(wrong?.id ?? ''), await correct(wrong?.id ?? '')];
    // It gives money back to a fund, so the one who was paid could hide the payment with it.
    expect(await refusal(decide('entry', first))).toBe('entry_independent');
    await decide('entry', first, OK);
    expect(await balance(zakat(), 'bank')).toBe(10_000);
    expect(await balance(zakat(), 'spending')).toBe(0);
    expect(await refusal(decide('entry', second, OK))).toBe('journal_source');
  });

  it('never corrects what the payment company signed, or a correction', async () => {
    const g = await paid();
    const row = await propose({ kind: 'correction', corrects: g.journal, pence: 10_000 }, {});
    expect(await refusal(decide('entry', row, OK))).toBe('entry_corrects');
    await bank([g]);
    await decide('entry', await spend(100), OK);
    const latest = async () =>
      (
        await t.admin.query<{ id: string }>(
          `select id from finance.journal where kind = 'entry' order by id desc limit 1`,
        )
      ).rows[0]?.id ?? '';
    await decide(
      'entry',
      await propose({ kind: 'correction', corrects: await latest(), pence: 100 }, {}),
      OK,
    );
    const again = await propose({ kind: 'correction', corrects: await latest(), pence: 100 }, {});
    expect(await refusal(decide('entry', again, OK))).toBe('entry_corrects');
  });
});

describe('F05: a Gift Aid claim', () => {
  it('takes every gift that may be claimed, and no other', async () => {
    const good = await paid({ pence: 2_000 });
    await paid({ aid: false });
    await start();
    const returned = await paid();
    await back(returned, 1);
    const withdrawn = await paid();
    await prepares((tx) =>
      tx.db
        .update(declaration)
        .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
        .where(eq(declaration.id, withdrawn.id)),
    );
    const row = await newClaim();
    expect(await items(row)).toEqual([['gift', good.id, 2_000]]);
    const { rows } = await t.admin.query('select hmrc_ref from finance.claim');
    expect(rows).toEqual([{ hmrc_ref: 'ZZ00001' }]);
  });

  it('never claims a gift twice, and waits for the one before', async () => {
    const g = await paid();
    const first = await newClaim();
    expect(await refusal(newClaim())).toBe('claim_waiting');
    await decide('claim', first);
    expect(await refusal(newClaim())).toBe('claim_empty');
    expect(
      await refusal(
        t.admin.query(
          `insert into finance.claim_item (org_id, mosque_id, claim_id, gift_id, kind, pence)
           values ($1,$2,$3,$4,'gift',1)`,
          [siteOf('a1').orgId, IDS.a1, first, g.id],
        ),
      ),
    ).toMatch(/claim_item_(once|pk)/);
  });

  it('lets a gift go into another claim after the first was refused', async () => {
    const g = await paid();
    await decide('claim', await newClaim(), { no: 'Look at the names again' });
    expect(await items(await newClaim())).toEqual([['gift', g.id, 10_000]]);
  });

  it('needs somebody else to approve it, who sees that nothing changed meanwhile', async () => {
    const g = await paid();
    const own = await newClaim('both');
    expect(await refusal(decide('claim', own, { who: 'both' }))).toBe('claim_two_people');
    await back(g, 1);
    expect(await refusal(decide('claim', own))).toBe('claim_out_of_date');
    await decide('claim', own, { no: 'A gift went back' });
  });

  it('is not approved once a declaration in it is withdrawn', async () => {
    const g = await paid();
    const row = await newClaim();
    await prepares((tx) =>
      tx.db
        .update(declaration)
        .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
        .where(eq(declaration.id, g.id)),
    );
    expect(await refusal(decide('claim', row))).toBe('claim_out_of_date');
  });

  it('sees a refund that arrives at the very moment of the approval', async () => {
    const g = await paid();
    const row = await newClaim();
    let decided: Promise<string> | undefined;
    await money(async (tx) => {
      await post(tx, { kind: 'refund', source: 'refund:re_1', giftId: g.id }, [
        { fundId: at.a1.zakat, account: 'provider', pence: -10_000 },
        { fundId: at.a1.zakat, account: 'refunds', pence: 10_000 },
      ]);
      decided = refusal(decide('claim', row));
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(await decided).toBe('claim_out_of_date');
  });

  it('gives back what was claimed for a gift that came back later, once', async () => {
    const [part, whole, cancelled] = [await paid(), await paid(), await paid()];
    await claimed();
    await back(part, 4_000);
    await back(whole);
    await prepares((tx) =>
      tx.db
        .update(declaration)
        .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
        .where(eq(declaration.id, cancelled.id)),
    );
    const next = await claimed();
    expect(await items(next)).toEqual(
      [
        ['give_back', part.id, 4_000],
        ['give_back', whole.id, 10_000],
        ['give_back', cancelled.id, 10_000],
      ].sort((a, b) => Number(a[2]) - Number(b[2]) || order(a[1], b[1], [whole.id, cancelled.id])),
    );
    expect(await refusal(newClaim())).toBe('claim_empty');
    await back(part, 1_000, 'refund:re_later');
    expect(await items(await newClaim())).toEqual([['give_back', part.id, 1_000]]);
  });
  const order = (a: unknown, b: unknown, list: unknown[]) => list.indexOf(a) - list.indexOf(b);

  it('gives nothing back when the refund failed before the approval', async () => {
    const [g, cancelled] = [await paid(), await paid()];
    await claimed();
    await back(g, 4_000);
    await prepares((tx) =>
      tx.db
        .update(declaration)
        .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
        .where(eq(declaration.id, cancelled.id)),
    );
    const early = await newClaim();
    expect(await items(early)).toHaveLength(2);
    // The refund did not reach the donor, so the charity has the money again.
    await back(g, 4_000, 'refund_failed:re_1', 'refund_failed');
    expect(await refusal(decide('claim', early))).toBe('claim_out_of_date');
    await decide('claim', early, { no: 'The refund failed' });
    const next = await claimed();
    expect(await items(next), 'only what is still withdrawn').toEqual([
      ['give_back', cancelled.id, 10_000],
    ]);
  });

  it('stops four years after a gift', async () => {
    await paid();
    await moveTo(new Date('2031-07-05T14:00:00+01:00'));
    expect(await refusal(newClaim())).toBe('claim_empty');
    await moveTo(new Date('2031-07-05T13:59:00+01:00'));
    await newClaim();
  });

  it('needs what HMRC calls the charity', async () => {
    await paid();
    await decide(
      'recipient',
      await charity({ providerAccount: 'acct_ExampleNew1', hmrcRef: null }),
    );
    expect(await refusal(newClaim())).toBe('gift_aid_not_offered');
  });

  it('is marked as sent after its approval, by the treasurer and never in the future', async () => {
    await paid();
    const row = await newClaim();
    expect(await mark(row, { sentOn: '2027-07-05' })).toBe(0);
    await decide('claim', row);
    expect(await refusal(mark(row, { sentOn: '2027-07-06' }))).toBe('claim_sent_on');
    expect(await refusal(mark(row, { sentOn: '2027-07-04' }))).toBe('claim_sent_on');
    expect(await mark(row, { sentOn: '2027-07-05' })).toBe(1);
    expect(await refusal(mark(row, { sentOn: null }))).toBe('claim_sent_on');
  });

  it('is paid into the right funds, never above 25p in the pound, and only once', async () => {
    await paid({ pence: 10_000 });
    await paid({ pence: 1_001 });
    const row = await claimed();
    const receive = (parts: Record<string, number>) =>
      propose({ kind: 'gift_aid', claimId: row }, parts);
    const main = general('a1');
    const early = await receive({ [main]: 2_750 });
    expect(await refusal(decide('entry', early))).toBe('entry_claim');
    await mark(row, { sentOn: '2027-07-05' });
    expect(await refusal(decide('entry', await receive({ [main]: 2_751 })))).toBe('claim_overpaid');
    expect(await refusal(decide('entry', await receive({ [at.a1.zakat]: 100 })))).toBe(
      'entry_claim',
    );
    await decide('entry', await receive({ [main]: 2_700 }));
    expect(await refusal(decide('entry', early))).toBe('claim_overpaid');
    await decide('entry', await receive({ [main]: 50 }));
    expect(await balance(main, 'bank')).toBe(2_750);
    expect(await balance(main, 'gift_aid')).toBe(-2_750);
    // A payment that was corrected may be entered again.
    const { rows } = await t.admin.query<{ id: string }>(
      `select journal_id as id from finance.line where pence = 2700`,
    );
    await decide(
      'entry',
      await propose({ kind: 'correction', corrects: rows[0]?.id ?? '', pence: 2_700 }, {}),
      OK,
    );
    await decide('entry', await receive({ [main]: 2_700 }));
  });

  it('gives each fund its own share', async () => {
    const own = await newFund({ name: 'Roof', kind: 'restricted' });
    // This fund keeps its own Gift Aid.
    await t.admin.query('alter table finance.fund disable trigger user');
    await t.admin.query('update finance.fund set gift_aid_to = id where id = $1', [own]);
    await t.admin.query('alter table finance.fund enable trigger user');
    await decide('fund', own);
    const roof = await newCampaign({ fundId: own });
    await decide('campaign', roof);
    const g = await start({ campaignId: roof, pence: 1_000 });
    await money(async (tx) => {
      await tx.db
        .update(gift)
        .set({ status: 'paid', paymentRef: g.payment, paidAt: tx.now })
        .where(eq(gift.id, g.id));
      await post(tx, { kind: 'gift', source: `payment:${g.payment}`, giftId: g.id }, [
        { fundId: own, account: 'provider', pence: 1_000 },
        { fundId: own, account: 'donations', pence: -1_000 },
      ]);
    });
    await paid({ pence: 10_000 });
    const row = await claimed();
    await mark(row, { sentOn: '2027-07-05' });
    const main = general('a1');
    const receive = (parts: Record<string, number>) =>
      propose({ kind: 'gift_aid', claimId: row }, parts);
    expect(await refusal(decide('entry', await receive({ [own]: 251, [main]: 2_499 })))).toBe(
      'claim_overpaid',
    );
    await decide('entry', await receive({ [own]: 250, [main]: 2_500 }));
  });
});

describe('F06: deposits', () => {
  it('are posted when every item is known, and leave each fund what is its own', async () => {
    const gifts = [await paid(), await paid({ pence: 2_000 })];
    const { pence } = await bank(gifts);
    expect(pence).toBe(11_640);
    expect(await balance(at.a1.zakat, 'provider')).toBe(0);
    expect(await balance(at.a1.zakat, 'bank')).toBe(12_000);
    expect(await balance(general('a1'), 'bank')).toBe(-360);
    expect(await balance(general('a1'), 'fees')).toBe(360);
  });

  const half = (g: Awaited<ReturnType<typeof paid>>, over: Partial<Item> = {}): Item => ({
    id: `txn_${g.payment}`,
    kind: 'charge',
    pence: 10_000,
    feePence: 300,
    source: `payment:${g.payment}`,
    journalId: g.journal,
    ...over,
  });
  const lines = (): Line[] => [
    { fundId: at.a1.zakat, account: 'provider', pence: -10_000 },
    { fundId: at.a1.zakat, account: 'bank', pence: 10_000 },
    { fundId: general('a1'), account: 'bank', pence: -300 },
    { fundId: general('a1'), account: 'fees', pence: 300 },
  ];

  it('stay open while an item is unknown or the sum is wrong', async () => {
    const g = await paid();
    await seen('po_1', 9_700, [half(g, { journalId: null })]);
    expect(await refusal(postDeposit('po_1', lines()))).toBe('journal_deposit');
    await money((tx) =>
      tx.db
        .update(depositItem)
        .set({ journalId: g.journal })
        .where(eq(depositItem.depositId, 'po_1')),
    );
    expect(await refusal(postDeposit('po_1', lines()))).toBe('allowed');
    const other = await paid();
    await seen('po_2', 9_701, [half(other)]);
    expect(await refusal(postDeposit('po_2', lines()))).toBe('journal_deposit');
    expect(await refusal(postDeposit('po_unknown', lines()))).toBe('journal_deposit');
  });

  it('never hide a missing penny or an unknown movement among the fees', async () => {
    const withFee = (fee: number): Line[] => [
      { fundId: at.a1.zakat, account: 'provider', pence: -10_000 },
      { fundId: at.a1.zakat, account: 'bank', pence: 10_000 },
      { fundId: general('a1'), account: 'bank', pence: -fee },
      { fundId: general('a1'), account: 'fees', pence: fee },
    ];
    await seen('po_1', 9_701, [half(await paid())]);
    expect(await refusal(postDeposit('po_1', withFee(299)))).toBe('journal_deposit');
    const unknown = { id: 'txn_x', kind: 'other', pence: -1_500, feePence: 0, journalId: null };
    await seen('po_2', 8_200, [half(await paid()), { ...unknown, source: 'item:txn_x' }]);
    expect(await refusal(postDeposit('po_2', withFee(1_800)))).toBe('journal_deposit');
  });

  it('never move money from one fund to another', async () => {
    await seen('po_1', 9_700, [half(await paid())]);
    const swapped = lines().map((l) => ({ ...l, fundId: general('a1') }));
    expect(
      await refusal(
        postDeposit('po_1', [
          { fundId: general('a1'), account: 'provider', pence: -10_000 },
          { fundId: general('a1'), account: 'bank', pence: 9_700 },
          { fundId: general('a1'), account: 'fees', pence: 300 },
        ]),
      ),
      JSON.stringify(swapped[0]),
    ).toBe('journal_deposit');
  });

  it('count each entry of the book once', async () => {
    const g = await paid();
    await bank([g]);
    expect(await refusal(seen('po_2', 9_700, [half(g, { id: 'txn_other' })]))).toBe(
      'deposit_item_once',
    );
  });

  it('take a movement that the company made by itself only after two people say what it is', async () => {
    const g = await paid();
    await seen('po_1', 8_200, [
      half(g),
      {
        id: 'txn_fee',
        kind: 'adjustment',
        pence: -1_500,
        feePence: 0,
        source: 'item:txn_fee',
        journalId: null,
      },
    ]);
    const main = general('a1');
    const say = (pence: number, parts: Record<string, number> = { [main]: pence }) =>
      propose({ kind: 'provider_item', itemId: 'txn_fee', itemAccount: 'fees', pence }, parts);
    expect(await refusal(decide('entry', await say(1_499)))).toBe('entry_item');
    expect(
      await refusal(decide('entry', await say(1_500, { [main]: 1_000, [at.a1.zakat]: 500 }))),
    ).toBe('entry_item');
    const row = await say(1_500);
    const second = await say(1_500);
    await decide('entry', row);
    expect(await balance(main, 'fees')).toBe(1_500);
    expect(await balance(main, 'provider')).toBe(-1_500);
    expect(await refusal(decide('entry', second))).toBe('entry_item');
    // A wrong answer can be taken back until the deposit is posted.
    const { rows } = await t.admin.query<{ id: string }>(
      `select journal_id as id from finance.deposit_item where id = 'txn_fee'`,
    );
    const undo = () =>
      propose({ kind: 'correction', corrects: rows[0]?.id ?? '', pence: 1_500 }, {});
    const spare = await undo();
    await decide('entry', await undo(), OK);
    expect(await count('deposit_item', 'journal_id is null')).toBe(1);
    await decide('entry', second);
    expect(await refusal(decide('entry', spare, OK))).toBe('journal_source');
    // Once it is at the bank, the answer is part of the deposit.
    const { rows: said } = await t.admin.query<{ id: string }>(
      `select journal_id as id from finance.deposit_item where id = 'txn_fee'`,
    );
    await postDeposit('po_1', [
      ...lines(),
      { fundId: main, account: 'provider', pence: 1_500 },
      { fundId: main, account: 'spending', pence: -1_500 },
    ]).catch(() => '');
    expect(await count('deposit', `status = 'posted'`), 'a wrong entry').toBe(0);
    await postDeposit('po_1', [
      { fundId: at.a1.zakat, account: 'provider', pence: -10_000 },
      { fundId: at.a1.zakat, account: 'bank', pence: 10_000 },
      { fundId: main, account: 'provider', pence: 1_500 },
      { fundId: main, account: 'bank', pence: -1_800 },
      { fundId: main, account: 'fees', pence: 300 },
    ]);
    const late = await propose(
      { kind: 'correction', corrects: said[0]?.id ?? '', pence: 1_500 },
      {},
    );
    expect(await refusal(decide('entry', late, OK))).toBe('entry_corrects');
  });

  it('hold a refund once, also when its message comes while two people explain it', async () => {
    const g = await paid();
    await seen('po_1', -4_000, [
      { id: 'txn_1', kind: 'refund', pence: -4_000, feePence: 0, source: 'refund:re_1' },
    ]);
    const row = await propose(
      { kind: 'provider_item', itemId: 'txn_1', itemAccount: 'refunds' },
      { [at.a1.zakat]: 4_000 },
    );
    // The worker posts the refund in one step, and links the item of the deposit in a later one.
    await back(g, 4_000, 'refund:re_1');
    expect(await refusal(decide('entry', row))).toBe('entry_item');
    expect(await balance(at.a1.zakat, 'provider')).toBe(6_000);
  });

  it.each([
    ['is open and complete', { status: 'open', problem: null }, 'entry_item_waits'],
    ['is in the book', { status: 'posted', problem: null }, 'entry_item_waits'],
    ['never adds up', { status: 'open', problem: 'sum' }, 'allowed'],
  ] as const)(
    'that came back are explained by nobody while the first one %s',
    async (_what, first, answer) => {
      // Only how the first one stands matters here, and not how it came to that.
      const c = await t.admin.connect();
      try {
        await c.query('begin; set local session_replication_role = replica');
        await c.query(
          `insert into finance.deposit (id, org_id, mosque_id, pence, arrives_on, seen_at, status, problem)
           select 'po_0', org_id, id, 500, '2027-07-04', $2, $3, $4 from registry.mosque where id = $1`,
          [IDS.a1, now, first.status, first.problem],
        );
        await c.query('commit');
      } finally {
        c.release();
      }
      await seen('po_1', 500, [
        {
          id: 'txn_1',
          kind: 'payout_failure',
          pence: 500,
          feePence: 0,
          source: 'deposit_failed:po_0',
        },
      ]);
      const row = await propose(
        { kind: 'provider_item', itemId: 'txn_1', itemAccount: 'fees' },
        { [at.a1.zakat]: 500 },
      );
      expect(await refusal(decide('entry', row))).toBe(answer);
    },
  );

  it('that the bank sent back undo what they posted', async () => {
    const d = await bank([await paid()]);
    const undo = (status: 'failed' | 'posted', pence: number) =>
      refusal(
        money(async (tx) => {
          await tx.db.update(deposit).set({ status }).where(eq(deposit.id, d.id));
          await post(tx, { kind: 'deposit_failed', source: `deposit_failed:${d.id}` }, [
            { fundId: at.a1.zakat, account: 'bank', pence: -pence },
            { fundId: at.a1.zakat, account: 'provider', pence },
          ]);
        }),
      );
    expect(await undo('posted', 9_700)).toBe('journal_deposit');
    expect(await undo('failed', 9_699)).toBe('journal_deposit');
    expect(await undo('failed', 9_700)).toBe('allowed');
  });
});

describe('F06: bank statements', () => {
  type StatementRow = Partial<typeof statement.$inferInsert>;
  const enter = (row: StatementRow, rows: [on: string, pence: number][], who = 'tess') =>
    prepares(async (tx) => {
      const [made] = await tx.db
        .insert(statement)
        .values({
          ...mine(tx),
          fromOn: '2027-07-01',
          toOn: '2027-07-05',
          openingPence: 0,
          closingPence: rows.reduce((n, r) => n + r[1], 0),
          ...row,
        })
        .returning({ id: statement.id });
      const statementId = made?.id ?? '';
      const lineIds = [];
      for (const [onDay, pence] of rows) {
        const [l] = await tx.db
          .insert(statementLine)
          .values({ ...here(tx), statementId, onDay, text: 'EXAMPLE', pence })
          .returning({ id: statementLine.id });
        lineIds.push(l?.id ?? '');
      }
      return { id: statementId, lines: lineIds };
    }, who);
  const match = (lineId: string, set: Partial<typeof statementLine.$inferInsert>, who?: string) =>
    refusal(
      prepares(
        (tx) => tx.db.update(statementLine).set(set).where(eq(statementLine.id, lineId)),
        who,
      ),
    );
  const leave = (
    statementId: string,
    journalId: string,
    who?: string,
    explanation = 'Not at the bank yet',
  ) =>
    refusal(
      prepares(
        (tx) => tx.db.insert(openItem).values({ ...here(tx), statementId, journalId, explanation }),
        who,
      ),
    );
  const move = (statementId: string, set: StatementRow, as = prepares) =>
    as((tx) => tx.db.update(statement).set(set).where(eq(statement.id, statementId))).then(
      (r) => r.rowCount,
    );
  const ready = (statementId: string, who?: string) =>
    refusal(move(statementId, { readyAt: now }, (fn) => prepares(fn, who)));

  it('close when every line and every entry has its other half or a reason', async () => {
    const d = await bank([await paid()]);
    await decide('entry', await spend(1_000), OK);
    const out =
      (await t.admin.query<{ id: string }>(`select id from finance.journal where kind = 'entry'`))
        .rows[0]?.id ?? '';
    const s = await enter({}, [
      ['2027-07-05', d.pence],
      ['2027-07-04', 55],
    ]);
    const [banked = '', interest = ''] = s.lines;
    expect(await ready(s.id)).toBe('statement_lines_open');
    expect(await match(banked, { journalId: out })).toBe('match_amount');
    expect(await match(banked, { journalId: d.journal })).toBe('allowed');
    expect(await match(interest, { explanation: 'Interest, in the other books' })).toBe('allowed');
    expect(await ready(s.id)).toBe('statement_entries_open');
    expect(await leave(s.id, d.journal), 'it has its line').toBe('entry_not_open');
    expect(await leave(s.id, out)).toBe('allowed');
    expect(await refusal(decide('statement', s.id))).toBe('statement_not_ready');
    expect(await ready(s.id)).toBe('allowed');
    await decide('statement', s.id);
  });

  it('are not changed once they are ready, and go back only with a note', async () => {
    const d = await bank([await paid()]);
    const s = await enter({}, [['2027-07-05', d.pence]]);
    const [only = ''] = s.lines;
    await match(only, { journalId: d.journal });
    expect(await ready(s.id)).toBe('allowed');
    expect(await match(only, { journalId: null })).toBe('statement_locked');
    expect(await refusal(move(s.id, { readyAt: null }, reviews))).toBe('42501');
    for (const change of [{ note: 'All is well' }, { note: 'All is well', readyAt: null }])
      expect(await refusal(move(s.id, change)), 'in the reviewer’s place').toBe(
        'statement_not_ready',
      );
    expect(await move(s.id, { readyAt: null, note: 'Which gift is this?' }, reviews)).toBe(1);
    expect(await match(only, { journalId: null })).toBe('allowed');
    // Not ready, so there is nothing to send back, and the treasurer writes no note for the reviewer.
    expect(await refusal(move(s.id, { readyAt: null, note: 'Again' }, reviews))).toBe(
      'statement_not_ready',
    );
    expect(await refusal(move(s.id, { note: 'All is well' }))).toBe('statement_not_ready');
    expect(await refusal(move(s.id, { readyAt: new Date(0) }))).toBe('23001');
  });

  it('cannot be ready while the sum is wrong', async () => {
    const s = await enter({ closingPence: 11 }, [['2027-07-05', 10]]);
    await match(s.lines[0] ?? '', { explanation: 'Interest from the bank' });
    expect(await ready(s.id)).toBe('statement_sum');
  });

  it('follow each other without a gap', async () => {
    const first = await enter({}, [['2027-07-05', 10]]);
    await match(first.lines[0] ?? '', { explanation: 'Interest from the bank' });
    await ready(first.id);
    await decide('statement', first.id);
    await moveTo(new Date('2027-08-05T12:00:00Z'));
    const next = async (row: StatementRow) => {
      const s = await enter({ toOn: '2027-07-31', ...row }, []);
      const answer = await ready(s.id);
      await move(s.id, { droppedAt: now });
      return answer;
    };
    const good = { fromOn: '2027-07-06', openingPence: 10, closingPence: 10 };
    expect(await next({ ...good, fromOn: '2027-07-07' })).toBe('statement_not_next');
    expect(await next({ ...good, fromOn: '2027-07-05' })).toBe('statement_not_next');
    expect(await next({ ...good, openingPence: 11, closingPence: 11 })).toBe('statement_not_next');
    expect(await next(good)).toBe('allowed');
  });

  it('are checked again when they are approved, because the book goes on', async () => {
    const s = await enter({}, []);
    expect(await ready(s.id)).toBe('allowed');
    await bank([await paid()]);
    expect(await refusal(decide('statement', s.id))).toBe('statement_entries_open');
  });

  it('need two people, one at a time, and no day that lies ahead', async () => {
    const s = await enter({}, [], 'both');
    expect(await refusal(enter({}, []))).toBe('statement_open');
    await ready(s.id);
    expect(await refusal(decide('statement', s.id, { who: 'both' }))).toBe('statement_two_people');
    expect(await refusal(decide('statement', s.id, { no: 'Wrong' }))).toBe('statement_state');
    await move(s.id, { droppedAt: now });
    expect(await refusal(enter({ toOn: '2027-07-06' }, []))).toBe('statement_future');
    expect(await refusal(enter({ fromOn: '2027-07-06' }, []))).toMatch(/statement_/);
    expect(await refusal(enter({}, [['2027-07-06', 1]]))).toBe('line_day');
  });

  it('are never approved by somebody who worked on them, whoever typed them in', async () => {
    // "both" is treasurer and reviewer, as somebody at a small mosque may be. Rita reviews only.
    const d = await bank([await paid()]);
    const only: [string, number][] = [['2027-07-05', d.pence]];
    const steps = {
      'matched a line': async (who: string, s: { id: string; lines: string[] }) =>
        match(s.lines[0] ?? '', { journalId: d.journal }, who),
      'finished it': async (who: string, s: { id: string }) => ready(s.id, who),
    };
    for (const [what, step] of Object.entries(steps)) {
      const s = await enter({}, only);
      for (const each of Object.values(steps))
        expect(await each(each === step ? 'both' : 'tess', s)).toBe('allowed');
      expect(await refusal(decide('statement', s.id, { who: 'both' })), what).toBe(
        'statement_worked_on',
      );
      expect(await move(s.id, { droppedAt: now }), what).toBe(1);
    }
    // The bank has nothing yet, so the entry is explained, and somebody else words it again.
    const s = await enter({}, []);
    expect(await leave(s.id, d.journal, 'both')).toBe('allowed');
    const again = (explanation: string) =>
      prepares((tx) =>
        tx.db.update(openItem).set({ explanation }).where(eq(openItem.statementId, s.id)),
      );
    await again('Not at the bank yet');
    expect(await ready(s.id)).toBe('allowed');
    expect(await refusal(decide('statement', s.id, { who: 'both' })), 'the same words').toBe(
      'statement_worked_on',
    );
    await move(s.id, { readyAt: null });
    await again('It arrives next week');
    await ready(s.id);
    await decide('statement', s.id, { who: 'both' });
  });

  it('forget who answered a line when the answer is taken back', async () => {
    const d = await bank([await paid()]);
    const s = await enter({}, [['2027-07-05', d.pence]]);
    const [only = ''] = s.lines;
    const answered = async () =>
      (
        await t.admin.query<{ by: string | null }>(
          'select answered_by as by from finance.statement_line',
        )
      ).rows[0]?.by;
    expect(await match(only, { journalId: d.journal }, 'both')).toBe('allowed');
    expect(await answered()).toBe(id.both);
    expect(await match(only, { journalId: null }, 'both')).toBe('allowed');
    expect(await answered()).toBeNull();
    expect(await match(only, { answeredBy: id.tess }), 'said by the caller').toBe('42501');
    expect(await match(only, { journalId: d.journal })).toBe('allowed');
    expect(await ready(s.id)).toBe('allowed');
    await decide('statement', s.id, { who: 'both' });
  });

  it('take no name from the caller for who finished or answered them', async () => {
    expect(await refusal(enter({ readyBy: id.tess }, []))).toBe('23001');
    const { id: statementId } = await enter({}, []);
    await prepares((tx) =>
      tx.db.insert(statementLine).values({
        ...here(tx),
        statementId,
        onDay: '2027-07-05',
        text: 'EXAMPLE',
        pence: 1,
        answeredBy: id.rita,
      }),
    );
    const { rows } = await t.admin.query('select answered_by from finance.statement_line');
    expect(rows).toEqual([{ answered_by: null }]);
  });

  it('are not approved while nobody knows who worked on them', async () => {
    // As the first version of these rules left them: it wrote no names down.
    const d = await bank([await paid()]);
    const forget = async (text: string) => {
      const c = await t.admin.connect();
      try {
        await c.query(`begin; set local session_replication_role = replica; ${text}; commit`);
      } finally {
        c.release();
      }
    };
    for (const [what, text] of [
      ['who finished it', 'update finance.statement set ready_by = null'],
      ['who answered a line', 'update finance.statement_line set answered_by = null'],
      ['who explained an entry', 'update finance.open_item set explained_by = null'],
    ] as const) {
      const s = await enter({}, [['2027-07-05', 10]]);
      await match(s.lines[0] ?? '', { explanation: 'Interest from the bank' });
      expect(await leave(s.id, d.journal)).toBe('allowed');
      expect(await ready(s.id)).toBe('allowed');
      await forget(text);
      expect(await refusal(decide('statement', s.id)), what).toBe('statement_worked_on');
      // The way out: it goes back, and somebody answers again.
      await move(s.id, { readyAt: null, note: 'Look again' }, reviews);
      await match(s.lines[0] ?? '', { explanation: 'Interest for July' });
      await prepares((tx) =>
        tx.db
          .update(openItem)
          .set({ explanation: 'It arrives next week' })
          .where(eq(openItem.statementId, s.id)),
      );
      expect(await ready(s.id)).toBe('allowed');
      if (what === 'who explained an entry') await decide('statement', s.id);
      else await move(s.id, { droppedAt: now });
    }
  });

  it('keep a practised book from becoming a real one, until they are dropped', async () => {
    await stop();
    const s = await enter({}, []);
    const real = await charity({ providerAccount: 'acct_ExampleNew1', test: false });
    expect(await refusal(decide('recipient', real))).toBe('recipient_other_mode');
    await move(s.id, { droppedAt: now });
    await decide('recipient', real);
  });

  it('forget who finished them when they go back', async () => {
    const s = await enter({}, []);
    await ready(s.id);
    const finished = async () =>
      (await t.admin.query<{ by: string | null }>('select ready_by as by from finance.statement'))
        .rows[0]?.by;
    expect(await finished()).toBe(id.tess);
    await move(s.id, { readyAt: null, note: 'Look again' }, reviews);
    expect(await finished()).toBeNull();
  });

  it('keep who answered a line when the same answer is saved again', async () => {
    const d = await bank([await paid()]);
    const s = await enter({}, [['2027-07-05', d.pence]]);
    const [only = ''] = s.lines;
    expect(await match(only, { journalId: d.journal }, 'both')).toBe('allowed');
    expect(await match(only, { journalId: d.journal })).toBe('allowed');
    expect(await ready(s.id)).toBe('allowed');
    expect(await refusal(decide('statement', s.id, { who: 'both' }))).toBe('statement_worked_on');
  });

  it('count only the work on the statement that is approved', async () => {
    // "both" explains a line and an entry in July, then only reviews August.
    const d = await bank([await paid()]);
    const july = await enter({}, [['2027-07-05', 10]]);
    await match(july.lines[0] ?? '', { explanation: 'Interest from the bank' }, 'both');
    expect(await leave(july.id, d.journal, 'both')).toBe('allowed');
    expect(await ready(july.id)).toBe('allowed');
    await decide('statement', july.id);
    await moveTo(new Date('2027-08-05T12:00:00Z'));
    const august = await enter(
      { fromOn: '2027-07-06', toOn: '2027-07-31', openingPence: 10, closingPence: 10 },
      [],
    );
    expect(await leave(august.id, d.journal)).toBe('allowed');
    expect(await ready(august.id)).toBe('allowed');
    await decide('statement', august.id, { who: 'both' });
  });

  it('are not closed by explanations that say nothing', async () => {
    // The book says that £97.00 arrived. The bank shows £90.00.
    const d = await bank([await paid()]);
    const s = await enter({}, [['2027-07-05', 9_000]]);
    for (const nothing of ['...', 'Fine', '1 2 3', 'a b', '.. ..', '“” ‘’']) {
      expect(await match(s.lines[0] ?? '', { explanation: nothing }), nothing).toBe(
        'statement_line_says',
      );
      expect(await leave(s.id, d.journal, 'tess', nothing), nothing).toBe('open_item_says');
    }
    for (const words of ['بینک کا سود', 'ব্যাংকের সুদ', 'Bank interest'])
      expect(await match(s.lines[0] ?? '', { explanation: words }), words).toBe('allowed');
  });

  it('let go of their matches when they are dropped, and stay dropped', async () => {
    const d = await bank([await paid()]);
    const s = await enter({}, [['2027-07-05', d.pence]]);
    await match(s.lines[0] ?? '', { journalId: d.journal });
    expect(await move(s.id, { droppedAt: now })).toBe(1);
    expect(await move(s.id, { droppedAt: null })).toBe(0);
    expect(
      await refusal(move(s.id, { droppedAt: null, readyAt: null, note: 'Bring it back' }, reviews)),
    ).toBe('23001');
    expect(await refusal(decide('statement', s.id))).toBe('23001');
    expect(await match(s.lines[0] ?? '', { journalId: d.journal })).toBe('statement_locked');
    const again = await enter({}, [['2027-07-05', d.pence]]);
    expect(await match(again.lines[0] ?? '', { journalId: d.journal })).toBe('allowed');
  });

  it('never change what the bank said, or gain a line later', async () => {
    const s = await enter({}, [['2027-07-05', 10]]);
    expect(await match(s.lines[0] ?? '', { pence: 11 })).toBe('42501');
    expect(await refusal(t.admin.query('update finance.statement_line set pence = 11'))).toBe(
      '23001',
    );
    await later(1000);
    expect(
      await refusal(
        prepares((tx) =>
          tx.db.insert(statementLine).values({
            ...here(tx),
            statementId: s.id,
            onDay: '2027-07-05',
            text: 'EXTRA',
            pence: 1,
          }),
        ),
      ),
    ).toBe('42501');
  });
});

/** How many rows the worker's own role reaches, without the conditions that its program adds. */
async function asWorker(scope: string, statement: string): Promise<number | null> {
  const c = await t.admin.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('app.scope', $1, true)`, [scope]);
    await c.query('set local role mosque_worker');
    return (await c.query(statement)).rowCount;
  } finally {
    await c.query('rollback');
    c.release();
  }
}

describe('who sees money', () => {
  const TABLES = {
    recipient,
    fund,
    campaign,
    gift,
    declaration,
    event,
    journal,
    line,
    deposit,
    depositItem,
    claim,
    entry,
    statement,
    statementLine,
  };
  const look = async (tx: { db: SiteTx['db'] }) => {
    const seen: string[] = [];
    for (const [key, table] of Object.entries(TABLES))
      if ((await tx.db.select({ id: table.id }).from(table).limit(1)).length) seen.push(key);
    return seen;
  };
  beforeEach(async () => {
    await bank([await paid()]);
    await claimed();
  });

  it('is the treasurer and the reviewer, and nobody by another permission', async () => {
    const all = [
      'recipient',
      'fund',
      'campaign',
      'gift',
      'declaration',
      'journal',
      'line',
      'deposit',
      'depositItem',
      'claim',
    ];
    expect(await reads(look)).toEqual(all);
    expect(await reviews(look)).toEqual(all);
    for (const permission of ['site:grants', 'site:modules', 'reports:read'] as const)
      expect(await db.withSite(cred('admin'), IDS.a1, permission, look), permission).toEqual([]);
    expect(await refusal(reads(look, 'admin'))).toMatch(/forbidden/);
  });

  it('is nobody at another mosque, also of the same operator', async () => {
    for (const site of ['a2', 'b1'] as const) {
      expect(await reads(look, 'tess', site)).toEqual([]);
      expect(
        await refusal(db.withSite(cred(name('tess', site)), IDS.a1, 'finance:read', look)),
      ).toMatch(/forbidden/);
    }
    expect(
      await refusal(
        prepares(
          (tx) =>
            tx.db.insert(campaign).values({
              ...mine(tx),
              fundId: at.a1.zakat,
              title: 'Of another mosque',
              about: 'A fictional campaign',
              opensAt: tx.now,
              closesAt: new Date(tx.now.getTime() + DAY),
              leastPence: 100,
              mostPence: 200,
            }),
          'tess',
          'a2',
        ),
      ),
    ).toMatch(/campaign_fund/);
  });

  it('is not the worker’s round of messages, which sees only that something waits', async () => {
    const round = await worker.withRound(siteOf('a1'), async (tx) => {
      const seen: string[] = [];
      for (const [key, table] of Object.entries({ gift, journal, line, depositItem }))
        if ((await tx.db.select({ id: table.id }).from(table)).length) seen.push(key);
      return seen;
    });
    expect(round).toEqual([]);
    for (const column of [declaration.lastName, declaration.postcode, claimItem.pence])
      expect(await refusal(money((tx) => tx.db.select({ n: column }).from(column.table)))).toBe(
        '42501',
      );
    expect(await refusal(money((tx) => tx.db.select().from(statementLine)))).toBe('42501');
  });

  it('is only so much for the worker, whatever it asks', async () => {
    await charity({ providerAccount: 'acct_ExampleWait' }, 'a2');
    expect(await asWorker('relay', 'select provider_account from finance.recipient')).toBe(1);
    for (const scope of ['job', 'round', 'cleanup', ''])
      expect(await asWorker(scope, 'select provider_account from finance.recipient'), scope).toBe(
        0,
      );
  });

  it('is the public only for what may be given to now', async () => {
    const shown = () =>
      db.publicRead(async (tx) => [
        (await tx.select({ id: campaign.id }).from(campaign)).length,
        (await tx.select({ id: fund.id }).from(fund)).length,
        (await tx.select({ name: recipient.legalName }).from(recipient)).length,
      ]);
    await newCampaign({ title: 'Waiting' });
    await t.admin.query(`update pub.site set services = '{finance}' where mosque_id = $1`, [
      IDS.a1,
    ]);
    expect(await shown()).toEqual([1, 2, 1]);
    // A page says when the account is only a rehearsal.
    expect(
      await db.publicRead((tx) => tx.select({ test: recipient.test }).from(recipient)),
    ).toEqual([{ test: true }]);
    await stop();
    await close(at.a1.zakat);
    expect(await shown()).toEqual([0, 1, 1]);
    await t.admin.query(`update pub.site set services = '{}' where mosque_id = $1`, [IDS.a1]);
    expect(await shown()).toEqual([0, 0, 0]);
    for (const column of [
      recipient.bankEnding,
      recipient.authority,
      recipient.hmrcRef,
      recipient.preparedBy,
    ])
      expect(await refusal(db.publicRead((tx) => tx.select({ x: column }).from(recipient)))).toBe(
        '42501',
      );
    for (const table of [gift, declaration, journal, claim, entry])
      expect(await refusal(db.publicRead((tx) => tx.select({ x: table.id }).from(table)))).toBe(
        '42501',
      );
  });

  it('lets the worker see an operator only to find the mosques that are open', async () => {
    const open = async () => (await worker.sites('finance')).map((s) => s.mosqueId);
    expect(await open()).toContain(IDS.a1);
    for (const scope of ['job', 'round', 'money', 'cleanup', ''])
      expect(await asWorker(scope, 'select id from registry.organisation'), scope).toBe(0);
    await t.admin.query(`update registry.organisation set status = 'suspended' where id = $1`, [
      siteOf('a1').orgId,
    ]);
    expect(await open()).not.toContain(IDS.a1);
  });

  it('is the worker for the accounts of every mosque, open or not', async () => {
    await open('b1');
    await charity({ providerAccount: 'acct_ExampleWait' }, 'a2');
    await t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [IDS.a1]);
    expect(await worker.moneySites(true)).toEqual([
      { ...siteOf('a1'), account: 'acct_Examplea1' },
      { ...siteOf('b1'), account: 'acct_Exampleb1' },
    ]);
    expect(await money((tx) => tx.db.select({ id: gift.id }).from(gift))).toHaveLength(1);
    expect(await money((tx) => tx.db.select({ id: gift.id }).from(gift), 'b1')).toEqual([]);
  });
});

describe('how long it is kept', () => {
  const years = (n: number) => new Date(NOW.getTime() + n * 366 * DAY);
  /** The clean-up asks the clock of the database, so the records are made older instead. */
  async function age(table: string, column: string, interval: string) {
    await t.admin.query(`alter table finance.${table} disable trigger user`);
    await t.admin.query(`update finance.${table} set ${column} = now() - interval '${interval}'`);
    await t.admin.query(`alter table finance.${table} enable trigger user`);
  }
  const clean = async () => {
    now = new Date();
    return worker.cleanUp();
  };

  it('is thirty days for a gift that was never paid, with its declaration', async () => {
    await start();
    const g = await paid();
    await age('gift', 'created_at', '29 days');
    expect(await clean()).toMatchObject({ gifts: 0 });
    expect(await asWorker('cleanup', 'delete from finance.gift')).toBe(0);
    await age('gift', 'created_at', '31 days');
    expect(await asWorker('job', 'delete from finance.gift')).toBe(0);
    expect(await clean()).toMatchObject({ gifts: 1, declarations: 0 });
    expect(await asWorker('cleanup', 'delete from finance.gift')).toBe(0);
    const { rows } = await t.admin.query(
      'select g.id from finance.gift g join finance.declaration using (id)',
    );
    expect(rows).toEqual([{ id: g.id }]);
  });

  it('is five years for a declaration that was never claimed', async () => {
    await paid();
    await age('declaration', 'given_at', '1820 days');
    expect(await clean()).toMatchObject({ declarations: 0 });
    expect(await asWorker('cleanup', 'delete from finance.declaration')).toBe(0);
    await age('declaration', 'given_at', '1831 days');
    expect(await clean()).toMatchObject({ declarations: 1 });
    // The book stays, and names nobody.
    expect(await count('gift')).toBe(1);
  });

  it('is kept for as long as a claim with it waits for its approval', async () => {
    await paid();
    await newClaim();
    await age('declaration', 'given_at', '9 years');
    expect(await clean()).toMatchObject({ declarations: 0 });
  });

  it('is seven years after the claim, and longer while HMRC asks', async () => {
    await paid();
    const row = await claimed();
    await age('declaration', 'given_at', '9 years');
    await age('claim', 'reviewed_at', '6 years 364 days');
    expect(await clean()).toMatchObject({ declarations: 0 });
    await age('claim', 'reviewed_at', '7 years 1 day');
    await moveTo(years(0));
    await mark(row, { held: true });
    expect(await clean()).toMatchObject({ declarations: 0 });
    await moveTo(years(0));
    await mark(row, { held: false });
    expect(await clean()).toMatchObject({ declarations: 1 });
  });

  it('is four hundred days for an event that was dealt with, and no end for one that waits', async () => {
    for (const [evt, state] of [
      ['evt_done', 'done'],
      ['evt_aside', 'set_aside'],
      ['evt_waiting', 'waiting'],
    ] as const) {
      await db.withProvider('acct_Examplea1', true, (tx) =>
        tx.db.insert(event).values({
          ...here(tx),
          id: evt,
          account: 'acct_Examplea1',
          type: 'x',
          facts: {},
          happenedAt: tx.now,
          receivedAt: tx.now,
        }),
      );
      if (state !== 'waiting')
        await money((tx) => tx.db.update(event).set({ state }).where(eq(event.id, evt)));
    }
    await age('event', 'received_at', '399 days');
    expect(await clean()).toMatchObject({ moneyEvents: 0 });
    await age('event', 'received_at', '401 days');
    expect(await clean()).toMatchObject({ moneyEvents: 1 });
    expect(await asWorker('cleanup', 'delete from finance.event')).toBe(0);
    expect(await count('event', `state <> 'done'`)).toBe(2);
  });
});
