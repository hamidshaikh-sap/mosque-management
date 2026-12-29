import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { Database, WorkerDatabase, type Tx } from '../src/index.js';
import { occurrence } from '../src/schema/pub.js';
import { helper, registration, shift } from '../src/schema/participation.js';
import { consent, person } from '../src/schema/registry.js';
import {
  atSite,
  createTestDatabase,
  enableModule,
  IDS,
  insertEvent,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertSession,
  insertShift,
  siteOf,
  type TestDatabase,
} from '../src/testing.js';

let t: TestDatabase;
let db: Database;
let worker: WorkerDatabase;
const NOW = new Date('2027-07-05T12:00:00+01:00');
let people: { author: string; approver: string };
const id: Record<string, string> = {};
const visitor = (host: 'staff' | 'public', token: string) => ({ token, host });
const staff = visitor('staff', 'coordinator');
const member = (n: number | string) => visitor('public', `member-${n}`);

/** What the database said no to: its own name for the rule. */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => 'allowed',
    (e: Error & { cause?: { constraint?: string; code?: string } }) =>
      e.cause?.constraint ?? e.cause?.code ?? e.message,
  );
const book = (who: number | string, date: string, seats = 1, at = NOW) =>
  db.withSelf(member(who), IDS.a1, 'community', async (tx) => {
    const [row] = await tx.db
      .insert(registration)
      .values({
        orgId: tx.orgId,
        mosqueId: tx.mosqueId,
        occurrenceId: date,
        personId: tx.actor.personId,
        seats,
        status: 'booked',
        joinedAt: at,
        until: at,
      })
      .returning();
    return row;
  });
const counts = async (date: string) =>
  (
    await db.publicRead((tx) =>
      tx
        .select({ taken: occurrence.taken, waiting: occurrence.waiting })
        .from(occurrence)
        .where(eq(occurrence.occurrenceId, date)),
    )
  )[0];
const job = <T>(fn: (tx: Tx) => Promise<T>) => worker.withRound(siteOf('a1'), (tx) => fn(tx.db));

beforeAll(async () => {
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  people = {
    author: await insertPerson(t.admin, 'author', 'Ada Author'),
    approver: await insertPerson(t.admin, 'approver', 'Ali Approver'),
  };
  const until = new Date('2027-09-01T00:00:00Z');
  id.coordinator = await insertPerson(t.admin, 'coordinator', 'Cala Coordinator');
  await insertGrant(t.admin, id.coordinator, 'coordinator', siteOf('a1'), until, NOW);
  await insertGrant(t.admin, id.coordinator, 'content_editor', siteOf('a1'), until, NOW);
  await insertSession(t.admin, id.coordinator, 'coordinator', { at: NOW });
  for (let n = 0; n < 50; n++) {
    id[n] = await insertPerson(t.admin, `member-${n}`, `Member ${n}`);
    await insertSession(t.admin, id[n] ?? '', `member-${n}`, { host: 'public', at: NOW });
  }
  await enableModule(t.admin, 'a1', 'community', people.approver);
  const now = () => NOW;
  db = new Database({
    url: t.url('mosque_api'),
    publicUrl: t.url('mosque_public'),
    now,
    poolSize: 25,
  });
  worker = new WorkerDatabase({ url: t.url('mosque_worker'), now });
});
afterAll(async () => {
  await worker.close();
  await db.close();
  await t.drop();
});
const event = async (o: Parameters<typeof insertEvent>[2]) =>
  (await insertEvent(t.admin, 'a1', o, people))[0] ?? '';

describe('an event', () => {
  it('is public only at a site that switched the service on', async () => {
    const here = await event({ startDate: '2027-07-20' });
    const [elsewhere] = await insertEvent(t.admin, 'b1', { startDate: '2027-07-20' }, people);
    const seen = await db.publicRead((tx) =>
      tx.select({ id: occurrence.occurrenceId }).from(occurrence),
    );
    expect(seen.map((o) => o.id)).toContain(here);
    expect(seen.map((o) => o.id)).not.toContain(elsewhere);
  });
  it('cannot change after approval, and is never deleted', async () => {
    await event({ startDate: '2027-07-20', title: 'Fixed' });
    for (const change of [
      `update content.event set capacity = 500`,
      `update content.event set status = 'draft', approved_by = null, approved_at = null`,
      `delete from content.event`,
      `delete from content.occurrence`,
      `update content.occurrence set starts_at = starts_at - interval '1 hour'`,
    ])
      await expect(t.admin.query(change)).rejects.toMatchObject({ code: '23001' });
  });
  it('is not approved by one of its writers', async () => {
    await expect(
      insertEvent(
        t.admin,
        'a1',
        { startDate: '2027-07-21' },
        { author: people.author, approver: people.author },
      ),
    ).rejects.toMatchObject({ constraint: 'event_two_people' });
  });
});

