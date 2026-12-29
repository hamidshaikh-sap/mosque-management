import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database, WorkerDatabase, type SiteTx } from '../src/index.js';
import {
  appointment,
  closure,
  issue,
  item,
  loan,
  reservation,
  room,
  slot,
} from '../src/schema/facilities.js';
import { person } from '../src/schema/registry.js';
import {
  createTestDatabase,
  enableModule,
  IDS,
  insertGrant,
  insertItem,
  insertNetwork,
  insertPerson,
  insertRoom,
  insertSession,
  insertSlot,
  siteOf,
  type TestDatabase,
} from '../src/testing.js';

let t: TestDatabase;
let db: Database;
let worker: WorkerDatabase;
const NOW = new Date('2027-07-05T12:00:00+01:00');
const id: Record<string, string> = {};
const cred = (token: string) =>
  ({ token, host: token.startsWith('member') ? 'public' : 'staff' }) as const;

/** What the database said no to: its own name for the rule. */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => 'allowed',
    (e: Error & { cause?: { constraint?: string; code?: string } }) =>
      e.cause?.constraint ?? e.cause?.code ?? e.message,
  );
const as = <T>(
  who: string,
  permission: Parameters<Database['withSite']>[2],
  fn: (tx: SiteTx) => Promise<T>,
) => db.withSite(cred(who), IDS.a1, permission, fn, 'operations');
const own = <T>(who: string, fn: (tx: SiteTx) => Promise<T>) =>
  db.withSelf(cred(who), IDS.a1, 'operations', fn);
const time = (clock: string) => new Date(`2027-07-30T${clock}:00+01:00`);

beforeAll(async () => {
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  for (const [token, role] of [
    ['coordinator', 'coordinator'],
    ['caretaker', 'caretaker'],
    ['admin', 'site_admin'],
    ['editor', 'content_editor'],
  ] as const) {
    id[token] = await insertPerson(t.admin, token, `Person ${token}`);
    await insertGrant(t.admin, id[token], role, siteOf('a1'), new Date('2027-09-01'), NOW);
    await insertSession(t.admin, id[token], token, { at: NOW, host: 'staff' });
  }
  for (let n = 1; n <= 12; n += 1) {
    const who = `member-${n}`;
    id[who] = await insertPerson(t.admin, who, `Person ${who}`);
    await insertSession(t.admin, id[who], who, { at: NOW, host: 'public' });
  }
  for (const site of ['a1', 'b1'] as const)
    await enableModule(t.admin, site, 'operations', id.admin ?? '');
  db = new Database({
    url: t.url('mosque_api'),
    publicUrl: t.url('mosque_public'),
    now: () => NOW,
    poolSize: 12,
  });
  worker = new WorkerDatabase({ url: t.url('mosque_worker'), now: () => NOW });
});
afterAll(async () => {
  await db.close();
  await worker.close();
  await t.drop();
});

