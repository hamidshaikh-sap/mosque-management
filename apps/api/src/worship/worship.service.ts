import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gte, inArray, lt, lte, ne } from 'drizzle-orm';
import type { z } from 'zod';
import type { DraftInput, ImportInput } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { person } from '@mosque/db/schema/registry';
import { day as publicDay } from '@mosque/db/schema/pub';
import { dayHead, dayRevision, draft, slot } from '@mosque/db/schema/worship';
import {
  addDays,
  checkDay,
  diffDay,
  localDateAt,
  startOfLocalDay,
  type DayIssue,
  type FieldChange,
  type ResolvedDay,
} from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, pageOf, UUID } from '../registry/shared.js';
import { MAX_DAYS, readTimetable, type RowError } from './csv.js';

type DraftRow = typeof draft.$inferSelect;
type Proposal = Pick<
  DraftRow,
  'localDate' | 'action' | 'day' | 'issues' | 'sourceReference' | 'sourceExpiresAt' | 'note'
>;
type Source = { reference: string; expiresAt?: string | undefined };

/** Names the exact live state a reviewer compared against. */
export const dayTag = (date: string, revision: number) => `"d-${date}-r${revision}"`;
const errorsIn = (issues: DayIssue[]) => issues.filter((i) => i.severity === 'error');

@Injectable()
export class WorshipService {
  constructor(private readonly database: Database) {}

  createDraft(
    credential: Credential,
    mosqueId: string,
    key: string,
    input: z.output<typeof DraftInput>,
  ) {
    return this.database.withSite(credential, mosqueId, 'timetable:draft', async (tx) => {
      const result = await once(tx, { key, route: 'createDraft', body: input }, async () => {
        const date = input.action === 'publish' ? input.day.date : input.date;
        await lockHeads(tx, [date]);
        const live = await liveDay(tx, date);
        let proposal: Proposal;
        if (input.action === 'withdraw') {
          refuse(outsideWindow(tx.now, date));
          if (live.status !== 'live')
            throw new ApiProblem(
              409,
              'nothing_to_withdraw',
              'No approved times are live for this day.',
            );
          proposal = {
            localDate: date,
            action: 'withdraw',
            day: null,
            issues: [],
            sourceReference: null,
            sourceExpiresAt: null,
            note: input.note,
          };
        } else {
          const { day, issues } = checkDay(input.day);
          if (!day)
            throw new ApiProblem(
              422,
              'invalid_day',
              'These times cannot be submitted yet. Correct the marked fields.',
              errorsIn(issues),
            );
          const source = readSource(input.source);
          refuse(outsideWindow(tx.now, date) ?? expiredFor(tx.now, date, source.sourceExpiresAt));
          proposal = {
            localDate: date,
            action: 'publish',
            day,
            issues,
            ...source,
            note: input.note ?? null,
          };
          if (sameAsLive(live, proposal))
            throw new ApiProblem(
              409,
              'no_change',
              'These are already the live times for this day.',
            );
        }
        const [id] = await submit(tx, [{ ...proposal, baseRevision: live.revision }]);
        if (!id) throw new Error('draft was not created');
        return { status: 201, body: await view(tx, id) };
      });
      return result.body;
    });
  }

  list(
    credential: Credential,
    mosqueId: string,
    query: { status: DraftRow['status']; cursor?: string | undefined; limit: number },
  ) {
    return this.database.withSite(credential, mosqueId, 'timetable:read', async (tx) => {
      const before = decodeCursor(query.cursor, UUID);
      const found = await tx.db
        .select({ d: draft, id: draft.id, author: person.displayName })
        .from(draft)
        .innerJoin(person, eq(person.id, draft.authorId))
        .where(
          and(
            eq(draft.mosqueId, mosqueId),
            eq(draft.status, query.status),
            before ? lt(draft.id, before) : undefined,
          ),
        )
        .orderBy(desc(draft.id))
        .limit(query.limit + 1);
      const { rows, nextCursor } = pageOf(found, query.limit);
      return { items: rows.map(({ d, author }) => summary(tx, d, author)), nextCursor };
    });
  }

  get(credential: Credential, mosqueId: string, draftId: string) {
    return this.database.withSite(credential, mosqueId, 'timetable:read', (tx) =>
      view(tx, draftId),
    );
  }

