import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { alias, type PgTable } from 'drizzle-orm/pg-core';
import type { routes } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import {
  campaign,
  claim,
  deposit,
  entry,
  event as signed,
  fund,
  line,
  recipient,
  statement,
} from '@mosque/db/schema/finance';
import { campaignState } from '@mosque/domain';
import { Payments } from '@mosque/payments';
import type { InputOf } from '../http/endpoint.js';
import { ApiProblem, notFound } from '../http/problem.js';
import {
  chosenTime,
  decodeCursor,
  namesOf,
  pageOf,
  UUID,
  type Paging,
} from '../registry/shared.js';
import {
  checked,
  DONE,
  eitherOfThem,
  explain,
  modeOfBook,
  MONEY_CHANGED,
  newId,
  peopleOf,
  preparedNow,
  sameMode,
} from './shared.js';

type CharityInput = InputOf<typeof routes.prepareCharity>['body'];
type FundInput = InputOf<typeof routes.prepareFund>['body'];
type CampaignInput = InputOf<typeof routes.prepareCampaign>['body'];
type Decision = InputOf<typeof routes.decideMoney>['body'];

const TABLES = { charity: recipient, fund, campaign, entry, claim, statement } as const;

/** The charity, its funds and campaigns, and every answer that the reviewer gives. */
@Injectable()
export class SetupService {
  constructor(
    private readonly database: Database,
    private readonly payments: Payments,
  ) {}

  overview(credential: Credential, mosqueId: string) {
    return this.read(credential, mosqueId, async (tx) => {
      const current = await tx.db
        .select()
        .from(recipient)
        .where(and(eq(recipient.result, 'approved'), isNull(recipient.endedAt)));
      const [charity = null] = await this.charityViews(tx, current);
      const waiting = async (table: PgTable, where = sql`result is null`) => {
        const { rows } = await tx.db.execute<{ n: number }>(
          sql`select count(*)::int as n from ${table} where ${where}`,
        );
        return rows[0]?.n ?? 0;
      };
      const funds = await tx.db
        .select({ id: fund.id, name: fund.name, ...held })
        .from(fund)
        .leftJoin(line, eq(line.fundId, fund.id))
        .where(eq(fund.result, 'approved'))
        .groupBy(fund.id)
        .orderBy(asc(fund.name), asc(fund.id));
      return {
        test: this.payments.test,
        bookTest: (await modeOfBook(tx)) ?? null,
        charity,
        funds,
        toCheck: {
          charity: await waiting(recipient),
          fund: await waiting(fund),
          campaign: await waiting(campaign),
          entry: await waiting(entry),
          claim: await waiting(claim),
          statement: await waiting(
            statement,
            sql`result is null and ready_at is not null and dropped_at is null`,
          ),
        },
        problems: await waiting(signed, sql`state = 'set_aside'`),
        openDeposits: await waiting(deposit, sql`status = 'open'`),
      };
    });
  }

  /** The reviewer's answer. The database compares the two people and checks what is approved. */
  decide(credential: Credential, mosqueId: string, input: Decision) {
    return this.database
      .withSite(credential, mosqueId, 'finance:review', async (tx) => {
        const table = TABLES[input.what];
        const approved = input.result === 'approved';
        if (approved && (input.what === 'entry' || input.what === 'claim'))
          await sameMode(tx, this.payments);
        const answer = {
          reviewedBy: tx.actor.personId,
          reviewedAt: tx.now,
          result: input.result,
          reason: approved ? null : input.reason,
        };
        if (input.what === 'entry' && approved) await this.approveEntry(tx, input, answer);
        else {
          const { rowCount } = await tx.db
            .update(table)
            .set(answer)
            .where(and(eq(table.id, input.id), isNull(table.result)));
          if (!rowCount) await refuseMissing(tx, input);
        }
        await tx.audit(`${input.what}.decided`, input.id, { result: input.result });
        // Another account ends the one before it, and its open pages with it.
        if (input.what === 'charity' && approved)
          await tx.emit({ topic: MONEY_CHANGED, payload: {} });
        return DONE;
      })
      .catch(explain);
  }

