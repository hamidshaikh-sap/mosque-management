import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import type { InputOf } from '../http/endpoint.js';
import type { routes } from '@mosque/contracts';
import { Database, sha256, type Credential, type HelpTx, type SiteTx } from '@mosque/db';
import { assignment, contact, request, review, service } from '@mosque/db/schema/care';
import { person, roleGrant } from '@mosque/db/schema/registry';
import { callTimesProblem } from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import {
  decodeCursor,
  namesOf,
  pageOf,
  plainReference,
  referenceFor,
  ruleOf,
  siteBySlug,
  UUID,
  type Paging,
} from '../registry/shared.js';
import {
  byPromise,
  caseFacts,
  explain,
  FORM_CLOSED,
  helpHasRoom,
  helpIsStaffed,
  holdsNow,
  HOURS_MISSING,
  isLate,
  promise,
  reviewUntil,
  type RequestRow,
  type ServiceRow,
} from './shared.js';

type HelpInput = InputOf<typeof routes.askForHelp>['body'];
type ServiceInput = InputOf<typeof routes.saveHelpService>['body'];
const OPEN = ['waiting', 'working', 'review'] as const;

/** For the person who asks, and for the care lead who gives each request to one volunteer. */
@Injectable()
export class HelpService {
  constructor(private readonly database: Database) {}

  // Without an account

  async hours(slug: string) {
    const { mosqueId, ...row } = await this.database.publicRead(async (db) => {
      const { mosqueId } = await siteBySlug(db, slug);
      const [row] = await db
        .select({
          phone: service.phone,
          weekdays: service.weekdays,
          opens: service.opens,
          closes: service.closes,
          replyDays: service.replyDays,
          accepting: service.accepting,
        })
        .from(service)
        .where(eq(service.mosqueId, mosqueId));
      if (!row) throw notFound('Private help at this mosque');
      return { mosqueId, ...row };
    });
    // The visitors' login cannot count who waits. The door for a form can, and opens no request here.
    const ready = () =>
      this.database.withHelp(
        mosqueId,
        '',
        async (tx) => (await helpIsStaffed(tx.db, mosqueId, tx.now)) && (await helpHasRoom(tx)),
      );
    return { ...row, accepting: row.accepting && (await ready()) };
  }

  async ask(slug: string, key: string, input: HelpInput) {
    const { mosqueId } = await this.database.publicRead((db) => siteBySlug(db, slug));
    const reference = referenceFor('help', key, input);
    const write = () =>
      this.database.withHelp(mosqueId, sha256(plainReference(reference)), async (tx) => {
        const [sent] = await tx.db.select().from(request);
        if (sent) return receiptOf(reference, sent);
        const [hours] = await tx.db.select().from(service);
        if (!hours?.accepting || !(await helpIsStaffed(tx.db, mosqueId, tx.now))) throw FORM_CLOSED;
        const { id, callBy } = await store(tx, hours, reference, input, false);
        await tx.emit({ topic: 'help.asked', payload: { requestId: id } });
        return { reference, callBy: callBy.toISOString() };
      });
    try {
      return await write();
    } catch (error) {
      // The same form arrived twice at once. The other one is stored now.
      if (ruleOf(error) === 'request_reference') return write();
      return explain(error);
    }
  }

  follow(slug: string, reference: string) {
    return this.mine(slug, reference, () => Promise.resolve());
  }

  askReview(slug: string, reference: string) {
    return this.mine(slug, reference, async (tx, row) => {
      if (row.stage === 'review') return;
      await tx.db.insert(review).values({
        orgId: tx.orgId,
        mosqueId: tx.mosqueId,
        requestId: row.id,
        decisionId: sql`null`,
        byPhone: false,
        askedAt: tx.now,
      });
      await tx.emit({ topic: 'help.review_asked', payload: { requestId: row.id } });
    });
  }

  withdraw(slug: string, reference: string) {
    return this.mine(slug, reference, async (tx, row) => {
      if (row.stage === 'withdrawn') return;
      await tx.db.update(request).set({ withdrawnAt: tx.now }).where(eq(request.id, row.id));
    });
  }

  /** The one request of this reference. A wrong one gets the same answer as one that was erased. */
  private async mine(
    slug: string,
    reference: string,
    act: (tx: HelpTx, row: RequestRow) => Promise<void>,
  ) {
    const { mosqueId } = await this.database.publicRead((db) => siteBySlug(db, slug));
    const hash = sha256(plainReference(reference));
    return this.database
      .withHelp(mosqueId, hash, async (tx) => {
        const [row] = await tx.db.select().from(request);
        if (!row) throw notFound('A request with this reference');
        await act(tx, row);
        const [now] = await tx.db.select().from(request);
        return statusView(now ?? row, tx.now);
      })
      .catch(explain);
  }

  // For the care lead

  settings(credential: Credential, mosqueId: string) {
    return this.lead(credential, mosqueId, settingsOf);
  }