  reject(credential: Credential, mosqueId: string, draftId: string, reason: string) {
    return this.database.withSite(credential, mosqueId, 'timetable:approve', async (tx) => {
      const [row] = await tx.db
        .update(draft)
        .set({
          status: 'rejected',
          rejection: reason,
          decidedBy: tx.actor.personId,
          decidedAt: tx.now,
        })
        .where(
          and(eq(draft.id, draftId), eq(draft.mosqueId, mosqueId), eq(draft.status, 'submitted')),
        )
        .returning({ date: draft.localDate });
      if (!row) {
        await view(tx, draftId); // 404 when it is not this site's draft
        throw new ApiProblem(409, 'draft_closed', 'This draft was already decided.');
      }
      await tx.audit('draft.rejected', draftId, { date: row.date });
      await tx.emit({ topic: 'draft.rejected', payload: { draftId } });
      return { ok: true as const };
    });
  }

  /** An author takes back their own waiting draft. */
  takeBack(credential: Credential, mosqueId: string, draftId: string) {
    return this.database.withSite(credential, mosqueId, 'timetable:draft', async (tx) => {
      const [row] = await tx.db
        .update(draft)
        .set({ status: 'superseded' })
        .where(
          and(
            eq(draft.id, draftId),
            eq(draft.mosqueId, mosqueId),
            eq(draft.authorId, tx.actor.personId),
            eq(draft.status, 'submitted'),
          ),
        )
        .returning({ date: draft.localDate });
      if (!row) {
        const found = await view(tx, draftId); // 404 when it is not this site's draft
        if (!found.mine)
          throw new ApiProblem(403, 'not_your_draft', 'Only its author can take a draft back.');
        throw new ApiProblem(409, 'draft_closed', 'This draft was already decided.');
      }
      await tx.audit('draft.taken_back', draftId, { date: row.date });
      return { ok: true as const };
    });
  }

  /** One line for each date, so a gap in the timetable is as visible as an entry. */
  days(
    credential: Credential,
    mosqueId: string,
    query: { from?: string | undefined; count: number },
  ) {
    return this.database.withSite(credential, mosqueId, 'timetable:read', async (tx) => {
      const from = query.from ?? localDateAt(tx.now.getTime());
      const dates = Array.from({ length: query.count }, (_, i) => addDays(from, i));
      const live = await liveDays(tx, dates);
      const waiting = await tx.db
        .select({ date: draft.localDate, n: count() })
        .from(draft)
        .where(
          and(
            eq(draft.mosqueId, mosqueId),
            eq(draft.status, 'submitted'),
            gte(draft.localDate, from),
            lte(draft.localDate, addDays(from, query.count - 1)),
          ),
        )
        .groupBy(draft.localDate);
      const drafts = new Map(waiting.map((w) => [w.date, w.n]));
      return {
        items: dates.map((date) => {
          const { revision, status, sourceExpiresAt } = live.get(date) ?? EMPTY;
          return {
            date,
            revision,
            status,
            sourceExpiresAt: sourceExpiresAt?.toISOString() ?? null,
            waiting: drafts.get(date) ?? 0,
          };
        }),
      };
    });
  }

  day(credential: Credential, mosqueId: string, date: string) {
    return this.database.withSite(credential, mosqueId, 'timetable:read', async (tx) => {
      const head = await liveDay(tx, date);
      const rows = await tx.db
        .select()
        .from(dayRevision)
        .where(and(eq(dayRevision.mosqueId, mosqueId), eq(dayRevision.localDate, date)))
        .orderBy(desc(dayRevision.revision))
        .limit(50);
      const names = await namesOf(
        tx,
        rows.flatMap((r) => [r.authorId, r.approverId]),
      );
      const [live] = rows;
      return {
        etag: dayTag(date, head.revision),
        body: {
          date,
          revision: head.revision,
          status: head.status,
          day: head.day,
          source: head.sourceReference
            ? {
                reference: head.sourceReference,
                expiresAt: head.sourceExpiresAt?.toISOString() ?? null,
              }
            : null,
          approvedBy: live ? (names.get(live.approverId) ?? null) : null,
          publishedAt: live?.publishedAt.toISOString() ?? null,
          history: rows.map((r) => ({
            revision: r.revision,
            action: r.action,
            author: names.get(r.authorId) ?? 'Former colleague',
            approver: names.get(r.approverId) ?? 'Former colleague',
            publishedAt: r.publishedAt.toISOString(),
            note: r.note,
          })),
        },
      };
    });
  }