  /** A payment out, and the entry that takes one back, need the word of somebody who gains nothing. */
  private async approveEntry(
    tx: SiteTx,
    input: Extract<Decision, { result: 'approved' }>,
    answer: Pick<typeof entry.$inferInsert, 'reviewedBy' | 'reviewedAt' | 'result' | 'reason'>,
  ) {
    const [row] = await tx.db
      .select({ kind: entry.kind })
      .from(entry)
      .where(and(eq(entry.id, input.id), isNull(entry.result)));
    if (!row) return refuseMissing(tx, input);
    const asked = row.kind === 'payment_out' || row.kind === 'correction';
    const independent = asked ? input.independent : null;
    const { rowCount } = await tx.db
      .update(entry)
      .set({ ...answer, independent })
      .where(and(eq(entry.id, input.id), isNull(entry.result)));
    if (!rowCount) await refuseMissing(tx, input);
  }

  // The charity

  charities(credential: Credential, mosqueId: string, paging: Paging) {
    return this.read(credential, mosqueId, async (tx) => {
      const { rows, nextCursor } = await newest(tx, recipient, paging);
      return { items: await this.charityViews(tx, rows), nextCursor };
    });
  }

  prepareCharity(credential: Credential, mosqueId: string, key: string, input: CharityInput) {
    return this.prepare(credential, mosqueId, async (tx) => {
      const { body } = await once(tx, { key, route: 'prepareCharity', body: input }, async () => {
        const [made] = await tx.db
          .insert(recipient)
          .values({ ...input, test: this.payments.test, ...preparedNow(tx) })
          .returning({ id: recipient.id });
        if (!made) throw new Error('The charity was not stored');
        await tx.audit('charity.prepared', made.id);
        return { status: 201, body: made };
      });
      const rows = await tx.db.select().from(recipient).where(eq(recipient.id, body.id));
      const [view] = await this.charityViews(tx, rows);
      if (!view) throw notFound('This charity');
      return view;
    });
  }

  private async charityViews(tx: SiteTx, rows: (typeof recipient.$inferSelect)[]) {
    const name = await namesOf(tx, rows.flatMap(peopleOf));
    return rows.map((r) => ({
      id: r.id,
      legalName: r.legalName,
      register: r.register,
      registerNumber: r.registerNumber,
      hmrcRef: r.hmrcRef,
      providerAccount: r.providerAccount,
      bankEnding: r.bankEnding,
      authority: r.authority,
      test: r.test,
      connected:
        r.test === this.payments.test && this.payments.for(r.providerAccount) !== undefined,
      endedAt: r.endedAt?.toISOString() ?? null,
      ...checked(tx, r, name),
    }));
  }

  // Funds

  funds(credential: Credential, mosqueId: string, paging: Paging) {
    return this.read(credential, mosqueId, (tx) => fundsPage(tx, paging));
  }

  prepareFund(credential: Credential, mosqueId: string, key: string, input: FundInput) {
    if (input.kind !== 'general' && !(input.decidedBy && input.decision))
      throw new ApiProblem(
        422,
        'decision_needed',
        'A zakat or restricted fund needs the person who decided its rules.',
        [
          {
            path: input.decidedBy ? 'decision' : 'decidedBy',
            message: 'Say who decided the rules, and where that is written.',
          },
        ],
      );
    return this.prepare(credential, mosqueId, async (tx) => {
      const { body } = await once(tx, { key, route: 'prepareFund', body: input }, async () => {
        const id = await newId(tx);
        const one = (choice: string) => (choice === 'itself' ? id : choice);
        await tx.db.insert(fund).values({
          ...input,
          id,
          feesFrom: one(input.feesFrom),
          giftAidTo: input.giftAidTo && one(input.giftAidTo),
          ...preparedNow(tx),
        });
        await tx.audit('fund.prepared', id);
        return { status: 201, body: { id } };
      });
      return oneFund(tx, body.id);
    });
  }

