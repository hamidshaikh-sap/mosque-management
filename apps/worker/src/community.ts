import {
  claimDelivery,
  settleDelivery,
  type EventTx,
  type JobTx,
  type WorkerDatabase,
} from '@mosque/db';
import { occurrence, site } from '@mosque/db/schema/pub';
import { registration, shift } from '@mosque/db/schema/participation';
import { device, moduleState, mosque } from '@mosque/db/schema/registry';
import {
  addDays,
  endOfLocalDay,
  localDateAt,
  offerEndsAt,
  quietUntil,
  type MessageTopic,
} from '@mosque/domain';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Plan } from './deliver.js';
import type { Mailer, SendResult } from './mail.js';
import { gapInShift, personal, type PersonalKind } from './messages.js';
import type { Pusher, PushTarget } from './push.js';

const placeOf = async (tx: JobTx) =>
  (
    await tx.db
      .select({ name: site.name, slug: site.slug, zone: site.zone })
      .from(site)
      .where(eq(site.mosqueId, tx.mosqueId))
  )[0];

const hasEvents = async (tx: JobTx) =>
  (
    await tx.db
      .select({ on: moduleState.enabled })
      .from(moduleState)
      .where(and(eq(moduleState.mosqueId, tx.mosqueId), eq(moduleState.module, 'community')))
  )[0]?.on ?? false;

/** Offers that nobody took in time. Their places go to the next person in the same round. */
export async function lapseOffers(tx: JobTx): Promise<number> {
  const late = await tx.db.execute(sql`
    update participation.registration r set status = 'lapsed', closed_at = ${tx.now}
    from pub.occurrence o
    where o.occurrence_id = r.occurrence_id and not o.cancelled
      and r.mosque_id = ${tx.mosqueId} and r.status = 'offered' and r.offer_ends_at <= ${tx.now}`);
  return late.rowCount ?? 0;
}

/**
 * Offer free places to the first person in the queue whose group fits. A larger group ahead keeps
 * its position. One offer for each transaction, because the count of the date is locked from the
 * moment an offer is written: holding it while waiting for a second person's row could block a
 * cancellation that waits the other way round.
 */
export async function offerNext(tx: JobTx): Promise<boolean> {
  const [next] = await tx.db
    .select({
      id: registration.id,
      startsAt: occurrence.startsAt,
      offerMinutes: occurrence.offerMinutes,
    })
    .from(registration)
    .innerJoin(occurrence, eq(occurrence.occurrenceId, registration.occurrenceId))
    .where(
      and(
        eq(registration.mosqueId, tx.mosqueId),
        eq(registration.status, 'waiting'),
        eq(occurrence.cancelled, false),
        sql`${occurrence.startsAt} > ${tx.now}`,
        sql`${occurrence.taken} + ${registration.seats} <= ${occurrence.capacity}`,
      ),
    )
    .orderBy(asc(registration.joinedAt), asc(registration.id))
    .limit(1);
  if (!next) return false;
  const ends = offerEndsAt(
    tx.now.getTime(),
    next.offerMinutes,
    next.startsAt.getTime(),
    (await placeOf(tx))?.zone,
  );
  await tx.db
    .update(registration)
    .set({ status: 'offered', offerEndsAt: new Date(ends) })
    // Someone who left the queue a moment ago is passed over. The next look finds who follows.
    .where(and(eq(registration.id, next.id), eq(registration.status, 'waiting')));
  return true;
}

interface Due {
  key: string;
  kind: PersonalKind;
  topic: MessageTopic;
  channel: 'email' | 'push';
  personId: string;
  email: string | null;
  stopToken: string;
  /** When the thing itself begins, and when saying it stops being useful. */
  at: Date;
  until: Date;
}
const BATCH = 200;

/**
 * Every personal message that should leave now. It reads the current state each time: the choice
 * of the person, the event or shift as it stands, and whether this message left before. The same
 * question is asked again for one message just before it is sent.
 */
