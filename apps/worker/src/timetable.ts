import type { EventTx, JobTx } from '@mosque/db';
import { day, site } from '@mosque/db/schema/pub';
import { mosque } from '@mosque/db/schema/registry';
import { draft } from '@mosque/db/schema/worship';
import { addDays, endOfLocalDay, localClockAt, localDateAt } from '@mosque/domain';
import { and, asc, eq, inArray, isNotNull, gte, lte } from 'drizzle-orm';
import { z } from 'zod';
import type { Plan } from './deliver.js';
import { runningOut, sentBack, waitingForYou } from './messages.js';

const Submitted = z.object({ draftIds: z.array(z.uuid()).min(1).max(400) });
const Rejected = z.object({ draftId: z.uuid() });

export const siteName = async (tx: JobTx) =>
  (await tx.db.select({ name: mosque.name }).from(mosque).where(eq(mosque.id, tx.mosqueId)))[0]
    ?.name ?? '';

/** Someone prepared times. Tell the people who can approve them, never the author. */
export async function draftSubmitted(tx: EventTx, staffOrigin: string): Promise<Plan | null> {
  const { draftIds } = Submitted.parse(tx.event.payload);
  const read = (t: JobTx) =>
    t.db
      .select({
        id: draft.id,
        date: draft.localDate,
        action: draft.action,
        authorId: draft.authorId,
        status: draft.status,
      })
      .from(draft)
      .where(and(eq(draft.mosqueId, t.mosqueId), inArray(draft.id, draftIds)))
      .orderBy(asc(draft.localDate));
  const [first] = await read(tx);
  if (!first) return null;
  return {
    key: `event:${tx.event.id}`,
    topic: tx.event.topic,
    permissions: ['timetable:approve'],
    except: first.authorId,
    async compose(now) {
      const days = (await read(now)).filter((d) => d.status === 'submitted');
      const [only] = days;
      if (!only) return { skip: 'already_decided' };
      const base = `${staffOrigin}/sites/${now.mosqueId}`;
      return waitingForYou({
        site: await siteName(now),
        link: days.length === 1 ? `${base}/drafts/${only.id}` : `${base}/timetable`,
        days,
      });
    },
  };
}

/** A second person asked for a correction. Tell the author, if they still have access. */
export async function draftRejected(tx: EventTx, staffOrigin: string): Promise<Plan | null> {
  const { draftId } = Rejected.parse(tx.event.payload);
  const read = async (t: JobTx) =>
    (
      await t.db
        .select({ date: draft.localDate, authorId: draft.authorId })
        .from(draft)
        .where(and(eq(draft.mosqueId, t.mosqueId), eq(draft.id, draftId)))
    )[0];
  const found = await read(tx);
  if (!found) return null;
  return {
    key: `event:${tx.event.id}`,
    topic: tx.event.topic,
    permissions: ['timetable:draft'],
    only: found.authorId,
    compose: async (now) =>
      sentBack({
        site: await siteName(now),
        link: `${staffOrigin}/sites/${now.mosqueId}/drafts/${draftId}`,
        date: found.date,
      }),
  };
}

const LOOK_AHEAD_DAYS = 7;

/** The first day within a week that has no approved, unexpired times. Null when there is none. */
async function firstGap(tx: JobTx) {
  const [place] = await tx.db
    .select({ zone: site.zone })
    .from(site)
    .where(eq(site.mosqueId, tx.mosqueId));
  if (!place) return null;
  const now = tx.now.getTime();
  const today = localDateAt(now, place.zone);
  const rows = await tx.db
    .select({ date: day.localDate, sourceExpiresAt: day.sourceExpiresAt })
    .from(day)
    .where(
      and(
        eq(day.mosqueId, tx.mosqueId),
        isNotNull(day.day),
        gte(day.localDate, today),
        lte(day.localDate, addDays(today, LOOK_AHEAD_DAYS)),
      ),
    );
  // A source that ends during a day leaves the rest of that day without times.
  const covered = new Set(
    rows
      .filter(
        (r) =>
          !r.sourceExpiresAt || r.sourceExpiresAt.getTime() >= endOfLocalDay(r.date, place.zone),
      )
      .map((r) => r.date),
  );
  for (let i = 0; i <= LOOK_AHEAD_DAYS; i++) {
    const date = addDays(today, i);
    if (!covered.has(date))
      return {
        missing: date,
        lastDay: i > 0 ? addDays(date, -1) : null,
        today,
        hour: Number(localClockAt(now, place.zone).slice(0, 2)),
      };
  }
  return null;
}

/**
 * The most likely way for this service to fail is that nobody prepares next week. Each gap is
 * mentioned twice at most: once when it comes within a week, and once the day before.
 */
export async function timetableRunningOut(tx: JobTx, staffOrigin: string): Promise<Plan | null> {
  const gap = await firstGap(tx);
  // Only in the daytime. The next hourly round catches up after the night or an outage.
  if (!gap || gap.hour < 9 || gap.hour >= 18) return null;
  const stage = gap.missing <= addDays(gap.today, 1) ? 'last' : 'first';
  return {
    key: `gap:${gap.missing}:${stage}`,
    topic: 'timetable.running_out',
    permissions: ['timetable:draft', 'timetable:approve', 'site:grants'],
    async compose(now) {
      const still = await firstGap(now);
      if (still?.missing !== gap.missing) return { skip: 'already_filled' };
      return runningOut({
        site: await siteName(now),
        link: `${staffOrigin}/sites/${now.mosqueId}/timetable`,
        lastDay: still.lastDay,
        missing: still.missing,
      });
    },
  };
}