  closeFund(credential: Credential, mosqueId: string, fundId: string) {
    return this.either(credential, mosqueId, async (tx) => {
      const { rowCount } = await tx.db
        .update(fund)
        .set({ closedAt: tx.now })
        .where(and(eq(fund.id, fundId), eq(fund.result, 'approved'), isNull(fund.closedAt)));
      const row = await oneFund(tx, fundId);
      if (!rowCount) {
        if (row.closedAt) return row;
        throw new ApiProblem(409, 'not_approved', 'Only an approved fund can be closed.');
      }
      await tx.audit('fund.closed', fundId);
      await tx.emit({ topic: MONEY_CHANGED, payload: {} });
      return row;
    });
  }

  // Campaigns

  campaigns(credential: Credential, mosqueId: string, paging: Paging) {
    return this.read(credential, mosqueId, (tx) => campaignsPage(tx, paging));
  }

  prepareCampaign(credential: Credential, mosqueId: string, key: string, input: CampaignInput) {
    if (input.mostPence < input.leastPence)
      throw new ApiProblem(422, 'invalid_limits', 'Check the amounts.', [
        { path: 'mostPence', message: 'The most is less than the least.' },
      ]);
    return this.prepare(credential, mosqueId, async (tx) => {
      const { body } = await once(tx, { key, route: 'prepareCampaign', body: input }, async () => {
        const { opens, closes, ...facts } = input;
        const opensAt = chosenTime(tx, opens.date, opens.time, { orNow: true, at: 'opens.' });
        const closesAt = chosenTime(tx, closes.date, closes.time, { at: 'closes.' });
        if (closesAt <= opensAt || closesAt.getTime() - opensAt.getTime() > YEAR_MS)
          throw new ApiProblem(422, 'invalid_time', 'Check the end of the campaign.', [
            { path: 'closes.date', message: 'It ends after it starts, and within one year.' },
          ]);
        const [made] = await tx.db
          .insert(campaign)
          .values({ ...facts, opensAt, closesAt, ...preparedNow(tx) })
          .returning({ id: campaign.id });
        if (!made) throw new Error('The campaign was not stored');
        await tx.audit('campaign.prepared', made.id);
        return { status: 201, body: made };
      });
      return oneCampaign(tx, body.id);
    });
  }

  stopCampaign(credential: Credential, mosqueId: string, campaignId: string) {
    return this.either(credential, mosqueId, async (tx) => {
      const { rowCount } = await tx.db
        .update(campaign)
        .set({ stoppedAt: tx.now, stoppedBy: tx.actor.personId })
        .where(
          and(
            eq(campaign.id, campaignId),
            eq(campaign.result, 'approved'),
            isNull(campaign.stoppedAt),
          ),
        );
      const row = await oneCampaign(tx, campaignId);
      if (!rowCount) {
        if (row.stoppedAt) return row;
        throw new ApiProblem(409, 'not_approved', 'Only an approved campaign can be stopped.');
      }
      await tx.audit('campaign.stopped', campaignId);
      await tx.emit({ topic: MONEY_CHANGED, payload: {} });
      return row;
    });
  }

  private read<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'finance:read', fn);
  }
  private prepare<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'finance:prepare', fn).catch(explain);
  }
  private either<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return eitherOfThem(this.database, credential, mosqueId, fn).catch(explain);
  }
}

/** The database allows 367 days, so that a leap year and a change of the clocks fit. */
const YEAR_MS = 366 * 86_400_000;

const sum = (account: 'bank' | 'provider') =>
  sql<number>`coalesce(sum(${line.pence}) filter (where ${line.account} = ${account}), 0)::bigint`.mapWith(
    Number,
  );
const held = { bankPence: sum('bank'), providerPence: sum('provider') };

/** It is not there, or somebody was faster. */
async function refuseMissing(tx: SiteTx, { what, id }: Pick<Decision, 'what' | 'id'>) {
  const table = TABLES[what];
  const [row] = await tx.db.select({ id: table.id }).from(table).where(eq(table.id, id));
  if (!row) throw notFound('This record');
  throw new ApiProblem(
    409,
    'already_decided',
    'Somebody has decided this already. Load the page again.',
  );
}