  /**
   * Approve another person's draft. The decision, live pointer, public copy, audit
   * record, outbox message and replay answer commit together or not at all.
   */
  publish(
    credential: Credential,
    mosqueId: string,
    date: string,
    request: { key: string; ifMatch: string; draftId: string },
  ) {
    return this.database.withSite(credential, mosqueId, 'timetable:approve', async (tx) => {
      const body = { date, ifMatch: request.ifMatch, draftId: request.draftId };
      const result = await once(tx, { key: request.key, route: 'publishDay', body }, async () => {
        const head = await lockHead(tx, date);
        if (request.ifMatch !== dayTag(date, head.revision))
          throw new ApiProblem(
            412,
            'stale',
            'Someone changed this day after you opened it. Review the current times first.',
          );

        const [found] = await tx.db
          .select()
          .from(draft)
          .where(and(eq(draft.id, request.draftId), eq(draft.mosqueId, mosqueId)))
          .for('update');
        if (!found || found.localDate !== date) throw notFound('This draft');
        if (found.status !== 'submitted')
          throw new ApiProblem(409, 'draft_closed', 'This draft was already decided.');
        if (found.authorId === tx.actor.personId)
          throw new ApiProblem(403, 'own_draft', 'A different person must approve your draft.');
        if (found.baseRevision !== head.revision)
          throw new ApiProblem(
            409,
            'draft_outdated',
            'The live times changed after this draft was written. Ask for a new draft.',
          );
        refuse(
          outsideWindow(tx.now, date) ??
            (found.action === 'publish' ? expiredFor(tx.now, date, found.sourceExpiresAt) : null),
        );

        const revision = head.revision + 1;
        const status = found.action === 'publish' ? ('live' as const) : ('withdrawn' as const);
        const at = { orgId: tx.orgId, mosqueId, localDate: date, revision };
        await tx.db.insert(dayRevision).values({
          ...at,
          action: found.action,
          draftId: found.id,
          day: found.day,
          sourceReference: found.sourceReference,
          sourceExpiresAt: found.sourceExpiresAt,
          note: found.note,
          authorId: found.authorId,
          approverId: tx.actor.personId,
          publishedAt: tx.now,
        });
        if (found.day)
          await tx.db.insert(slot).values(
            found.day.slots.map((s) => ({
              ...at,
              kind: s.kind,
              seq: s.seq,
              venue: s.venue,
              adhanAt: when(s.adhan),
              khutbahAt: when(s.khutbah),
              congregationAt: when(s.congregation),
            })),
          );
        await tx.db
          .update(dayHead)
          .set({ revision, status })
          .where(and(eq(dayHead.mosqueId, mosqueId), eq(dayHead.localDate, date)));
        await tx.db
          .update(draft)
          .set({ status: 'published', decidedBy: tx.actor.personId, decidedAt: tx.now })
          .where(eq(draft.id, found.id));
        await tx.db
          .update(draft)
          .set({ status: 'superseded' })
          .where(
            and(
              eq(draft.mosqueId, mosqueId),
              eq(draft.localDate, date),
              eq(draft.status, 'submitted'),
              ne(draft.id, found.id),
            ),
          );
        const shown = {
          revision,
          day: found.day,
          sourceExpiresAt: found.day ? found.sourceExpiresAt : null,
          publishedAt: tx.now,
        };
        await tx.db
          .insert(publicDay)
          .values({ orgId: tx.orgId, mosqueId, localDate: date, ...shown })
          .onConflictDoUpdate({ target: [publicDay.mosqueId, publicDay.localDate], set: shown });
        await tx.audit(status === 'live' ? 'day.published' : 'day.withdrawn', found.id, {
          date,
          revision,
          author: found.authorId,
        });
        await tx.emit({ topic: 'day.changed', payload: { date, revision, status } });
        return {
          status: 200,
          body: {
            date,
            revision,
            status,
            etag: dayTag(date, revision),
            publishedAt: tx.now.toISOString(),
          },
        };
      });
      return result.body;
    });
  }

  import(
    credential: Credential,
    mosqueId: string,
    key: string,
    input: z.output<typeof ImportInput>,
  ) {
    return this.database.withSite(credential, mosqueId, 'timetable:draft', async (tx) => {
      const run = () => this.runImport(tx, input);
      if (!input.commit) return run();
      const result = await once(tx, { key, route: 'importDays', body: input }, async () => ({
        status: 200,
        body: await run(),
      }));
      return result.body;
    });
  }