describe('the last place', () => {
  it('goes to one of fifty people who ask at the same moment', async () => {
    const date = await event({ startDate: '2027-07-22', capacity: 1 });
    const rows = await Promise.all(Array.from({ length: 50 }, (_, n) => book(n, date)));
    expect(rows.filter((r) => r?.status === 'booked')).toHaveLength(1);
    expect(rows.filter((r) => r?.status === 'waiting')).toHaveLength(49);
    expect(await counts(date)).toEqual({ taken: 1, waiting: 49 });
  });
  it('is not given to a newcomer while others wait', async () => {
    const date = await event({ startDate: '2027-07-23', capacity: 2 });
    await book(1, date, 2);
    await book(2, date);
    await db.withSelf(member(1), IDS.a1, 'community', (tx) =>
      tx.db.update(registration).set({ status: 'cancelled', closedAt: NOW }),
    );
    expect(await counts(date)).toEqual({ taken: 0, waiting: 1 });
    expect((await book(3, date))?.status).toBe('waiting');
  });
  it('is never promised twice, even by a mistake in the worker', async () => {
    const date = await event({ startDate: '2027-07-24', capacity: 1 });
    await book(1, date);
    await book(2, date);
    const offer = job((tx) =>
      tx
        .update(registration)
        .set({ status: 'offered', offerEndsAt: NOW })
        .where(and(eq(registration.occurrenceId, date), eq(registration.status, 'waiting'))),
    );
    expect(await refusal(offer)).toBe('occurrence_places');
  });
  it('gives one person one booking for a date', async () => {
    const date = await event({ startDate: '2027-07-25' });
    await book(1, date);
    expect(await refusal(book(1, date))).toBe('registration_once');
    expect(await counts(date)).toEqual({ taken: 1, waiting: 0 });
  });
  it('refuses a date that started, was cancelled, needs no booking, or a group that is too large', async () => {
    const started = await event({ startDate: '2027-07-04' });
    const open = await event({ startDate: '2027-07-26', capacity: null });
    const cancelled = await event({ startDate: '2027-07-26' });
    await atSite(t.admin, 'a1', (c) =>
      c.query(
        `update content.occurrence set cancelled_at = now(), cancelled_by = $2 where id = $1`,
        [cancelled, people.approver],
      ),
    );
    const small = await event({ startDate: '2027-07-26', maxSeats: 2 });
    expect(await refusal(book(1, started))).toBe('booking_started');
    expect(await refusal(book(1, open))).toBe('booking_not_needed');
    expect(await refusal(book(1, cancelled))).toBe('booking_cancelled');
    expect(await refusal(book(1, small, 3))).toBe('booking_seats');
  });
});

describe('who sees a booking', () => {
  let date: string;
  beforeAll(async () => {
    date = await event({ startDate: '2027-07-27' });
    await book(5, date);
    await book(6, date);
  });
  it('shows a member their own and no other', async () => {
    const mine = await db.withSelf(member(5), IDS.a1, 'community', (tx) =>
      tx.db.select().from(registration).where(eq(registration.occurrenceId, date)),
    );
    expect(mine.map((r) => r.personId)).toEqual([id[5]]);
    const account = await db.withPerson(member(6), ({ db: tx }) =>
      tx
        .select({ who: registration.personId, on: occurrence.localDate })
        .from(registration)
        .innerJoin(occurrence, eq(occurrence.occurrenceId, registration.occurrenceId)),
    );
    expect(new Set(account.map((r) => r.who))).toEqual(new Set([id[6]]));
    expect(account.map((r) => r.on)).toContain('2027-07-27');
  });
  it('does not let a member cancel for another person, book for them, or take an offer they were not made', async () => {
    const touched = await db.withSelf(member(5), IDS.a1, 'community', (tx) =>
      tx.db
        .update(registration)
        .set({ status: 'cancelled', closedAt: NOW })
        .where(eq(registration.personId, id[6] ?? '')),
    );
    expect(touched.rowCount).toBe(0);
    const forSomeoneElse = db.withSelf(member(5), IDS.a1, 'community', (tx) =>
      tx.db.insert(registration).values({
        ...siteOf('a1'),
        occurrenceId: date,
        personId: id[7],
        seats: 1,
        status: 'booked',
        joinedAt: NOW,
        until: NOW,
      }),
    );
    expect(await refusal(forSomeoneElse)).toBe('42501');
    const full = await event({ startDate: '2027-07-27', capacity: 1 });
    await book(8, full);
    await book(9, full);
    const jump = db.withSelf(member(9), IDS.a1, 'community', (tx) =>
      tx.db
        .update(registration)
        .set({ status: 'booked' })
        .where(eq(registration.occurrenceId, full)),
    );
    expect(await refusal(jump)).toBe('23001');
  });
  it('opens the list of people to booking work only', async () => {
    const read = (permission: 'participation:manage' | 'shifts:manage' | 'content:draft') =>
      db.withSite(staff, IDS.a1, permission, async (tx) => ({
        bookings: (
          await tx.db.select().from(registration).where(eq(registration.occurrenceId, date))
        ).length,
        names: (
          await tx.db
            .select()
            .from(person)
            .where(eq(person.id, id[5] ?? ''))
        ).length,
      }));
    expect(await read('participation:manage')).toEqual({ bookings: 2, names: 1 });
    expect(await read('shifts:manage')).toEqual({ bookings: 0, names: 0 });
    expect(await read('content:draft')).toEqual({ bookings: 0, names: 0 });
  });
  it('keeps names given at the counter from the worker', async () => {
    const names = job((tx) => tx.execute(sql`select guest_name from participation.registration`));
    expect(await refusal(names)).toBe('42501');
  });
});