async function due(
  tx: JobTx,
  channels: Due['channel'][],
  only?: { key: string; personId: string },
): Promise<Due[]> {
  const zone = (await placeOf(tx))?.zone;
  if (!zone) return [];
  const { mosqueId, now } = tx;
  const today = localDateAt(now.getTime(), zone);
  const tomorrow = addDays(today, 1);
  const inOneDay = new Date(now.getTime() + 86_400_000);
  const oneDayAgo = new Date(now.getTime() - 86_400_000);
  const { rows } = await tx.db.execute<{
    key: string;
    kind: PersonalKind;
    topic: MessageTopic;
    channel: Due['channel'];
    person_id: string;
    email: string | null;
    stop_token: string;
    at: string;
    until: string;
  }>(sql`
    with found as (
      select 'offer' as kind, 'community' as service, 'bookings' as topic, r.person_id, r.id::text as id, o.starts_at as at, r.offer_ends_at as until
      from participation.registration r join pub.occurrence o on o.occurrence_id = r.occurrence_id
      where o.mosque_id = ${mosqueId} and o.ends_at > ${now} and not o.cancelled and r.status = 'offered'
      union all
      select 'cancelled', 'community', 'bookings', r.person_id, r.id::text, o.starts_at, o.starts_at
      from participation.registration r join pub.occurrence o on o.occurrence_id = r.occurrence_id
      where o.mosque_id = ${mosqueId} and o.ends_at > ${now} and o.cancelled and r.status in ('waiting','offered','booked')
      union all
      -- Whoever booked within the last day still remembers.
      select 'reminder', 'community', 'bookings', r.person_id, r.id::text, o.starts_at, o.starts_at
      from participation.registration r join pub.occurrence o on o.occurrence_id = r.occurrence_id
      where o.mosque_id = ${mosqueId} and o.ends_at > ${now} and not o.cancelled and r.status = 'booked'
        and o.starts_at <= ${inOneDay} and r.joined_at < o.starts_at - interval '1 day'
      union all
      select 'shift_' || h.status, 'community', 'shifts', h.person_id, h.id::text, s.starts_at, s.starts_at
      from participation.helper h join participation.shift s on s.id = h.shift_id
      where s.mosque_id = ${mosqueId} and s.starts_at > ${now} and h.status in ('confirmed','declined','released')
        and h.decided_at > ${oneDayAgo}
      union all
      select 'shift_reminder', 'community', 'shifts', h.person_id, h.id::text, s.starts_at, s.starts_at
      from participation.helper h join participation.shift s on s.id = h.shift_id
      where s.mosque_id = ${mosqueId} and s.starts_at > ${now} and s.starts_at <= ${inOneDay}
        and s.cancelled_at is null and h.status = 'confirmed' and h.decided_at < s.starts_at - interval '1 day'
      union all
      select 'cover', 'community', 'cover', c.person_id, s.id::text || ':' || s.calls, s.starts_at, s.starts_at
      from participation.shift s join registry.consent c on c.topic = 'cover' and c.wanted
      where s.mosque_id = ${mosqueId} and s.starts_at > ${now} and s.cancelled_at is null
        and s.called_at > ${oneDayAgo} and s.confirmed < s.people
        and not exists (select from participation.helper h where h.person_id = c.person_id
          and h.status in ('asked','confirmed') and h.during && tstzrange(s.starts_at, s.ends_at))
      union all
      select case a.status when 'released' then 'appointment_released' else 'appointment_reminder' end,
        'operations', 'bookings', a.person_id, a.id::text, s.starts_at, s.starts_at
      from facilities.appointment a join facilities.slot s on s.id = a.slot_id
      where s.mosque_id = ${mosqueId} and s.starts_at > ${now} and (a.status = 'released'
        or (a.status = 'booked' and s.starts_at <= ${inOneDay} and a.booked_at < s.starts_at - interval '1 day'))
      union all
      select 'correction', 'community', 'corrections', c.person_id, d.local_date || ':' || d.revision,
        ${now}::timestamptz, ${new Date(endOfLocalDay(tomorrow, zone))}::timestamptz
      from pub.day d join registry.consent c on c.topic = 'corrections' and c.wanted
      where d.mosque_id = ${mosqueId} and d.local_date in (${today}, ${tomorrow}) and d.revision > 1
        and d.published_at > ${oneDayAgo}
    ), message as (
      select distinct f.kind || ':' || f.id || ':' || c.channel || ':' || f.person_id as key,
        f.kind, f.topic, c.channel, f.person_id, p.email, c.stop_token, f.at, f.until
      from found f
      join registry.module_state m on m.mosque_id = ${mosqueId} and m.module = f.service and m.enabled
      join registry.consent c on c.person_id = f.person_id and c.topic = f.topic and c.wanted
        and c.org_id = ${tx.orgId}
      left join identity.person p on p.id = f.person_id and p.disabled_at is null
      where f.until > ${now} ${only ? sql`and f.person_id = ${only.personId}` : sql``}
        and case c.channel when 'email' then p.email is not null
          else exists (select from identity.device d where d.person_id = f.person_id) end
    )
    select m.* from message m
    where ${inArray(sql`m.channel`, channels)} ${only ? sql`and m.key = ${only.key}` : sql``}
      and not exists (
        select from ops.delivery d where d.mosque_id = ${mosqueId} and d.dedupe_key = m.key
          -- Try a refusal that may pass again, and look into a try that never reported back.
          and not (d.updated_at < ${new Date(now.getTime() - 5 * 60_000)}
            and (d.status = 'sending' or (d.status = 'failed' and d.reason = 'temporary'))))
    order by m.until, m.key limit ${BATCH}`);
  return rows.map((r) => ({
    key: r.key,
    kind: r.kind,
    topic: r.topic,
    channel: r.channel,
    personId: r.person_id,
    email: r.email,
    stopToken: r.stop_token,
    at: new Date(r.at),
    until: new Date(r.until),
  }));
}

