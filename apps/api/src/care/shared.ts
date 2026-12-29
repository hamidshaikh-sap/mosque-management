import { createHash } from 'node:crypto';
import { and, desc, eq, exists, gt, inArray, isNull, lt, or } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { HelpTx, SiteTx, Tx } from '@mosque/db';
import { contact, decision, entry, request, review, service } from '@mosque/db/schema/care';
import { person, roleGrant } from '@mosque/db/schema/registry';
import {
  ANSWER_AIM_DAYS,
  callBy,
  callTimesProblem,
  nextTry,
  REVIEW_DAYS,
  safeToCall,
  type CallTimes,
  type CallTimesProblem,
  type Role,
} from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import {
  DATE_CURSOR,
  datePage,
  decodeCursor,
  pageOf,
  ruleOf,
  UUID,
  type Paging,
} from '../registry/shared.js';

export type RequestRow = typeof request.$inferSelect;
export type ServiceRow = typeof service.$inferSelect;
const DAY_MS = 86_400_000;
const GONE = 'Former colleague';

/** No letters or numbers that look alike when somebody reads them out. All 32 are used evenly. */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
/**
 * The reference comes from the key and the details, so sending the same form twice after a lost
 * answer gives the same reference and one request. The key is random and stays in the browser.
 */
export function referenceFor(key: string, details: unknown): string {
  const bytes = createHash('sha256')
    .update(JSON.stringify(['help', key, details]))
    .digest();
  const letters = [...bytes.subarray(0, 12)].map((b) => LETTERS[b % 32] ?? '').join('');
  return `${letters.slice(0, 4)}-${letters.slice(4, 8)}-${letters.slice(8)}`;
}
/** People copy it with spaces, dashes or neither. */
export const plainReference = (written: string) => written.replace(/[\s-]/g, '');

export const staffed = (s: Pick<ServiceRow, 'weekdays' | 'opens' | 'closes'>): CallTimes => ({
  days: s.weekdays,
  from: s.opens,
  to: s.closes,
});
export const safeTimes = (r: RequestRow) => ({ days: r.safeDays, from: r.safeFrom, to: r.safeTo });

const TIMES: Record<CallTimesProblem, { path: string; message: string }> = {
  day_not_staffed: {
    path: 'safe.days',
    message: 'Nobody is there on one of these days. Choose from the days on this page.',
  },
  outside_hours: {
    path: 'safe.from',
    message: 'Nobody is there for all of this time. Choose a time within the hours on this page.',
  },
  too_short: { path: 'safe.to', message: 'Give us at least one hour, so that we do not miss it.' },
};
/** When the mosque aims to call. Refuses a time when nobody could. */
export function promise(hours: ServiceRow, safe: CallTimes, now: Date): Date {
  const problem = callTimesProblem(staffed(hours), safe);
  if (problem)
    throw new ApiProblem(422, 'invalid_call_times', 'Choose another time for the call.', [
      TIMES[problem],
    ]);
  return new Date(callBy(staffed(hours), hours.replyDays, safe, now.getTime()));
}
/** The same for a request that exists. If the hours have changed since, its own days count. */
export function newPromise(hours: ServiceRow | undefined, row: RequestRow, now: Date): Date {
  const safe = safeTimes(row);
  const known = hours && !callTimesProblem(staffed(hours), safe) ? staffed(hours) : safe;
  return new Date(callBy(known, hours?.replyDays ?? 1, safe, now.getTime()));
}

/**
 * The next call has not been made although its time has passed, or they were spoken to and still
 * have no answer. A call that nobody answered only moves the time.
 */
export const isLate = (r: RequestRow, now: Date) =>
  (r.stage === 'waiting' || r.stage === 'working') &&
  (r.spokeAt ? r.spokeAt.getTime() + ANSWER_AIM_DAYS * DAY_MS : r.callBy.getTime()) < now.getTime();
export function reviewUntil(r: RequestRow, now: Date): string | null {
  if (r.stage !== 'closed' || r.final || !r.closedAt) return null;
  const end = new Date(r.closedAt.getTime() + REVIEW_DAYS * DAY_MS);
  return end >= now ? end.toISOString() : null;
}
export const caseFacts = (r: RequestRow, now: Date) => ({
  id: r.id,
  name: r.callName,
  language: r.language as 'en' | 'ar' | 'ur' | 'bn',
  voice: r.voice,
  safe: safeTimes(r),
  byPhone: r.byPhone,
  askedAt: r.createdAt.toISOString(),
  callBy: r.callBy.toISOString(),
  late: isLate(r, now),
  lastCallAt: r.calledAt?.toISOString() ?? null,
  spokeAt: r.spokeAt?.toISOString() ?? null,
});