describe('shifts', () => {
  const ask = (who: number, shiftId: string, mosqueId: string = IDS.a1) =>
    db.withSelf(member(who), mosqueId, 'community', (tx) =>
      tx.db.insert(helper).values({
        orgId: tx.orgId,
        mosqueId: tx.mosqueId,
        shiftId,
        personId: tx.actor.personId,
        during: 'empty',
        status: 'confirmed',
        askedAt: NOW,
      }),
    );
  const times = (from: string, to: string) => ({
    startsAt: `2027-07-30T${from}:00+01:00`,
    endsAt: `2027-07-30T${to}:00+01:00`,
  });
  const decide = (status: 'confirmed' | 'declined', who: number, shiftId: string) =>
    db.withSite(staff, IDS.a1, 'shifts:manage', (tx) =>
      tx.db
        .update(helper)
        .set({ status, decidedAt: NOW, decidedBy: tx.actor.personId })
        .where(and(eq(helper.shiftId, shiftId), eq(helper.personId, id[who] ?? ''))),
    );
  const add = (o: Parameters<typeof insertShift>[2], site: 'a1' | 'b1' = 'a1') =>
    insertShift(t.admin, site, o, id.coordinator ?? '');

  it('do not overlap for one person, not even at two mosques', async () => {
    await enableModule(t.admin, 'b1', 'community', people.approver);
    const first = await add(times('12:00', '14:00'));
    const overlapping = await add(times('13:59', '16:00'));
    const next = await add(times('14:00', '16:00'));
    // The first, the overlapping and this one all overlap each other, so only one of them can win.
    const elsewhere = await add(times('12:30', '14:30'), 'b1');
    await ask(1, first);
    expect(await refusal(ask(1, overlapping))).toBe('helper_overlap');
    expect(await refusal(ask(1, elsewhere, IDS.b1))).toBe('helper_overlap');
    expect(await refusal(ask(1, next))).toBe('allowed');
    for (const who of [2, 8, 9, 10, 11]) {
      const answers = await Promise.all([
        refusal(ask(who, first)),
        refusal(ask(who, overlapping)),
        refusal(ask(who, elsewhere, IDS.b1)),
      ]);
      expect(answers.sort()).toEqual(['allowed', 'helper_overlap', 'helper_overlap']);
    }
  });
  it('are confirmed by the coordinator, and never beyond the people needed', async () => {
    const one = await add({ ...times('17:00', '18:00'), people: 1 });
    await ask(3, one);
    await ask(4, one);
    const asked = await db.withSelf(member(3), IDS.a1, 'community', (tx) =>
      tx.db.select({ status: helper.status }).from(helper).where(eq(helper.shiftId, one)),
    );
    expect(asked).toEqual([{ status: 'asked' }]);
    const alone = db.withSelf(member(3), IDS.a1, 'community', (tx) =>
      tx.db.update(helper).set({ status: 'confirmed' }).where(eq(helper.shiftId, one)),
    );
    expect(await refusal(alone)).toBe('42501');
    await decide('confirmed', 3, one);
    expect(await refusal(decide('confirmed', 4, one))).toBe('shift_people');
    await db.withSelf(member(3), IDS.a1, 'community', (tx) =>
      tx.db.update(helper).set({ status: 'withdrawn' }).where(eq(helper.shiftId, one)),
    );
    expect(await refusal(decide('confirmed', 4, one))).toBe('allowed');
    const [now] = await db.withSelf(member(5), IDS.a1, 'community', (tx) =>
      tx.db.select({ confirmed: shift.confirmed }).from(shift).where(eq(shift.id, one)),
    );
    expect(now).toEqual({ confirmed: 1 });
  });
  it('do not show helpers to one another', async () => {
    const one = await add(times('19:00', '20:00'));
    await ask(6, one);
    await ask(7, one);
    const seen = await db.withSelf(member(6), IDS.a1, 'community', (tx) =>
      tx.db.select({ who: helper.personId }).from(helper).where(eq(helper.shiftId, one)),
    );
    expect(seen).toEqual([{ who: id[6] }]);
  });
  it('take nobody after they were cancelled or began', async () => {
    const past = await add({
      startsAt: '2027-07-05T11:00:00+01:00',
      endsAt: '2027-07-05T14:00:00+01:00',
    });
    expect(await refusal(ask(8, past))).toBe('shift_closed');
  });
});