export interface RoundParts {
  database: WorkerDatabase;
  mailer: Mailer;
  pusher: Pusher | null;
  publicOrigin: string;
  settled: (topic: string, outcome: string) => void;
}

/** One minute's work at one mosque. Stopping half-way is safe: the next round reads what is left. */
export async function communityRound(
  parts: RoundParts,
  at: { orgId: string; mosqueId: string },
): Promise<Record<string, number>> {
  const { database, mailer, pusher, publicOrigin } = parts;
  const door = <T>(fn: (tx: JobTx) => Promise<T>) => database.withRound(at, fn);
  const events = await door(hasEvents);
  const lapsed = events ? await door(lapseOffers) : 0;
  let offered = 0;
  while (events && offered < BATCH && (await door(offerNext))) offered += 1;

  const channels: Due['channel'][] = pusher ? ['email', 'push'] : ['email'];
  const waiting = await door(async (tx) => {
    if (quietUntil(tx.now.getTime(), (await placeOf(tx))?.zone) !== null) return [];
    return due(tx, channels);
  });
  const tally: Record<string, number> = { lapsed, offered };
  for (const { key, personId } of waiting) {
    const ready = await door(async (tx) => {
      // A choice, a cancellation or the clock can change between one message and the next.
      const place = await placeOf(tx);
      if (!place || quietUntil(tx.now.getTime(), place.zone) !== null) return null;
      const [now] = await due(tx, channels, { key, personId });
      if (!now || !(await claimDelivery(tx, now, null))) return null;
      const targets =
        now.channel === 'push'
          ? await tx.db.select().from(device).where(eq(device.personId, personId))
          : [];
      const seconds = (now.until.getTime() - tx.now.getTime()) / 1000;
      return { now, targets, seconds, words: personal(now, place, publicOrigin) };
    });
    if (!ready) continue;
    const { now, targets, seconds, words } = ready;
    const result =
      now.channel === 'email'
        ? await mailer.send(
            { to: now.email ?? '', ...words, stopLink: `${publicOrigin}/stop/${now.stopToken}` },
            key,
          )
        : await pushToAll(pusher, targets, words.subject, seconds, (endpoint) =>
            door(async (tx) => {
              await tx.db.delete(device).where(eq(device.endpoint, endpoint));
            }),
          );
    await door((tx) =>
      settleDelivery(
        tx,
        key,
        result === 'sent' || result === 'unknown'
          ? { status: result, reason: result === 'sent' ? null : 'no_answer' }
          : { status: 'failed', reason: result },
      ),
    );
    parts.settled(now.topic, result);
    if (result !== 'temporary') tally[result] = (tally[result] ?? 0) + 1;
  }
  return tally;
}

/** One message to every browser of one person. It counts as sent when one of them took it. */
async function pushToAll(
  pusher: Pusher | null,
  targets: PushTarget[],
  title: string,
  seconds: number,
  forget: (endpoint: string) => Promise<void>,
): Promise<SendResult> {
  const results = new Set<SendResult>();
  for (const target of targets) {
    const result = (await pusher?.send(target, { title, path: '/account' }, seconds)) ?? 'refused';
    if (result === 'gone') await forget(target.endpoint);
    else results.add(result);
  }
  return (['sent', 'unknown', 'temporary'] as const).find((r) => results.has(r)) ?? 'refused';
}

const Gap = z.object({ shiftId: z.uuid() });
/** Someone stepped back. The coordinator learns that there is a gap, and not who left. */
export async function shiftGap(tx: EventTx, staffOrigin: string): Promise<Plan | null> {
  const { shiftId } = Gap.parse(tx.event.payload);
  return Promise.resolve({
    key: `event:${tx.event.id}`,
    topic: tx.event.topic,
    permissions: ['shifts:manage'],
    async compose(now) {
      const [open] = await now.db
        .select({ startsAt: shift.startsAt, name: mosque.name })
        .from(shift)
        .innerJoin(mosque, eq(mosque.id, shift.mosqueId))
        .where(
          and(
            eq(shift.id, shiftId),
            eq(shift.mosqueId, now.mosqueId),
            sql`${shift.cancelledAt} is null and ${shift.confirmed} < ${shift.people} and ${shift.startsAt} > ${now.now}`,
          ),
        );
      if (!open) return { skip: 'already_filled' };
      return gapInShift({
        site: open.name,
        at: open.startsAt,
        zone: (await placeOf(now))?.zone,
        link: `${staffOrigin}/sites/${now.mosqueId}/shifts`,
      });
    },
  });
}