describe('a room', () => {
  const ask = (roomId: string, from: string, to: string, who = 'coordinator') =>
    as(who, 'facilities:use', async (tx) => {
      const [row] = await tx.db
        .insert(reservation)
        .values({
          orgId: tx.orgId,
          mosqueId: tx.mosqueId,
          roomId,
          purpose: 'Example meeting',
          startsAt: time(from),
          endsAt: time(to),
          status: 'asked',
          askedBy: tx.actor.personId,
          askedAt: NOW,
        })
        .returning();
      return row?.id ?? '';
    });
  const decide = (
    who: string,
    permission: 'facilities:use' | 'facilities:manage',
    booking: string,
    status: 'approved' | 'declined' | 'cancelled',
  ) =>
    as(who, permission, async (tx) => {
      const { rowCount } = await tx.db
        .update(reservation)
        .set({ status, decidedBy: tx.actor.personId, decidedAt: NOW })
        .where(eq(reservation.id, booking));
      return rowCount;
    });
  const close = (roomId: string, during: string) =>
    as('caretaker', 'facilities:manage', async (tx) => {
      const [row] = await tx.db
        .insert(closure)
        .values({
          orgId: tx.orgId,
          mosqueId: tx.mosqueId,
          roomId,
          during,
          reason: 'Example works',
          createdBy: tx.actor.personId,
          createdAt: NOW,
        })
        .returning();
      return row?.id ?? '';
    });

  it('is never booked twice for the same time, and bookings may touch (O01)', async () => {
    const hall = await insertRoom(t.admin, 'a1', 'Main hall');
    const other = await insertRoom(t.admin, 'a1', 'Side room');
    const first = await ask(hall, '10:00', '12:00');
    expect(await refusal(ask(hall, '11:59', '13:00'))).toBe('room_taken');
    expect(await refusal(ask(hall, '09:00', '18:00'))).toBe('room_taken');
    expect(await refusal(ask(hall, '12:00', '13:00'))).toBe('allowed');
    expect(await refusal(ask(hall, '09:00', '10:00'))).toBe('allowed');
    expect(await refusal(ask(other, '10:00', '12:00'))).toBe('allowed');
    // A request that was declined holds nothing, and stays declined.
    await decide('caretaker', 'facilities:manage', first, 'declined');
    expect(await refusal(decide('caretaker', 'facilities:manage', first, 'approved'))).toBe(
      '23001',
    );
    expect(await refusal(ask(hall, '10:00', '12:00'))).toBe('allowed');
  });

  it('is never approved by the request itself', async () => {
    const roomId = await insertRoom(t.admin, 'a1', 'Prayer room');
    const made = await as('caretaker', 'facilities:use', (tx) =>
      tx.db
        .insert(reservation)
        .values({
          orgId: tx.orgId,
          mosqueId: tx.mosqueId,
          roomId,
          purpose: 'Example meeting',
          startsAt: time('10:00'),
          endsAt: time('11:00'),
          status: 'approved',
          askedBy: tx.actor.personId,
          askedAt: NOW,
          decidedBy: tx.actor.personId,
          decidedAt: NOW,
        })
        .returning({ status: reservation.status }),
    ).catch(() => 'refused');
    expect(made).not.toEqual([{ status: 'approved' }]);
  });

  it('goes to one of many who ask at the same moment', async () => {
    for (const name of ['A', 'B', 'C']) {
      const roomId = await insertRoom(t.admin, 'a1', `Busy room ${name}`);
      const answers = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          refusal(ask(roomId, `1${i % 2}:00`, '15:00', i % 3 ? 'coordinator' : 'caretaker')),
        ),
      );
      expect(answers.filter((a) => a === 'allowed')).toHaveLength(1);
      expect(answers.filter((a) => a === 'room_taken')).toHaveLength(11);
    }
  });

  it('is decided by the caretaker, and cancelled by whoever asked', async () => {
    const roomId = await insertRoom(t.admin, 'a1', 'Meeting room');
    const booking = await ask(roomId, '10:00', '11:00');
    expect(await refusal(decide('coordinator', 'facilities:use', booking, 'approved'))).toBe(
      '42501',
    );
    expect(await decide('caretaker', 'facilities:use', booking, 'cancelled')).toBe(0);
    expect(await decide('caretaker', 'facilities:manage', booking, 'approved')).toBe(1);
    expect(await refusal(decide('caretaker', 'facilities:manage', booking, 'declined'))).toBe(
      '23001',
    );
    expect(await decide('coordinator', 'facilities:use', booking, 'cancelled')).toBe(1);
    expect(await refusal(ask(roomId, '10:00', '11:00'))).toBe('allowed');
  });

  it('that is closed takes no booking, keeps those it had, and opens again (O03)', async () => {
    const roomId = await insertRoom(t.admin, 'a1', 'Kitchen');
    const early = await ask(roomId, '09:00', '10:00');
    const inside = await ask(roomId, '10:30', '11:00');
    const shut = await close(roomId, '[2027-07-30T10:00+01:00,)');
    expect(await refusal(ask(roomId, '23:00', '23:30'))).toBe('room_closed');
    expect(await refusal(ask(roomId, '08:00', '09:00'))).toBe('allowed');
    expect(await refusal(decide('caretaker', 'facilities:manage', inside, 'approved'))).toBe(
      'room_closed',
    );
    expect(await decide('caretaker', 'facilities:manage', early, 'approved')).toBe(1);
    const end = (during: string) =>
      as('caretaker', 'facilities:manage', (tx) =>
        tx.db
          .update(closure)
          .set({ during, endedBy: tx.actor.personId, endedAt: NOW })
          .where(eq(closure.id, shut)),
      );
    expect(await refusal(end('[2027-07-30T09:00+01:00,2027-07-30T10:15+01:00)'))).toBe('23001');
    expect(await refusal(end('[2027-07-30T10:00+01:00,2027-07-30T10:15+01:00)'))).toBe('allowed');
    expect(await refusal(end('empty'))).toBe('23001');
    expect(await refusal(ask(roomId, '23:00', '23:30'))).toBe('allowed');
    expect(await decide('caretaker', 'facilities:manage', inside, 'approved')).toBe(1);
    expect(await refusal(close(roomId, 'empty'))).toBe('closure_start');
  });

  it('that is no longer used cannot be booked, and only the caretaker changes rooms', async () => {
    const roomId = await insertRoom(t.admin, 'a1', 'Old annexe');
    const retire = (who: string, permission: 'facilities:use' | 'facilities:manage') =>
      as(who, permission, async (tx) => {
        const { rowCount } = await tx.db
          .update(room)
          .set({ inUse: false })
          .where(eq(room.id, roomId));
        return rowCount;
      });
    expect(await retire('coordinator', 'facilities:use')).toBe(0);
    expect(await retire('caretaker', 'facilities:manage')).toBe(1);
    expect(await refusal(ask(roomId, '10:00', '11:00'))).toBe('room_not_in_use');
  });
});