describe('message choices', () => {
  const choose = (who: number, orgId: string, topic: 'bookings' | 'cover', stopToken: string) =>
    db.withPerson(member(who), ({ db: tx, actor }) =>
      tx.insert(consent).values({
        orgId,
        personId: actor.personId,
        topic,
        channel: 'email',
        wanted: true,
        source: 'settings',
        changedAt: NOW,
        stopToken,
      }),
    );
  beforeAll(async () => {
    await choose(10, IDS.orgA, 'bookings', 'stop-a');
    await choose(10, IDS.orgB, 'bookings', 'stop-b');
    await choose(11, IDS.orgA, 'cover', 'stop-c');
  });
  it('belong to the person, not to staff', async () => {
    const own = await db.withPerson(member(10), ({ db: tx }) => tx.select().from(consent));
    expect(own).toHaveLength(2);
    const byStaff = await db.withSite(staff, IDS.a1, 'participation:manage', (tx) =>
      tx.db.select().from(consent),
    );
    expect(byStaff).toEqual([]);
  });
  it('open an address to the worker at that operator only, and only while they stand', async () => {
    const addresses = (site: 'a1' | 'b1') =>
      worker.withRound(siteOf(site), async ({ db: tx }) =>
        (await tx.select({ id: person.id }).from(person)).map((p) => p.id),
      );
    expect(await addresses('a1')).toEqual(expect.arrayContaining([id[10], id[11]]));
    expect(await addresses('b1')).toEqual([id[10]]);
    await db.withStopLink('stop-b', ({ db: tx }) =>
      tx.update(consent).set({ wanted: false, source: 'link', changedAt: NOW }),
    );
    expect(await addresses('b1')).toEqual([]);
    expect(await addresses('a1')).toContain(id[10]);
  });
  it('can only be ended by the link in a message, one at a time', async () => {
    const seen = await db.withStopLink('stop-a', ({ db: tx }) => tx.select().from(consent));
    expect(seen.map((c) => c.orgId)).toEqual([IDS.orgA]);
    const on = db.withStopLink('stop-b', ({ db: tx }) =>
      tx.update(consent).set({ wanted: true, source: 'link', changedAt: NOW }),
    );
    expect(await refusal(on)).toBe('42501');
    expect(await db.withStopLink('unknown', ({ db: tx }) => tx.select().from(consent))).toEqual([]);
  });
});

describe('after ninety days', () => {
  it('removes who took part and keeps the totals', async () => {
    const [date = ''] = await insertEvent(t.admin, 'a1', { startDate: '2020-01-10' }, people);
    const early = new Date('2020-01-01T12:00:00Z');
    await atSite(t.admin, 'a1', async (c) => {
      await c.query(
        `insert into participation.registration (org_id, mosque_id, occurrence_id, guest_name, seats, status, joined_at, until, helped_by)
         values ($1,$2,$3,'Example Guest',3,'booked',$4,$4,$5)`,
        [IDS.orgA, IDS.a1, date, early, id.coordinator],
      );
    });
    const removed = await worker.cleanUp();
    expect(removed).toMatchObject({ bookings: 1 });
    const { rows } = await t.admin.query(
      `select taken, (select count(*)::int from participation.registration where occurrence_id = $1) as people
         from pub.occurrence where occurrence_id = $1`,
      [date],
    );
    expect(rows).toEqual([{ taken: 3, people: 0 }]);
    const recent = await t.admin.query(`select from participation.registration`);
    expect(recent.rowCount).toBeGreaterThan(50);
  });
});