  save(credential: Credential, mosqueId: string, input: ServiceInput) {
    const whole = { days: input.weekdays, from: input.opens, to: input.closes };
    // Nobody could choose a time of their own within less than this.
    if (callTimesProblem(whole, whole))
      throw new ApiProblem(422, 'invalid_hours', 'Check the hours.', [
        { path: 'closes', message: 'Choose a time at least one hour after the start.' },
      ]);
    return this.lead(credential, mosqueId, async (tx) => {
      const row = {
        ...input,
        weekdays: [...input.weekdays].sort(),
        changedBy: tx.actor.personId,
        changedAt: tx.now,
      };
      await tx.db
        .insert(service)
        .values({ orgId: tx.orgId, mosqueId, ...row })
        .onConflictDoUpdate({ target: service.mosqueId, set: row });
      await tx.audit('help.hours_changed', mosqueId, { accepting: input.accepting });
      return settingsOf(tx);
    });
  }

  list(credential: Credential, mosqueId: string, q: Paging & { view: 'open' | 'finished' }) {
    return this.lead(credential, mosqueId, async (tx) => {
      if (q.view === 'open') {
        const { page, nextCursor } = await byPromise(tx, q, OPEN);
        return {
          items: await leadViews(
            tx,
            page.map((p) => p.row),
          ),
          nextCursor,
        };
      }
      const before = decodeCursor(q.cursor, UUID);
      const found = await tx.db
        .select()
        .from(request)
        .where(
          and(
            inArray(request.stage, ['closed', 'withdrawn']),
            before ? lt(request.id, before) : undefined,
          ),
        )
        .orderBy(desc(request.id))
        .limit(q.limit + 1);
      const { rows, nextCursor } = pageOf(found, q.limit);
      return { items: await leadViews(tx, rows), nextCursor };
    });
  }

  async record(credential: Credential, mosqueId: string, key: string, input: HelpInput) {
    const reference = referenceFor('help', key, input);
    const hash = sha256(plainReference(reference));
    const write = () =>
      this.lead(credential, mosqueId, async (tx) => {
        const [sent] = await tx.db.select().from(request).where(eq(request.referenceHash, hash));
        if (sent) return receiptOf(reference, sent);
        const [hours] = await tx.db.select().from(service);
        if (!hours) throw HOURS_MISSING;
        const { id, callBy } = await store(tx, hours, reference, input, true);
        await tx.audit('help.recorded', id);
        await tx.emit({
          topic: 'help.asked',
          payload: { requestId: id, by: tx.actor.personId },
        });
        return { reference, callBy: callBy.toISOString() };
      });
    try {
      return await write();
    } catch (error) {
      if (ruleOf(error) === 'request_reference') return write();
      throw error;
    }
  }

