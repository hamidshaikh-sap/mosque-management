import type { EventTx, JobTx } from '@mosque/db';
import { assignment, request, review } from '@mosque/db/schema/care';
import { delivery } from '@mosque/db/schema/ops';
import { ANSWER_AIM_DAYS, localClockAt, localDateAt, REVIEW_AIM_DAYS } from '@mosque/domain';
import { and, eq, gt, inArray, isNull, like, lt, not, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { holders, type Plan } from './deliver.js';
import { careWaiting } from './messages.js';
import { siteName } from './timetable.js';

const Asked = z.object({ requestId: z.uuid(), by: z.uuid().optional() });
const Assigned = z.object({ requestId: z.uuid(), personId: z.uuid() });
/** Invented requests must not fill a mailbox. The page lists every request anyway. */
const MOST_AN_HOUR = 5;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Staff learn that something waits, and nothing about it: this worker cannot read a name, a number
 * or a note. Nobody ever writes to the person who asked, because somebody else may hold the phone.
 */
export function helpAsked(tx: EventTx, staffOrigin: string): Promise<Plan> {
  const { requestId, by } = Asked.parse(tx.event.payload);
  const key = `event:${tx.event.id}`;
  return Promise.resolve({
    key,
    topic: tx.event.topic,
    permissions: ['care:triage'],
    ...(by ? { except: by } : {}),
    async compose(now) {
      if ((await stageOf(now, requestId)) !== 'waiting') return { skip: 'already_given' };
      const [told] = await now.db
        .select({ n: sql<number>`count(distinct split_part(${delivery.dedupeKey}, ':', 2))::int` })
        .from(delivery)
        .where(
          and(
            eq(delivery.mosqueId, now.mosqueId),
            eq(delivery.topic, tx.event.topic),
            inArray(delivery.status, ['sent', 'sending']),
            gt(delivery.updatedAt, new Date(now.now.getTime() - HOUR_MS)),
            not(like(delivery.dedupeKey, `${key}:%`)),
          ),
        );
      if ((told?.n ?? 0) >= MOST_AN_HOUR) return { skip: 'told_enough' };
      return careWaiting('asked', await siteName(now), `${staffOrigin}/sites/${now.mosqueId}/help`);
    },
  });
}

export function helpAssigned(tx: EventTx, staffOrigin: string): Promise<Plan> {
  const { requestId, personId } = Assigned.parse(tx.event.payload);
  return Promise.resolve({
    key: `event:${tx.event.id}`,
    topic: tx.event.topic,
    permissions: ['care:work'],
    only: personId,
    async compose(now) {
      const [theirs] = await now.db
        .select({ id: assignment.requestId })
        .from(assignment)
        .where(
          and(
            eq(assignment.requestId, requestId),
            eq(assignment.personId, personId),
            isNull(assignment.endedAt),
          ),
        );
      if (!theirs) return { skip: 'no_longer_theirs' };
      return careWaiting(
        'assigned',
        await siteName(now),
        `${staffOrigin}/sites/${now.mosqueId}/cases`,
      );
    },
  });
}

export function helpReviewAsked(tx: EventTx, staffOrigin: string): Promise<Plan> {
  const { requestId } = Asked.parse(tx.event.payload);
  return Promise.resolve({
    key: `event:${tx.event.id}`,
    topic: tx.event.topic,
    permissions: ['care:review'],
    async compose(now) {
      if ((await stageOf(now, requestId)) !== 'review') return { skip: 'already_reviewed' };
      return careWaiting(
        'review',
        await siteName(now),
        `${staffOrigin}/sites/${now.mosqueId}/reviews`,
      );
    },
  });
}

async function stageOf(tx: JobTx, requestId: string) {
  const [row] = await tx.db
    .select({ stage: request.stage })
    .from(request)
    .where(eq(request.id, requestId));
  return row?.stage ?? null;
}

/**
 * Somebody was promised a call and nobody has called, or they were spoken to and wait too long for
 * an answer. A call that nobody answered moves the promise, so it silences this for days at most.
 */
export async function callsOverdue(tx: JobTx, staffOrigin: string): Promise<Plan | null> {
  const overdue = (now: JobTx) =>
    now.db
      .select({ id: request.id })
      .from(request)
      .where(
        and(
          inArray(request.stage, ['waiting', 'working']),
          or(
            and(isNull(request.spokeAt), lt(request.callBy, now.now)),
            lt(request.spokeAt, new Date(now.now.getTime() - ANSWER_AIM_DAYS * DAY_MS)),
          ),
        ),
      )
      .limit(1);
  return daily(tx, 'help.overdue', ['care:triage'], overdue, async (now) =>
    careWaiting('overdue', await siteName(now), `${staffOrigin}/sites/${now.mosqueId}/help`),
  );
}

/** A review has waited longer than the page says. */
export async function reviewsOverdue(tx: JobTx, staffOrigin: string): Promise<Plan | null> {
  const overdue = (now: JobTx) =>
    now.db
      .select({ askedAt: review.askedAt })
      .from(review)
      .where(
        and(
          isNull(review.decidedAt),
          lt(review.askedAt, new Date(now.now.getTime() - REVIEW_AIM_DAYS * DAY_MS)),
        ),
      )
      .limit(1);
  return daily(tx, 'help.review_overdue', ['care:review'], overdue, async (now) =>
    careWaiting(
      'review_overdue',
      await siteName(now),
      `${staffOrigin}/sites/${now.mosqueId}/reviews`,
    ),
  );
}

/** People wait, and the last care lead has left. Those who give out roles are the only ones to tell. */
export function nobodyArranges(tx: JobTx, staffOrigin: string): Promise<Plan | null> {
  const alone = async (now: JobTx) => {
    if ((await holders(now, ['care:triage'])).length > 0) return [];
    return now.db
      .select({ id: request.id })
      .from(request)
      .where(inArray(request.stage, ['waiting', 'working', 'review']))
      .limit(1);
  };
  return daily(tx, 'help.nobody', ['site:grants'], alone, async (now) =>
    careWaiting('nobody', await siteName(now), `${staffOrigin}/sites/${now.mosqueId}/people`),
  );
}

/** Everybody who may review had the case, or wrote the review down. Somebody new has to be found. */
export function nobodyReviews(tx: JobTx, staffOrigin: string): Promise<Plan | null> {
  const stuck = async (now: JobTx) => {
    const open = await now.db
      .select({ requestId: review.requestId, askedBy: review.askedBy })
      .from(review)
      .where(isNull(review.decidedAt));
    if (open.length === 0) return [];
    const reviewers = (await holders(now, ['care:review'])).map((h) => h.id);
    const had = await now.db
      .select({ requestId: assignment.requestId, personId: assignment.personId })
      .from(assignment)
      .where(
        inArray(
          assignment.requestId,
          open.map((o) => o.requestId),
        ),
      );
    const barred = (o: (typeof open)[number], id: string) =>
      id === o.askedBy || had.some((h) => h.requestId === o.requestId && h.personId === id);
    return open.filter((o) => reviewers.every((id) => barred(o, id)));
  };
  return daily(tx, 'help.no_reviewer', ['care:triage', 'site:grants'], stuck, async (now) =>
    careWaiting('no_reviewer', await siteName(now), `${staffOrigin}/sites/${now.mosqueId}/people`),
  );
}

/** Only in the daytime, and once a day for as long as it lasts. */
async function daily(
  tx: JobTx,
  topic: string,
  permissions: Plan['permissions'],
  find: (tx: JobTx) => Promise<unknown[]>,
  say: (tx: JobTx) => Promise<ReturnType<typeof careWaiting>>,
): Promise<Plan | null> {
  const at = tx.now.getTime();
  const hour = Number(localClockAt(at).slice(0, 2));
  if (hour < 9 || hour >= 18 || (await find(tx)).length === 0) return null;
  return {
    key: `${topic}:${localDateAt(at)}`,
    topic,
    permissions,
    compose: async (now) => ((await find(now)).length ? say(now) : { skip: 'already_done' }),
  };
}
