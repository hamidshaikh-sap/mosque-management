import type { EventTx, JobTx } from '@mosque/db';
import { assignment, request, review } from '@mosque/db/schema/care';
import { delivery } from '@mosque/db/schema/ops';
import { localClockAt, localDateAt, REVIEW_AIM_DAYS } from '@mosque/domain';
import { and, eq, gt, inArray, isNull, lt, not, like, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Plan } from './deliver.js';
import { careWaiting } from './messages.js';
import { siteName } from './timetable.js';

const Asked = z.object({ requestId: z.uuid(), by: z.uuid().optional() });
const Assigned = z.object({ requestId: z.uuid(), personId: z.uuid() });
/** Invented requests must not fill a mailbox. The page lists every request anyway. */
const MOST_AN_HOUR = 5;
const HOUR_MS = 3_600_000;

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

/** Somebody was promised a call and nobody has called. The lead hears it once a day. */
export async function callsOverdue(tx: JobTx, staffOrigin: string): Promise<Plan | null> {
  const overdue = (now: JobTx) =>
    now.db
      .select({ id: request.id })
      .from(request)
      .where(
        and(
          inArray(request.stage, ['waiting', 'working']),
          isNull(request.calledAt),
          lt(request.callBy, now.now),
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
          lt(review.askedAt, new Date(now.now.getTime() - REVIEW_AIM_DAYS * 24 * HOUR_MS)),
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