  caseworkers(credential: Credential, mosqueId: string, paging: Paging) {
    return this.lead(credential, mosqueId, async (tx) => {
      const after = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .selectDistinct({ id: person.id, name: person.displayName })
        .from(roleGrant)
        .innerJoin(person, eq(person.id, roleGrant.personId))
        .where(
          and(
            holdsNow(tx, 'caseworker'),
            // Nobody gives a case to themselves.
            ne(person.id, tx.actor.personId),
            after ? gt(person.id, after) : undefined,
          ),
        )
        .orderBy(asc(person.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      const held = await tx.db
        .select({ id: assignment.personId, n: count() })
        .from(assignment)
        .where(isNull(assignment.endedAt))
        .groupBy(assignment.personId);
      return {
        items: rows.map((r) => ({ ...r, cases: held.find((h) => h.id === r.id)?.n ?? 0 })),
        nextCursor,
      };
    });
  }

  give(credential: Credential, mosqueId: string, requestId: string, personId: string) {
    return this.lead(credential, mosqueId, async (tx) => {
      const row = await find(tx, requestId);
      const [holder] = await tx.db
        .select({ id: roleGrant.id })
        .from(roleGrant)
        .where(and(holdsNow(tx, 'caseworker'), eq(roleGrant.personId, personId)))
        .limit(1);
      if (!holder) throw notFound('This volunteer');
      const [has] = await tx.db
        .select({ id: assignment.personId })
        .from(assignment)
        .where(and(eq(assignment.requestId, requestId), isNull(assignment.endedAt)));
      if (has?.id === personId) return leadView(tx, row);
      await tx.db.insert(assignment).values({
        orgId: tx.orgId,
        mosqueId,
        requestId,
        personId,
        assignedBy: tx.actor.personId,
        assignedAt: tx.now,
      });
      await tx.audit('case.given', requestId, { to: personId });
      await tx.emit({ topic: 'help.assigned', payload: { requestId, personId } });
      return leadView(tx, await find(tx, requestId));
    });
  }

  recordReview(credential: Credential, mosqueId: string, requestId: string) {
    return this.lead(credential, mosqueId, async (tx) => {
      const row = await find(tx, requestId);
      if (row.stage === 'review') return leadView(tx, row);
      await tx.db.insert(review).values({
        orgId: tx.orgId,
        mosqueId,
        requestId,
        decisionId: sql`null`,
        byPhone: true,
        askedAt: tx.now,
      });
      await tx.audit('review.asked', requestId);
      await tx.emit({ topic: 'help.review_asked', payload: { requestId } });
      return leadView(tx, await find(tx, requestId));
    });
  }

  recordWithdrawal(credential: Credential, mosqueId: string, requestId: string) {
    return this.lead(credential, mosqueId, async (tx) => {
      const row = await find(tx, requestId);
      if (row.stage === 'withdrawn') return leadView(tx, row);
      await tx.db.update(request).set({ withdrawnAt: tx.now }).where(eq(request.id, requestId));
      await tx.audit('help.withdrawn', requestId);
      return leadView(tx, await find(tx, requestId));
    });
  }

  private lead<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database
      .withSite(credential, mosqueId, 'care:triage', fn, 'care')
      .catch((e: unknown) => explain(e));
  }
}

async function store(
  tx: HelpTx,
  hours: ServiceRow,
  reference: string,
  { phone, name, language, voice, safe }: HelpInput,
  byPhone: boolean,
) {
  const scope = { orgId: tx.orgId, mosqueId: tx.mosqueId };
  const [row] = await tx.db
    .insert(request)
    .values({
      ...scope,
      referenceHash: sha256(plainReference(reference)),
      callName: name,
      language,
      voice,
      safeDays: [...safe.days].sort(),
      safeFrom: safe.from,
      safeTo: safe.to,
      byPhone,
      createdAt: tx.now,
      callBy: promise(hours, safe, tx.now),
    })
    .returning({ id: request.id, callBy: request.callBy });
  if (!row) throw new Error('The request was not stored');
  await tx.db.insert(contact).values({ ...scope, requestId: row.id, phone });
  return row;
}

/** The same form again. After taking it back, it must not promise a call that nobody will make. */
function receiptOf(reference: string, sent: RequestRow) {
  if (sent.stage === 'withdrawn')
    throw new ApiProblem(
      409,
      'taken_back',
      'This request was taken back, so nobody will call. Reload the page and ask again.',
    );
  return { reference, callBy: sent.callBy.toISOString() };
}

const statusView = (row: RequestRow, now: Date) => ({
  stage: row.stage,
  callBy: row.callBy.toISOString(),
  late: isLate(row, now),
  lastCallAt: row.calledAt?.toISOString() ?? null,
  spokeAt: row.spokeAt?.toISOString() ?? null,
  told: row.told,
  canWithdraw: OPEN.some((stage) => stage === row.stage),
  reviewUntil: reviewUntil(row, now),
});

async function settingsOf(tx: SiteTx) {
  const [row] = await tx.db.select().from(service);
  const holders = async (role: 'caseworker' | 'care_reviewer') => {
    const [n] = await tx.db
      .select({ n: sql<number>`count(distinct ${roleGrant.personId})::int` })
      .from(roleGrant)
      .where(holdsNow(tx, role));
    return n?.n ?? 0;
  };
  return {
    service: row
      ? {
          phone: row.phone,
          weekdays: row.weekdays,
          opens: row.opens,
          closes: row.closes,
          replyDays: row.replyDays,
          accepting: row.accepting,
        }
      : null,
    caseworkers: await holders('caseworker'),
    reviewers: await holders('care_reviewer'),
    ready: await helpIsStaffed(tx.db, tx.mosqueId, tx.now),
    full: !(await helpHasRoom(tx)),
  };
}

async function find(tx: SiteTx, requestId: string) {
  const [row] = await tx.db.select().from(request).where(eq(request.id, requestId));
  if (!row) throw notFound('This request');
  return row;
}
async function leadView(tx: SiteTx, row: RequestRow) {
  const [view] = await leadViews(tx, [row]);
  if (!view) throw notFound('This request');
  return view;
}
async function leadViews(tx: SiteTx, rows: RequestRow[]) {
  if (rows.length === 0) return [];
  const had = await tx.db
    .select({
      requestId: assignment.requestId,
      id: assignment.personId,
      endedAt: assignment.endedAt,
    })
    .from(assignment)
    .where(
      inArray(
        assignment.requestId,
        rows.map((r) => r.id),
      ),
    );
  const holders = had.filter((h) => !h.endedAt);
  const name = await namesOf(
    tx,
    holders.map((h) => h.id),
  );
  const holding = async (role: 'caseworker' | 'care_reviewer') =>
    (
      await tx.db
        .selectDistinct({ id: roleGrant.personId })
        .from(roleGrant)
        .where(holdsNow(tx, role))
    ).map((r) => r.id);
  const volunteers = await holding('caseworker');
  const reviewers = await holding('care_reviewer');
  return rows.map((row) => {
    const holder = holders.find((h) => h.requestId === row.id);
    const before = [...new Set(had.filter((h) => h.requestId === row.id).map((h) => h.id))];
    return {
      ...caseFacts(row, tx.now),
      stage: row.stage,
      told: row.told,
      holder: holder
        ? { id: holder.id, name: name(holder.id), hasAccess: volunteers.includes(holder.id) }
        : null,
      hadIt: before,
      reviewers: reviewers.filter((id) => !before.includes(id)),
      closedAt: row.closedAt?.toISOString() ?? null,
      reviewUntil: reviewUntil(row, tx.now),
    };
  });
}