describe('equipment', () => {
  const lend = (itemId: string, borrower: string) =>
    as('coordinator', 'facilities:use', async (tx) => {
      const [row] = await tx.db
        .insert(loan)
        .values({
          orgId: tx.orgId,
          mosqueId: tx.mosqueId,
          itemId,
          borrower,
          dueOn: '2027-07-12',
          lentBy: tx.actor.personId,
          lentAt: NOW,
        })
        .returning();
      return row?.id ?? '';
    });
  const giveBack = (loanId: string) =>
    as('caretaker', 'facilities:use', (tx) =>
      tx.db
        .update(loan)
        .set({ returnedTo: tx.actor.personId, returnedAt: NOW })
        .where(eq(loan.id, loanId)),
    );

  it('is with one person at a time (O02)', async () => {
    const itemId = await insertItem(t.admin, 'a1', 'Projector');
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) => refusal(lend(itemId, `Borrower ${i}`))),
    );
    expect(answers.filter((a) => a === 'allowed')).toHaveLength(1);
    expect(answers.filter((a) => a === 'loan_once')).toHaveLength(7);
    const [open] = await as('coordinator', 'facilities:use', (tx) =>
      tx.db
        .select()
        .from(loan)
        .where(and(eq(loan.itemId, itemId), sql`${loan.returnedAt} is null`)),
    );
    await giveBack(open?.id ?? '');
    expect(await refusal(giveBack(open?.id ?? ''))).toBe('23001');
    expect(await refusal(lend(itemId, 'Next person'))).toBe('allowed');
  });

  it('shows who has it only to the people who lend', async () => {
    const itemId = await insertItem(t.admin, 'a1', 'Speaker');
    await lend(itemId, 'A private name');
    for (const [who, permission] of [
      ['admin', 'reports:read'],
      ['caretaker', 'facilities:manage'],
    ] as const)
      expect(await as(who, permission, (tx) => tx.db.select().from(loan))).toEqual([]);
  });

  it('that is no longer used is not lent', async () => {
    const itemId = await insertItem(t.admin, 'a1', 'Broken urn');
    await as('caretaker', 'facilities:manage', (tx) =>
      tx.db.update(item).set({ inUse: false }).where(eq(item.id, itemId)),
    );
    expect(await refusal(lend(itemId, 'Anyone'))).toBe('item_not_in_use');
  });
});

describe('a repair', () => {
  it('is reported by anyone who uses the rooms, then assigned and closed by the caretaker', async () => {
    const [made] = await as('coordinator', 'facilities:use', (tx) =>
      tx.db
        .insert(issue)
        .values({
          orgId: tx.orgId,
          mosqueId: tx.mosqueId,
          title: 'Example leak',
          danger: true,
          barrier: false,
          reportedBy: tx.actor.personId,
          reportedAt: NOW,
        })
        .returning(),
    );
    const change = (
      who: string,
      permission: 'facilities:use' | 'facilities:manage',
      set: Partial<typeof issue.$inferInsert>,
    ) =>
      as(who, permission, async (tx) => {
        const { rowCount } = await tx.db
          .update(issue)
          .set(set)
          .where(eq(issue.id, made?.id ?? ''));
        return rowCount;
      });
    const assigned = { status: 'assigned', assignedTo: 'Example Plumbers' } as const;
    expect(await change('coordinator', 'facilities:use', assigned)).toBe(0);
    expect(await refusal(change('caretaker', 'facilities:manage', { status: 'assigned' }))).toBe(
      'issue_assigned',
    );
    expect(await change('caretaker', 'facilities:manage', assigned)).toBe(1);
    expect(await refusal(change('caretaker', 'facilities:manage', { status: 'closed' }))).toBe(
      'issue_closed',
    );
    const closed = {
      status: 'closed',
      outcome: 'New washer',
      closedAt: NOW,
      closedBy: id.caretaker ?? '',
    } as const;
    expect(await change('caretaker', 'facilities:manage', closed)).toBe(1);
    expect(await refusal(change('caretaker', 'facilities:manage', assigned))).toBe('23001');
  });
});