/** Somebody who holds this role here at this moment, and can still sign in. */
export const holdsNow = (tx: SiteTx, role: Role) =>
  and(
    eq(roleGrant.mosqueId, tx.mosqueId),
    eq(roleGrant.role, role),
    isNull(roleGrant.revokedAt),
    gt(roleGrant.expiresAt, tx.now),
    exists(
      tx.db
        .select({ one: sql`1` })
        .from(person)
        .where(and(eq(person.id, roleGrant.personId), isNull(person.disabledAt))),
    ),
  );
export async function namesOf(tx: SiteTx, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await tx.db
        .select({ id: person.id, name: person.displayName })
        .from(person)
        .where(inArray(person.id, wanted))
    : [];
  const known = new Map(rows.map((r) => [r.id, r.name]));
  return (id: string | null) => (id === null ? '' : (known.get(id) ?? GONE));
}

/** Whether the form can open now, asked by the database, which alone may read who holds a role. */
export async function helpIsStaffed(db: Tx, mosqueId: string, now: Date): Promise<boolean> {
  const { rows } = await db.execute<{ ready: boolean }>(
    sql`select app.help_staffed(${mosqueId}::uuid, ${now.toISOString()}::timestamptz) as ready`,
  );
  return rows[0]?.ready === true;
}
/** Whether one more form fits. The public login alone cannot count who waits. */
export async function helpHasRoom(tx: HelpTx | SiteTx): Promise<boolean> {
  const { rows } = await tx.db.execute<{ room: boolean }>(
    sql`select app.help_room(${tx.mosqueId}::uuid) as room`,
  );
  return rows[0]?.room === true;
}

/** Requests by the time that was promised, earliest first. */
export async function byPromise(
  tx: SiteTx,
  paging: Paging,
  stages: readonly RequestRow['stage'][],
) {
  const after = decodeCursor(paging.cursor, DATE_CURSOR)?.split(' ');
  const from = after?.[0] ? new Date(after[0]) : null;
  const found = await tx.db
    .select()
    .from(request)
    .where(
      and(
        inArray(request.stage, [...stages]),
        from && after?.[1]
          ? or(gt(request.callBy, from), and(eq(request.callBy, from), gt(request.id, after[1])))
          : undefined,
      ),
    )
    .orderBy(request.callBy, request.id)
    .limit(paging.limit + 1);
  return datePage(
    found.map((row) => ({ row, startsAt: row.callBy })),
    paging.limit,
    ({ row }) => row.id,
  );
}

/** One case with its number. The database decides whether this person may open it. */
export async function caseFile(tx: SiteTx, requestId: string) {
  const [found] = await tx.db
    .select({ row: request, phone: contact.phone })
    .from(request)
    .innerJoin(contact, eq(contact.requestId, request.id))
    .where(eq(request.id, requestId));
  if (!found) throw notFound('This case');
  const { row, phone } = found;
  const answers = await tx.db
    .select()
    .from(decision)
    .where(eq(decision.requestId, requestId))
    .orderBy(desc(decision.round));
  const reviews = await tx.db.select().from(review).where(eq(review.requestId, requestId));
  // Counted by the database, which also decides whether they are enough.
  const { rows: counted } = await tx.db.execute<{ tries: number }>(
    sql`select app.my_tries(${requestId}::uuid) as tries`,
  );
  const name = await namesOf(tx, [
    ...answers.map((a) => a.decidedBy),
    ...reviews.map((r) => r.takenBy),
  ]);
  const safety = safeToCall(safeTimes(row), tx.now.getTime());
  return {
    ...caseFacts(row, tx.now),
    phone,
    safety: {
      at: tx.now.toISOString(),
      now: safety.now,
      from: safety.now ? null : new Date(safety.from).toISOString(),
      until: new Date(safety.until).toISOString(),
    },
    tries: counted[0]?.tries ?? 0,
    answers: answers.map((a) => {
      const looked = reviews.find((r) => r.decisionId === a.id);
      return {
        outcome: a.outcome,
        reason: a.reason,
        told: a.told,
        by: name(a.decidedBy),
        decidedAt: a.decidedAt.toISOString(),
        review:
          looked?.result && looked.reason !== null && looked.decidedAt
            ? {
                result: looked.result,
                reason: looked.reason,
                told: looked.told,
                by: name(looked.takenBy),
                decidedAt: looked.decidedAt.toISOString(),
              }
            : null,
      };
    }),
  };
}

