import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, isNull, lte } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { routes } from '@mosque/contracts';
import { AccessError, Database, sha256, type GiftTx } from '@mosque/db';
import {
  campaign,
  declaration,
  event as signed,
  fund,
  gift,
  recipient,
} from '@mosque/db/schema/finance';
import { CHECKOUT_MINUTES, declarationText, TRY_AGAIN_MINUTES } from '@mosque/domain';
import { NotSigned, Payments, PaymentsUnavailable, type Provider } from '@mosque/payments';
import { CONFIG, type Config } from '../config.js';
import type { InputOf } from '../http/endpoint.js';
import { ApiProblem, notFound } from '../http/problem.js';
import { plainReference, referenceFor, ruleOf, siteBySlug } from '../registry/shared.js';
import { DONE, explain, MONEY_ARRIVED } from './shared.js';

type GiftInput = InputOf<typeof routes.startGift>['body'];
const MINUTE = 60_000;

const CLOSED = new ApiProblem(
  409,
  'giving_closed',
  'This mosque cannot take gifts at the moment. Nothing was paid.',
);
const STOPPED = new ApiProblem(
  409,
  'campaign_closed',
  'This campaign does not take gifts at the moment. Nothing was paid.',
);
const TOO_LATE = new ApiProblem(
  409,
  'page_over',
  'This payment page has closed. Nothing was paid on it. Start again.',
);
/** Each of these says that nothing was paid. On a page that was open before, that needs a look. */
const OVER = [CLOSED, STOPPED, TOO_LATE];
const FINISHED = new ApiProblem(
  409,
  'gift_finished',
  'This gift is finished already. Look it up with its reference.',
);
const NO_PAGE = new ApiProblem(
  503,
  'payments_unavailable',
  'The payment page cannot be opened at the moment. Nothing was paid. Try again in a few minutes.',
);
const MAYBE_PAID = new ApiProblem(
  409,
  'maybe_paid',
  'We do not know yet whether this gift was paid. Look it up with its reference before you give again.',
);