  private async runImport(tx: SiteTx, input: z.output<typeof ImportInput>) {
    const file = readTimetable(input.csv);
    const source = readSource(input.source);
    const rowErrors: RowError[] = [...file.rowErrors];
    const dates = file.days.map((d) => d.day.date).sort();
    if (input.commit) await lockHeads(tx, dates);
    const live = await liveDays(tx, dates);
    const proposals: (Proposal & { baseRevision: number })[] = [];
    const results: { date: string; draftId: string | null; changes: number; issues: DayIssue[] }[] =
      [];
    let unchanged = 0;
    let refused = false;
    for (const { line, day: given } of file.days) {
      const { day, issues } = checkDay(given);
      const outside =
        outsideWindow(tx.now, given.date) ?? expiredFor(tx.now, given.date, source.sourceExpiresAt);
      if (outside) rowErrors.push({ line, message: outside.detail });
      const now = live.get(given.date) ?? EMPTY;
      const proposal: Proposal = {
        localDate: given.date,
        action: 'publish',
        day,
        issues,
        ...source,
        note: null,
      };
      if (day && sameAsLive(now, proposal)) {
        unchanged += 1;
        continue;
      }
      if (!day) refused = true;
      proposals.push({ ...proposal, baseRevision: now.revision });
      results.push({
        date: given.date,
        draftId: null,
        changes: day ? changesFrom(now, proposal).length : 0,
        issues,
      });
    }
    rowErrors.sort((a, b) => a.line - b.line);
    // All or nothing: half a timetable is harder to check than none.
    const accepted = input.commit && !refused && rowErrors.length === 0;
    // A day the file leaves as it is may still have this author's earlier, different draft.
    if (accepted) await retireMine(tx, dates);
    const committed = accepted && proposals.length > 0;
    if (committed) {
      const ids = await submit(tx, proposals);
      results.forEach((r, i) => (r.draftId = ids[i] ?? null));
    }
    return {
      committed,
      days: file.days.length,
      unchanged,
      missingDates: file.missingDates,
      rowErrors,
      results,
    };
  }
}

const when = (t: { instant: string } | null) => (t ? new Date(t.instant) : null);
const readSource = (s: Source) => ({
  sourceReference: s.reference,
  sourceExpiresAt: s.expiresAt ? new Date(s.expiresAt) : null,
});

function refuse(problem: ApiProblem | null) {
  if (problem) throw problem;
}

function outsideWindow(now: Date, date: string): ApiProblem | null {
  const today = localDateAt(now.getTime());
  if (date < today) return new ApiProblem(422, 'date_in_past', `${date} has passed.`);
  if (date > addDays(today, MAX_DAYS))
    return new ApiProblem(
      422,
      'date_too_far',
      `${date} is more than ${MAX_DAYS} days ahead. Check the year.`,
    );
  return null;
}

/** Times whose source ends before the day begins could never be shown. */
function expiredFor(now: Date, date: string, expires: Date | null): ApiProblem | null {
  if (!expires || (expires > now && expires.getTime() > startOfLocalDay(date))) return null;
  return new ApiProblem(
    422,
    'source_expired',
    `The source for ${date} has expired. Use a source that is valid on that day.`,
  );
}

interface Live {
  revision: number;
  status: 'empty' | 'live' | 'withdrawn';
  day: ResolvedDay | null;
  sourceReference: string | null;
  sourceExpiresAt: Date | null;
}
const EMPTY: Live = {
  revision: 0,
  status: 'empty',
  day: null,
  sourceReference: null,
  sourceExpiresAt: null,
};

const sameAsLive = (live: Live, p: Proposal) =>
  live.status === 'live' && changesFrom(live, p).length === 0;

/**
 * Everything an approver must see. A new source or an earlier end changes what visitors get
 * even when every time stays the same.
 */
function changesFrom(
  live: Live,
  p: Pick<Proposal, 'action' | 'day' | 'sourceReference' | 'sourceExpiresAt'>,
): FieldChange[] {
  const changes = diffDay(live.day, p.day);
  if (live.status !== 'live' || p.action !== 'publish') return changes;
  const ends = (at: Date | null) => at?.toISOString() ?? null;
  const pairs = [
    ['source.reference', live.sourceReference, p.sourceReference],
    ['source.expiresAt', ends(live.sourceExpiresAt), ends(p.sourceExpiresAt)],
  ] as const;
  for (const [path, before, after] of pairs)
    if (before !== after)
      changes.push({
        path,
        kind: before === null ? 'added' : after === null ? 'removed' : 'changed',
        before,
        after,
      });
  return changes;
}

async function liveDays(tx: SiteTx, dates: string[]): Promise<Map<string, Live>> {
  const [from, until] = [dates[0], dates.at(-1)];
  if (!from || !until) return new Map();
  const rows = await tx.db
    .select({
      date: dayHead.localDate,
      revision: dayHead.revision,
      status: dayHead.status,
      day: dayRevision.day,
      sourceReference: dayRevision.sourceReference,
      sourceExpiresAt: dayRevision.sourceExpiresAt,
    })
    .from(dayHead)
    .leftJoin(
      dayRevision,
      and(
        eq(dayRevision.mosqueId, dayHead.mosqueId),
        eq(dayRevision.localDate, dayHead.localDate),
        eq(dayRevision.revision, dayHead.revision),
      ),
    )
    .where(
      and(
        eq(dayHead.mosqueId, tx.mosqueId),
        gte(dayHead.localDate, from),
        lte(dayHead.localDate, until),
      ),
    )
    .orderBy(asc(dayHead.localDate));
  return new Map(rows.map(({ date, ...live }) => [date, live]));
}
const liveDay = async (tx: SiteTx, date: string) => (await liveDays(tx, [date])).get(date) ?? EMPTY;