export async function entriesOf(tx: SiteTx, requestId: string, paging: Paging) {
  const before = decodeCursor(paging.cursor, UUID);
  const found = await tx.db
    .select()
    .from(entry)
    .where(and(eq(entry.requestId, requestId), before ? lt(entry.id, before) : undefined))
    .orderBy(desc(entry.id))
    .limit(paging.limit + 1);
  const { rows, nextCursor } = pageOf(found, paging.limit);
  const name = await namesOf(
    tx,
    rows.map((r) => r.writtenBy),
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      body: r.body,
      by: name(r.writtenBy),
      writtenAt: r.writtenAt.toISOString(),
    })),
    nextCursor,
  };
}

export async function addEntry(
  tx: SiteTx,
  requestId: string,
  input: { kind: (typeof entry.$inferInsert)['kind']; body: string | null },
) {
  const [row] = await tx.db.select().from(request).where(eq(request.id, requestId));
  await tx.db.insert(entry).values({
    orgId: tx.orgId,
    mosqueId: tx.mosqueId,
    requestId,
    kind: input.kind,
    body: input.body,
    writtenBy: tx.actor.personId,
    writtenAt: tx.now,
    callBy:
      row && input.kind === 'no_answer'
        ? new Date(nextTry(safeTimes(row), tx.now.getTime()))
        : null,
  });
  await tx.audit('case.entry_added', requestId);
}

export const HOURS_MISSING = new ApiProblem(
  409,
  'hours_missing',
  'Save the hours and the number first.',
);
export const FORM_CLOSED = new ApiProblem(
  409,
  'help_closed',
  'The form is closed at the moment. Please call the number on this page.',
);

/** What the database refused, in words that a person can act on. */
export function explain(error: unknown): never {
  const known: Record<string, ApiProblem> = {
    request_queue_full: FORM_CLOSED,
    request_not_open: new ApiProblem(
      409,
      'not_open',
      'This request was finished already, so it cannot be taken back.',
    ),
    case_not_open: new ApiProblem(
      409,
      'case_not_open',
      'This case is finished, under review or was taken back, so nobody can be given it now.',
    ),
    case_to_oneself: new ApiProblem(
      409,
      'another_lead',
      'You arrange the calls, so you cannot give a case to yourself. Choose somebody else, or ask another care lead to give it to you.',
    ),
    case_already_theirs: new ApiProblem(409, 'already_theirs', 'They have this case already.'),
    case_not_yours: new ApiProblem(
      409,
      'case_not_yours',
      'Somebody else has this case now. Nothing was saved.',
    ),
    decision_needs_calls: new ApiProblem(
      409,
      'more_calls',
      'Call on at least three days, at safe times, before you write that nobody could be reached. Three calls on one day count once.',
    ),
    decision_needs_talk: new ApiProblem(
      409,
      'talk_first',
      'Speak to the person first and write down the call. Then finish the case.',
    ),
    decision_needs_telling: new ApiProblem(
      409,
      'tell_first',
      'Tell the person your answer first. If nobody picks up, call on at least three days, at safe times.',
    ),
    review_not_open: new ApiProblem(
      409,
      'no_review',
      'There is no answer that can be reviewed now.',
    ),
    review_too_late: new ApiProblem(
      409,
      'review_too_late',
      `The ${String(REVIEW_DAYS)} days to ask for a review have passed. Please call the mosque.`,
    ),
    reviewer_had_case: new ApiProblem(
      409,
      'had_this_case',
      'You had this case yourself, so another reviewer has to look at it.',
    ),
    reviewer_asked: new ApiProblem(
      409,
      'you_asked',
      'You wrote this review down, so another reviewer has to look at it.',
    ),
    review_not_yours: new ApiProblem(409, 'take_first', 'Take this review first.'),
  };
  throw known[ruleOf(error) ?? ''] ?? error;
}