/** For people who give, and for the payment company. Nobody here is signed in. */
@Injectable()
export class GivingService {
  constructor(
    private readonly database: Database,
    private readonly payments: Payments,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  giving(slug: string) {
    return this.database.publicRead(async (db) => {
      const { mosqueId, services } = await siteBySlug(db, slug);
      if (!services.includes('finance')) throw notFound('Giving at this mosque');
      const { test } = this.payments;
      const [who] = await db
        .select({
          test: recipient.test,
          account: recipient.providerAccount,
          giftAid: recipient.giftAid,
          name: recipient.legalName,
          register: recipient.register,
          registerNumber: recipient.registerNumber,
        })
        .from(recipient)
        .where(eq(recipient.mosqueId, mosqueId));
      if (who?.test !== test || !this.payments.for(who.account))
        return { test, charity: null, campaigns: [] };
      const fees = alias(fund, 'fees');
      const aided = alias(fund, 'aided');
      const now = this.database.now();
      const rows = await db
        .select({
          id: campaign.id,
          title: campaign.title,
          about: campaign.about,
          closesAt: campaign.closesAt,
          leastPence: campaign.leastPence,
          mostPence: campaign.mostPence,
          fund: { name: fund.name, kind: fund.kind, rules: fund.rules, decidedBy: fund.decidedBy },
          fundId: fund.id,
          feesFrom: { id: fees.id, name: fees.name },
          giftAidTo: aided.name,
        })
        .from(campaign)
        .innerJoin(fund, eq(fund.id, campaign.fundId))
        .innerJoin(fees, eq(fees.id, fund.feesFrom))
        .leftJoin(aided, eq(aided.id, fund.giftAidTo))
        .where(
          and(
            eq(campaign.mosqueId, mosqueId),
            lte(campaign.opensAt, now),
            gt(campaign.closesAt, now),
          ),
        )
        .orderBy(asc(campaign.closesAt), asc(campaign.id))
        .limit(50);
      const { name, register, registerNumber } = who;
      return {
        test,
        charity: { name, register, registerNumber },
        campaigns: rows.map(({ fundId, feesFrom, giftAidTo, closesAt, ...row }) => ({
          ...row,
          closesAt: closesAt.toISOString(),
          feesFrom: feesFrom.id === fundId ? null : feesFrom.name,
          giftAidTo: who.giftAid ? giftAidTo : null,
        })),
      };
    });
  }

  /**
   * Write the gift down, ask for its payment page, then ask the book again before anybody is sent
   * there. A campaign that is stopped in between gets no payment page from us.
   */
  async start(slug: string, key: string, input: GiftInput) {
    const site = await this.database.publicRead((db) => siteBySlug(db, slug));
    const reference = referenceFor('gift', key, input);
    const hash = sha256(plainReference(reference));
    try {
      return { reference, url: await this.open(slug, site, hash, input) };
    } catch (error) {
      const over = error instanceof AccessError || OVER.some((p) => p === error);
      if ((over || error === NO_PAGE) && (await this.maybePaid(site.mosqueId, hash, over)))
        throw MAYBE_PAID;
      throw error;
    }
  }

  /**
   * This form was sent before, and its page was open. Our book does not know yet what became of it.
   * When it is `over`, close the page: nobody paid on one that could be closed, or that had ended.
   */
  private async maybePaid(mosqueId: string, hash: string, over: boolean): Promise<boolean> {
    const [before] = await this.database.withGift(
      mosqueId,
      hash,
      (tx) =>
        tx.db
          .select({
            status: gift.status,
            page: gift.sessionRef,
            account: recipient.providerAccount,
          })
          .from(gift)
          .innerJoin(recipient, eq(recipient.id, gift.recipientId)),
      { reading: true },
    );
    if (before?.status !== 'started' || !before.page) return false;
    if (!over) return true;
    const became = await this.payments
      .for(before.account)
      ?.closePage(before.page)
      .catch(() => undefined);
    return became !== 'closed' && became !== 'expired';
  }

  private async open(
    slug: string,
    site: { mosqueId: string; name: string },
    hash: string,
    input: GiftInput,
  ): Promise<string> {
    const write = () =>
      this.database.withGift(site.mosqueId, hash, (tx) => this.write(tx, hash, input));
    const mine = await write()
      // The same form arrived twice at once. The other one is stored now.
      .catch((error: unknown) => {
        if (ruleOf(error) === 'gift_reference') return write();
        throw error;
      })
      .catch(explain);
    const { provider } = mine;
    const page = await provider
      .openPage({
        gift: mine.id,
        pence: input.pence,
        purpose: `${mine.title} (${mine.fund})`,
        charity: `${mine.charity}, ${site.name}`,
        language: input.language,
        closesAt: mine.pageCloses,
        successUrl: `${this.config.PUBLIC_ORIGIN}/m/${slug}/give/thanks`,
        cancelUrl: `${this.config.PUBLIC_ORIGIN}/m/${slug}/give`,
      })
      .catch((error: unknown) => {
        if (error instanceof PaymentsUnavailable) throw NO_PAGE;
        throw error;
      });
    try {
      await this.database.withGift(site.mosqueId, hash, async (tx) => {
        if (mine.sessionRef) await stillOpen(tx, mine.campaignId);
        else await tx.db.update(gift).set({ sessionRef: page.ref }).where(isNull(gift.sessionRef));
      });
    } catch (error) {
      // Refused, so nobody is sent there. If closing fails as well, the page ends by itself.
      // A page from before is closed by `maybePaid`, which needs to know what it was.
      if (!mine.sessionRef) await provider.closePage(page.ref).catch(() => undefined);
      if (error instanceof AccessError) throw CLOSED;
      return explain(error);
    }
    return page.url;
  }

  private async write(tx: GiftTx, hash: string, input: GiftInput) {
    let [found] = await tx.db.select().from(gift);
    // First of all, because every other answer can say that nothing was paid.
    if (found && found.status !== 'started') throw FINISHED;
    const [who] = await tx.db
      .select()
      .from(recipient)
      .where(found ? eq(recipient.id, found.recipientId) : isNull(recipient.endedAt));
    const provider =
      who && !who.endedAt && who.test === this.payments.test
        ? this.payments.for(who.providerAccount)
        : undefined;
    if (!who || !provider) throw CLOSED;
    const agreed = input.giftAid;
    if (!found) {
      if (agreed && agreed.wording !== declarationText(input.pence, who.legalName))
        throw new ApiProblem(
          409,
          'wording_changed',
          'The declaration has changed. Read it again before you agree.',
        );
      [found] = await tx.db
        .insert(gift)
        .values({
          orgId: tx.orgId,
          mosqueId: tx.mosqueId,
          campaignId: input.campaignId,
          // The database copies both from the campaign and the charity, and trusts neither from here.
          fundId: input.campaignId,
          recipientId: who.id,
          referenceHash: hash,
          pence: input.pence,
          createdAt: tx.now,
        })
        .returning();
      if (!found) throw new Error('The gift was not stored');
      if (agreed)
        await tx.db.insert(declaration).values({
          ...agreed,
          id: found.id,
          orgId: tx.orgId,
          mosqueId: tx.mosqueId,
          givenAt: tx.now,
        });
    } else await stillOpen(tx, found.campaignId);
    const [about] = await tx.db
      .select({ title: campaign.title, fund: fund.name })
      .from(campaign)
      .innerJoin(fund, eq(fund.id, campaign.fundId))
      .where(eq(campaign.id, found.campaignId));
    if (!about) throw STOPPED;
    const pageCloses = pageEnd(found.createdAt);
    const lastTry = found.sessionRef
      ? pageCloses
      : new Date(pageCloses.getTime() - CHECKOUT_MINUTES * MINUTE);
    if (tx.now >= lastTry) throw TOO_LATE;
    return {
      id: found.id,
      campaignId: found.campaignId,
      sessionRef: found.sessionRef,
      pageCloses,
      ...about,
      charity: who.legalName,
      provider,
    };
  }

  async find(slug: string, written: string) {
    const { mosqueId } = await this.database.publicRead((db) => siteBySlug(db, slug));
    const hash = sha256(plainReference(written));
    return this.database.withGift(
      mosqueId,
      hash,
      async (tx) => {
        const [row] = await tx.db
          .select({
            gift,
            campaign: campaign.title,
            fund: fund.name,
            test: recipient.test,
            charity: {
              name: recipient.legalName,
              register: recipient.register,
              registerNumber: recipient.registerNumber,
            },
            wording: declaration.wording,
            givenAt: declaration.givenAt,
            withdrawnAt: declaration.cancelledAt,
          })
          .from(gift)
          .innerJoin(campaign, eq(campaign.id, gift.campaignId))
          .innerJoin(fund, eq(fund.id, gift.fundId))
          .innerJoin(recipient, eq(recipient.id, gift.recipientId))
          .leftJoin(declaration, eq(declaration.id, gift.id));
        if (!row) throw notFound('A gift with this reference');
        return {
          state: row.gift.status,
          test: row.test,
          pence: row.gift.pence,
          returnedPence: row.gift.returnedPence,
          campaign: row.campaign,
          fund: row.fund,
          charity: row.charity,
          startedAt: row.gift.createdAt.toISOString(),
          paidAt: row.gift.paidAt?.toISOString() ?? null,
          receiptNo: row.gift.receiptNo,
          giftAid:
            row.wording !== null && row.givenAt
              ? {
                  wording: row.wording,
                  givenAt: row.givenAt.toISOString(),
                  withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
                }
              : null,
        };
      },
      { reading: true },
    );
  }

  /** Keep what the payment company signed. The worker writes the book from it. */
  async receive(account: string, body: Buffer, signature: string) {
    const provider = this.payments.for(account);
    // They try again for three days, so a key that was entered late loses nothing.
    if (!provider) throw notFound('This account');
    const event = read(provider, body, signature);
    if (!event) return DONE;
    const stored = await this.database.withProvider(account, this.payments.test, async (tx) => {
      const { orgId, mosqueId, now } = tx;
      const { id, type, happenedAt, facts } = event;
      const [added] = await tx.db
        .insert(signed)
        .values({ id, orgId, mosqueId, account, type, facts, happenedAt, receivedAt: now })
        .onConflictDoNothing()
        .returning({ id: signed.id });
      if (added) await tx.emit({ topic: MONEY_ARRIVED, payload: {} });
      return true;
    });
    if (!stored) throw notFound('This account');
    return DONE;
  }
}

export const pageEnd = (createdAt: Date) =>
  new Date(createdAt.getTime() + (CHECKOUT_MINUTES + TRY_AGAIN_MINUTES) * MINUTE);

/** For a page that was opened before. The database asks this itself for a new one. */
async function stillOpen(tx: GiftTx, campaignId: string) {
  const fees = alias(fund, 'fees');
  const [open] = await tx.db
    .select({ id: campaign.id })
    .from(campaign)
    .innerJoin(fund, eq(fund.id, campaign.fundId))
    .innerJoin(fees, eq(fees.id, fund.feesFrom))
    .where(
      and(
        eq(campaign.id, campaignId),
        isNull(campaign.stoppedAt),
        gt(campaign.closesAt, tx.now),
        isNull(fund.closedAt),
        isNull(fees.closedAt),
      ),
    );
  if (!open) throw STOPPED;
}

function read(provider: Provider, body: Buffer, signature: string) {
  try {
    return provider.readEvent(body, signature);
  } catch (error) {
    if (error instanceof NotSigned)
      throw new ApiProblem(400, 'not_signed', 'This message is not signed for this account.');
    throw error;
  }
}
