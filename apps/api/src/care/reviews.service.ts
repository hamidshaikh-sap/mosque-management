import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import type { routes } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { request, review, service } from '@mosque/db/schema/care';
import type { InputOf } from '../http/endpoint.js';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, namesOf, pageOf, UUID, type Paging } from '../registry/shared.js';
import { addEntry, caseFile, entriesOf, explain, newPromise } from './shared.js';

type EntryInput = InputOf<typeof routes.addReviewEntry>['body'];
type ResultInput = InputOf<typeof routes.finishCaseReview>['body'];
const DONE = { ok: true } as const;

/** Somebody who never had the case looks at its answer again. */
@Injectable()
export class ReviewsService {
  constructor(private readonly database: Database) {}

  list(credential: Credential, mosqueId: string, paging: Paging) {
    return this.reviewer(credential, mosqueId, async (tx) => {
      const after = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .select()
        .from(review)
        .where(and(isNull(review.decidedAt), after ? gt(review.id, after) : undefined))
        .orderBy(asc(review.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      const name = await namesOf(
        tx,
        rows.map((r) => r.takenBy),
      );
      return {
        items: rows.map((r) => ({
          id: r.id,
          askedAt: r.askedAt.toISOString(),
          byPhone: r.byPhone,
          takenBy: r.takenBy ? name(r.takenBy) : null,
          takenAt: r.takenAt?.toISOString() ?? null,
          mine: r.takenBy === tx.actor.personId,
        })),
        nextCursor,
      };
    });
  }

  take(credential: Credential, mosqueId: string, reviewId: string, over: boolean) {
    return this.reviewer(credential, mosqueId, async (tx) => {
      const [row] = await tx.db.select().from(review).where(open(reviewId)).for('update');
      if (!row) throw notFound('This review');
      if (row.takenBy === tx.actor.personId) return DONE;
      if (row.takenBy && !over)
        throw new ApiProblem(409, 'already_taken', 'Another reviewer has taken this review.');
      await tx.db
        .update(review)
        .set({ takenBy: tx.actor.personId, takenAt: tx.now })
        .where(open(reviewId));
      await tx.audit('review.taken', reviewId);
      return DONE;
    });
  }

  release(credential: Credential, mosqueId: string, reviewId: string) {
    return this.reviewer(credential, mosqueId, async (tx) => {
      await requireMine(tx, reviewId);
      const { rowCount } = await tx.db
        .update(review)
        .set({ takenBy: null, takenAt: null })
        .where(stillMine(tx, reviewId));
      if (!rowCount) throw TAKEN_OVER;
      await tx.audit('review.released', reviewId);
      return DONE;
    });
  }

  open(credential: Credential, mosqueId: string, reviewId: string) {
    return this.reviewer(credential, mosqueId, async (tx) =>
      caseFile(tx, await requireMine(tx, reviewId)),
    );
  }

  entries(credential: Credential, mosqueId: string, reviewId: string, paging: Paging) {
    return this.reviewer(credential, mosqueId, async (tx) =>
      entriesOf(tx, await requireMine(tx, reviewId), paging),
    );
  }

  add(credential: Credential, mosqueId: string, reviewId: string, key: string, input: EntryInput) {
    return this.reviewer(credential, mosqueId, async (tx) => {
      const sent = { key, route: 'addReviewEntry', body: { reviewId, ...input } };
      const { body } = await once(tx, sent, async () => {
        await addEntry(tx, await requireMine(tx, reviewId), input);
        return { status: 201, body: DONE };
      });
      return body;
    });
  }

  finish(
    credential: Credential,
    mosqueId: string,
    reviewId: string,
    key: string,
    input: ResultInput,
  ) {
    return this.reviewer(credential, mosqueId, async (tx) => {
      const sent = { key, route: 'finishCaseReview', body: { reviewId, ...input } };
      const { body } = await once(tx, sent, async () => {
        const requestId = await requireMine(tx, reviewId);
        const [row] = await tx.db.select().from(request).where(eq(request.id, requestId));
        if (!row) throw notFound('This review');
        const [hours] = await tx.db.select().from(service);
        const again = input.result === 'again';
        const { rowCount } = await tx.db
          .update(review)
          .set({
            result: input.result,
            reason: input.reason,
            told: input.result === 'stands' ? input.told : null,
            decidedAt: tx.now,
            callBy: again ? newPromise(hours, row, tx.now) : null,
          })
          .where(stillMine(tx, reviewId));
        if (!rowCount) throw TAKEN_OVER;
        await tx.audit('review.decided', reviewId);
        if (again) await tx.emit({ topic: 'help.asked', payload: { requestId } });
        return { status: 201, body: DONE };
      });
      return body;
    });
  }

  private reviewer<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database
      .withSite(credential, mosqueId, 'care:review', fn, 'care')
      .catch((e: unknown) => explain(e));
  }
}

const open = (reviewId: string) => and(eq(review.id, reviewId), isNull(review.decidedAt));
/** Asked again by the change itself, because another reviewer may take it over at this moment. */
const stillMine = (tx: SiteTx, reviewId: string) =>
  and(open(reviewId), eq(review.takenBy, tx.actor.personId));
const TAKEN_OVER = new ApiProblem(
  409,
  'taken_over',
  'Another reviewer has just taken this review over. Nothing was saved.',
);

/** The case behind a review that this person took. */
async function requireMine(tx: SiteTx, reviewId: string): Promise<string> {
  const [row] = await tx.db
    .select({ requestId: review.requestId, takenBy: review.takenBy })
    .from(review)
    .where(open(reviewId));
  if (!row) throw notFound('This review');
  if (row.takenBy !== tx.actor.personId)
    throw new ApiProblem(409, 'take_first', 'Take this review first.');
  return row.requestId;
}