/**
 * Take the days one after another. A row for each day exists first, so the very first
 * submission or publication locks too, and always in date order, so two imports cannot block
 * each other.
 */
async function lockHeads(tx: SiteTx, dates: string[]) {
  const inOrder = [...new Set(dates)].sort();
  if (inOrder.length === 0) return [];
  await tx.db
    .insert(dayHead)
    .values(
      inOrder.map((localDate) => ({
        orgId: tx.orgId,
        mosqueId: tx.mosqueId,
        localDate,
        revision: 0,
        status: 'empty' as const,
      })),
    )
    .onConflictDoNothing();
  return tx.db
    .select({ revision: dayHead.revision })
    .from(dayHead)
    .where(and(eq(dayHead.mosqueId, tx.mosqueId), inArray(dayHead.localDate, inOrder)))
    .orderBy(asc(dayHead.localDate))
    .for('update');
}
async function lockHead(tx: SiteTx, date: string) {
  const [head] = await lockHeads(tx, [date]);
  if (!head) throw new Error('day head is missing');
  return head;
}

/** What this author last said about a day replaces what they said before. Days are locked first. */
async function retireMine(tx: SiteTx, dates: string[]) {
  if (dates.length === 0) return;
  await tx.db
    .update(draft)
    .set({ status: 'superseded' })
    .where(
      and(
        eq(draft.mosqueId, tx.mosqueId),
        eq(draft.authorId, tx.actor.personId),
        eq(draft.status, 'submitted'),
        inArray(draft.localDate, dates),
      ),
    );
}

/** Store proposals and retire this author's earlier ones for the same days. */
async function submit(
  tx: SiteTx,
  proposals: (Proposal & { baseRevision: number })[],
): Promise<string[]> {
  const dates = proposals.map((p) => p.localDate);
  await retireMine(tx, dates);
  const rows = await tx.db
    .insert(draft)
    .values(
      proposals.map((p) => ({
        ...p,
        orgId: tx.orgId,
        mosqueId: tx.mosqueId,
        authorId: tx.actor.personId,
        createdAt: tx.now,
      })),
    )
    .returning({ id: draft.id, date: draft.localDate });
  const byDate = new Map(rows.map((r) => [r.date, r.id]));
  const first = proposals[0];
  await tx.audit(
    proposals.length > 1 ? 'draft.imported' : 'draft.submitted',
    (first && byDate.get(first.localDate)) ?? '',
    { days: dates.length, from: dates[0], until: dates.at(-1) },
  );
  await tx.emit({ topic: 'draft.submitted', payload: { draftIds: rows.map((r) => r.id) } });
  return dates.map((d) => byDate.get(d) ?? '');
}

async function namesOf(tx: SiteTx, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.db
    .select({ id: person.id, name: person.displayName })
    .from(person)
    .where(inArray(person.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r.name]));
}

const summary = (tx: SiteTx, d: DraftRow, author: string) => ({
  id: d.id,
  date: d.localDate,
  action: d.action,
  status: d.status,
  author,
  mine: d.authorId === tx.actor.personId,
  baseRevision: d.baseRevision,
  createdAt: d.createdAt.toISOString(),
  warnings: d.issues.length,
});

async function view(tx: SiteTx, draftId: string) {
  const [row] = await tx.db
    .select({ d: draft, author: person.displayName })
    .from(draft)
    .innerJoin(person, eq(person.id, draft.authorId))
    .where(and(eq(draft.id, draftId), eq(draft.mosqueId, tx.mosqueId)));
  if (!row) throw notFound('This draft');
  const { d, author } = row;
  const live = await liveDay(tx, d.localDate);
  return {
    ...summary(tx, d, author),
    day: d.day,
    source: d.sourceReference
      ? { reference: d.sourceReference, expiresAt: d.sourceExpiresAt?.toISOString() ?? null }
      : null,
    note: d.note,
    rejection: d.rejection,
    issues: d.issues,
    changes: changesFrom(live, d),
    liveRevision: live.revision,
    upToDate: live.revision === d.baseRevision,
  };
}