async function newest(tx: SiteTx, table: typeof recipient, paging: Paging) {
  const after = decodeCursor(paging.cursor, UUID);
  const rows = await tx.db
    .select()
    .from(table)
    .where(after ? lt(table.id, after) : undefined)
    .orderBy(desc(table.id))
    .limit(paging.limit + 1);
  return pageOf(rows, paging.limit);
}

async function readFunds(tx: SiteTx, where: ReturnType<typeof eq> | undefined, limit: number) {
  const fees = alias(fund, 'fees');
  const aided = alias(fund, 'aided');
  const rows = await tx.db
    .select({ row: fund, fees: fees.name, aided: aided.name })
    .from(fund)
    .innerJoin(fees, eq(fees.id, fund.feesFrom))
    .leftJoin(aided, eq(aided.id, fund.giftAidTo))
    .where(where)
    .orderBy(desc(fund.id))
    .limit(limit);
  const balances = await tx.db
    .select({ id: line.fundId, ...held })
    .from(line)
    .groupBy(line.fundId);
  const name = await namesOf(
    tx,
    rows.flatMap(({ row }) => peopleOf(row)),
  );
  return rows.map(({ row, ...names }) => {
    const balance = balances.find((b) => b.id === row.id);
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      rules: row.rules,
      decidedBy: row.decidedBy,
      decision: row.decision,
      feesFrom: { id: row.feesFrom, name: names.fees },
      giftAidTo: row.giftAidTo && names.aided ? { id: row.giftAidTo, name: names.aided } : null,
      bankPence: balance?.bankPence ?? 0,
      providerPence: balance?.providerPence ?? 0,
      closedAt: row.closedAt?.toISOString() ?? null,
      ...checked(tx, row, name),
    };
  });
}
async function fundsPage(tx: SiteTx, paging: Paging) {
  const after = decodeCursor(paging.cursor, UUID);
  const rows = await readFunds(tx, after ? lt(fund.id, after) : undefined, paging.limit + 1);
  const page = pageOf(rows, paging.limit);
  return { items: page.rows, nextCursor: page.nextCursor };
}
async function oneFund(tx: SiteTx, fundId: string) {
  const [row] = await readFunds(tx, eq(fund.id, fundId), 1);
  if (!row) throw notFound('This fund');
  return row;
}

async function readCampaigns(tx: SiteTx, where: ReturnType<typeof eq> | undefined, limit: number) {
  const rows = await tx.db
    .select({ row: campaign, fund: { id: fund.id, name: fund.name } })
    .from(campaign)
    .innerJoin(fund, eq(fund.id, campaign.fundId))
    .where(where)
    .orderBy(desc(campaign.id))
    .limit(limit);
  const name = await namesOf(
    tx,
    rows.flatMap(({ row }) => [...peopleOf(row), row.stoppedBy]),
  );
  return rows.map(({ row, fund }) => ({
    id: row.id,
    fund,
    title: row.title,
    about: row.about,
    leastPence: row.leastPence,
    mostPence: row.mostPence,
    opensAt: row.opensAt.toISOString(),
    closesAt: row.closesAt.toISOString(),
    state: campaignState(
      {
        result: row.result,
        opensAt: row.opensAt.getTime(),
        closesAt: row.closesAt.getTime(),
        stoppedAt: row.stoppedAt?.getTime() ?? null,
      },
      tx.now.getTime(),
    ),
    stoppedAt: row.stoppedAt?.toISOString() ?? null,
    stoppedBy: row.stoppedBy && name(row.stoppedBy),
    ...checked(tx, row, name),
  }));
}
async function campaignsPage(tx: SiteTx, paging: Paging) {
  const after = decodeCursor(paging.cursor, UUID);
  const rows = await readCampaigns(
    tx,
    after ? lt(campaign.id, after) : undefined,
    paging.limit + 1,
  );
  const page = pageOf(rows, paging.limit);
  return { items: page.rows, nextCursor: page.nextCursor };
}
async function oneCampaign(tx: SiteTx, campaignId: string) {
  const [row] = await readCampaigns(tx, eq(campaign.id, campaignId), 1);
  if (!row) throw notFound('This campaign');
  return row;
}