describe('an appointment', () => {
  const offer = (
    from: string,
    to: string,
    kind: 'nikah' | 'imam' | 'visit' = 'imam',
    site: 'a1' | 'b1' = 'a1',
  ) =>
    insertSlot(
      t.admin,
      site,
      { kind, startsAt: time(from).toISOString(), endsAt: time(to).toISOString() },
      id.coordinator ?? '',
    );
  const take = (n: number, slotId: string) =>
    own(`member-${n}`, async (tx) => {
      const [row] = await tx.db
        .insert(appointment)
        .values({
          orgId: tx.orgId,
          mosqueId: tx.mosqueId,
          slotId,
          personId: tx.actor.personId,
          people: 1,
          status: 'booked',
          bookedAt: NOW,
          until: NOW,
        })
        .returning();
      return row?.id ?? '';
    });
  const giveUp = (n: number, appointmentId: string) =>
    own(`member-${n}`, async (tx) => {
      const { rowCount } = await tx.db
        .update(appointment)
        .set({ status: 'cancelled', closedAt: NOW })
        .where(eq(appointment.id, appointmentId));
      return rowCount;
    });

  it('time goes to one person, and is offered again when they cancel', async () => {
    const at = await offer('10:00', '10:20');
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, i) => refusal(take(i + 1, at))),
    );
    expect(answers.filter((a) => a === 'allowed')).toHaveLength(1);
    expect(answers.filter((a) => a === 'slot_taken')).toHaveLength(9);
    const winner = answers.indexOf('allowed') + 1;
    const [mine] = await own(`member-${winner}`, (tx) => tx.db.select().from(appointment));
    expect(mine?.until).toEqual(time('10:20'));
    const taken = async () =>
      (
        await own('member-12', (tx) =>
          tx.db.select({ taken: slot.taken }).from(slot).where(eq(slot.id, at)),
        )
      )[0]?.taken;
    expect(await taken()).toBe(true);
    // Nobody else sees who it is, or can cancel it.
    expect(await own('member-12', (tx) => tx.db.select().from(appointment))).toEqual([]);
    expect(await giveUp(12, mine?.id ?? '')).toBe(0);
    expect(await giveUp(winner, mine?.id ?? '')).toBe(1);
    expect(await taken()).toBe(false);
    expect(await refusal(take(12, at))).toBe('allowed');
  });

  it('is one of each kind for each person, so that nobody holds several', async () => {
    const [one, two, nikah] = [
      await offer('11:00', '11:20'),
      await offer('11:20', '11:40'),
      await offer('11:40', '12:00', 'nikah'),
    ];
    const both = await Promise.all([refusal(take(11, one)), refusal(take(11, two))]);
    expect(both.sort()).toEqual(['allowed', 'appointment_one_each']);
    expect(await refusal(take(11, nikah))).toBe('allowed');
  });

  it('is refused once the time began or was withdrawn, and at a mosque it does not belong to', async () => {
    const begun = await insertSlot(
      t.admin,
      'a1',
      { startsAt: NOW.toISOString(), endsAt: time('10:00').toISOString() },
      id.coordinator ?? '',
    ).catch(() => 'too long');
    expect(begun).toBe('too long');
    const now = await insertSlot(
      t.admin,
      'a1',
      { startsAt: NOW.toISOString(), endsAt: new Date(NOW.getTime() + 60_000).toISOString() },
      id.coordinator ?? '',
    );
    expect(await refusal(take(1, now))).toBe('slot_closed');
    const gone = await offer('13:00', '13:20', 'visit');
    await as('coordinator', 'appointments:manage', (tx) =>
      tx.db
        .update(slot)
        .set({ cancelledAt: NOW, cancelledBy: tx.actor.personId })
        .where(eq(slot.id, gone)),
    );
    expect(await refusal(take(1, gone))).toBe('slot_closed');
    expect(await refusal(take(1, await offer('13:00', '13:20', 'visit', 'b1')))).toBe(
      'slot_closed',
    );
  });

  it('is known by name to the office, and by nothing more to anyone else', async () => {
    const at = await offer('14:00', '14:20', 'visit');
    await take(5, at);
    const names = await as('coordinator', 'appointments:manage', (tx) =>
      tx.db
        .select({ name: person.displayName })
        .from(appointment)
        .innerJoin(person, eq(person.id, appointment.personId))
        .where(eq(appointment.slotId, at)),
    );
    expect(names).toEqual([{ name: 'Person member-5' }]);
    // Someone who only goes to another mosque stays unknown here.
    const elsewhere = await offer('14:00', '14:20', 'visit', 'b1');
    await db.withSelf(cred('member-6'), IDS.b1, 'operations', (tx) =>
      tx.db.insert(appointment).values({
        orgId: tx.orgId,
        mosqueId: tx.mosqueId,
        slotId: elsewhere,
        personId: tx.actor.personId,
        people: 1,
        status: 'booked',
        bookedAt: NOW,
        until: NOW,
      }),
    );
    expect(
      await as('coordinator', 'appointments:manage', (tx) =>
        tx.db
          .select()
          .from(person)
          .where(eq(person.id, id['member-6'] ?? '')),
      ),
    ).toEqual([]);
    for (const [who, permission] of [
      ['admin', 'reports:read'],
      ['coordinator', 'facilities:use'],
      ['editor', 'site:read'],
    ] as const)
      expect(await as(who, permission, (tx) => tx.db.select().from(appointment)), who).toEqual([]);
    expect(
      await refusal(
        as('coordinator', 'appointments:manage', (tx) => tx.db.update(slot).set({ taken: false })),
      ),
    ).toBe('42501');
    // A time is free when it is offered: only an appointment takes it.
    expect(
      await refusal(
        as('coordinator', 'appointments:manage', (tx) =>
          tx.db.insert(slot).values({
            orgId: tx.orgId,
            mosqueId: tx.mosqueId,
            kind: 'visit',
            place: 'Example office',
            startsAt: time('15:00'),
            endsAt: time('15:20'),
            taken: true,
            createdBy: tx.actor.personId,
            createdAt: NOW,
          }),
        ),
      ),
    ).toBe('42501');
  });
});

it('names of visitors and borrowers go after 90 days, and nothing goes sooner', async () => {
  const old = new Date(Date.now() - 91 * 86_400_000);
  const recent = new Date(Date.now() - 89 * 86_400_000);
  const itemId = await insertItem(t.admin, 'a1', 'Long table');
  await t.admin.query('alter table facilities.loan disable trigger keep_loan');
  await t.admin.query('alter table facilities.appointment disable trigger user');
  await t.admin.query('delete from facilities.appointment');
  await t.admin.query('delete from facilities.loan');
  const at = await offerOld();
  for (const [name, when] of [
    ['old', old],
    ['recent', recent],
  ] as const) {
    await t.admin.query(
      `insert into facilities.loan (org_id, mosque_id, item_id, borrower, due_on, lent_by, lent_at, returned_to, returned_at)
       values ($1,$2,$3,$4,'2026-01-01',$5,$6,$5,$6)`,
      [IDS.orgA, IDS.a1, itemId, name, id.coordinator, when],
    );
    await t.admin.query(
      `insert into facilities.appointment (org_id, mosque_id, slot_id, guest_name, people, status, booked_at, closed_at, until)
       values ($1,$2,$3,$4,1,'cancelled',$5,$5,$5)`,
      [IDS.orgA, IDS.a1, at, name, when],
    );
  }
  await t.admin.query('alter table facilities.loan enable trigger keep_loan');
  await t.admin.query('alter table facilities.appointment enable trigger user');
  const cleaner = new WorkerDatabase({ url: t.url('mosque_worker') });
  try {
    expect(await cleaner.cleanUp()).toMatchObject({ appointments: 1, loans: 1 });
  } finally {
    await cleaner.close();
  }
  const { rows } = await t.admin.query(
    'select borrower as name from facilities.loan union all select guest_name from facilities.appointment',
  );
  expect(rows).toEqual([{ name: 'recent' }, { name: 'recent' }]);
});
const offerOld = () =>
  insertSlot(
    t.admin,
    'a1',
    { startsAt: time('20:00').toISOString(), endsAt: time('20:20').toISOString() },
    id.coordinator ?? '',
  );
