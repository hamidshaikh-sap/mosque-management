import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  atSite,
  enableModule,
  insertEvent,
  insertPublishedDay,
  insertShift,
  insertSlot,
  siteOf,
  type EventFixture,
} from '@mosque/db/testing';
import { ordinaryInput } from '@mosque/domain/testing';
import { startWorld, type World } from './harness.js';

let w: World;
const NOON = new Date('2027-07-05T12:00:00+01:00');
const person: Record<string, string> = {};
const id = (name: string) => person[name] ?? '';
const HOUR = 3_600_000;
const later = (ms: number) => {
  w.setNow(new Date(w.now().getTime() + ms));
};
const q = async <T extends object>(text: string, values: unknown[] = []) =>
  (await w.t.admin.query<T>(text, values)).rows;

beforeAll(async () => {
  w = await startWorld(NOON);
  for (const name of ['ada', 'bilal', 'cala', 'dawud', 'esma', 'faris', 'writer', 'checker'])
    person[name] = await w.person(name, []);
  person.coordinator = await w.person('coordinator', [['coordinator', 'a1']]);
  await enableModule(w.t.admin, 'a1', 'community', id('checker'));
});
afterAll(() => w.stop());
beforeEach(async () => {
  w.setNow(NOON);
  w.outgoing.length = 0;
  w.pushed.length = 0;
  w.post.send = () => 'sent';
  w.phone.send = () => 'sent';
  await q('delete from registry.consent');
  await q('delete from participation.registration');
  await q('delete from participation.helper');
  await q('delete from participation.shift');
  await q('delete from facilities.appointment');
});

const round = () => w.worker.communityRounds();
const date = async (o: Partial<EventFixture> = {}) =>
  (
    await insertEvent(
      w.t.admin,
      'a1',
      { startDate: '2027-07-20', capacity: 1, ...o },
      { author: id('writer'), approver: id('checker') },
    )
  )[0] ?? '';
let joined = 0;
const book = (name: string, dateId: string, seats = 1, joinedAt = w.now()) =>
  atSite(w.t.admin, 'a1', async (c) => {
    const { orgId, mosqueId } = siteOf('a1');
    const { rows } = await c.query<{ id: string }>(
      `insert into participation.registration (org_id, mosque_id, occurrence_id, person_id, seats, status, joined_at, until)
       values ($1,$2,$3,$4,$5,'booked',$6,$6) returning id`,
      [orgId, mosqueId, dateId, id(name), seats, new Date(joinedAt.getTime() + ++joined)],
    );
    return rows[0]?.id ?? '';
  });
const cancel = (booking: string) =>
  atSite(w.t.admin, 'a1', (c) =>
    c.query(
      `update participation.registration set status = 'cancelled', closed_at = $2 where id = $1`,
      [booking, w.now()],
    ),
  );
const cancelDate = (dateId: string) =>
  atSite(w.t.admin, 'a1', (c) =>
    c.query('update content.occurrence set cancelled_at = now(), cancelled_by = $2 where id = $1', [
      dateId,
      id('checker'),
    ]),
  );
const states = async (dateId: string) =>
  Object.fromEntries(
    (
      await q<{ name: string; status: string }>(
        `select p.display_name as name, r.status from participation.registration r
         join identity.person p on p.id = r.person_id where r.occurrence_id = $1`,
        [dateId],
      )
    ).map((r) => [r.name.replace('Person ', ''), r.status]),
  );
const wants = async (
  topic: string,
  names: string[],
  channel = 'email',
  site: 'a1' | 'b1' = 'a1',
) => {
  for (const name of names)
    await q(
      `insert into registry.consent (org_id, person_id, topic, channel, wanted, source, changed_at, stop_token)
       values ($1,$2,$3,$4,true,'settings',now(),$5)`,
      [siteOf(site).orgId, id(name), topic, channel, `${name}-${topic}-${channel}`.padEnd(43, '_')],
    );
};
const stop = (name: string) =>
  q('update registry.consent set wanted = false where person_id = $1', [id(name)]);
const told = () => w.outgoing.map((m) => m.to.split('@')[0]);
const helper = async (name: string, shiftId: string, status: string, decidedAt = w.now()) => {
  const { orgId, mosqueId } = siteOf('a1');
  return atSite(
    w.t.admin,
    'a1',
    async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `insert into participation.helper (org_id, mosque_id, shift_id, person_id, during, status, asked_at)
         values ($1,$2,$3,$4,'empty','asked',$5) returning id`,
        [orgId, mosqueId, shiftId, id(name), w.now()],
      );
      if (status !== 'asked')
        await c.query(
          'update participation.helper set status = $2, decided_at = $3, decided_by = $4 where id = $1',
          [rows[0]?.id, status, decidedAt, id('coordinator')],
        );
      return rows[0]?.id ?? '';
    },
    'shifts:manage',
  );
};

describe('a waiting list', () => {
  it('offers a free place to the next person once, and moves on when the time ends (C03)', async () => {
    const d = await date();
    const first = await book('ada', d);
    await book('bilal', d);
    await book('cala', d);
    await wants('bookings', ['ada', 'bilal', 'cala']);
    await round();
    expect(told()).toEqual([]);
    await cancel(first);
    expect(await round()).toMatchObject({ offered: 1, lapsed: 0, sent: 1 });
    expect(await states(d)).toEqual({ ada: 'cancelled', bilal: 'offered', cala: 'waiting' });
    expect(told()).toEqual(['bilal']);
    expect(w.outgoing[0]?.text).toContain('Held until: Monday 5 July 2027, 14:00');
    later(2 * HOUR - 1);
    expect(await round()).toMatchObject({ offered: 0, lapsed: 0 });
    later(1);
    expect(await round()).toMatchObject({ offered: 1, lapsed: 1, sent: 1 });
    expect(await states(d)).toEqual({ ada: 'cancelled', bilal: 'lapsed', cala: 'offered' });
    await Promise.all([round(), round()]);
    expect(told()).toEqual(['bilal', 'cala']);
  });

  it('passes over a group that does not fit, and keeps its position', async () => {
    const d = await date({ capacity: 4, maxSeats: 4 });
    const pair = await book('ada', d, 2);
    const two = await book('bilal', d, 2);
    await book('cala', d, 3);
    await book('dawud', d, 1);
    await cancel(pair);
    await round();
    expect(await states(d)).toMatchObject({ cala: 'waiting', dawud: 'offered' });
    await cancel(two);
    await round();
    expect(await states(d)).toMatchObject({ cala: 'offered', dawud: 'offered' });
  });

  it('never offers more than there is while people cancel and book', async () => {
    const d = await date({ capacity: 2 });
    const held = [await book('ada', d), await book('bilal', d)];
    for (const name of ['cala', 'dawud', 'esma']) await book(name, d);
    await Promise.all([...held.map(cancel), round(), round(), book('faris', d)]);
    await round();
    expect(await states(d)).toMatchObject({
      cala: 'offered',
      dawud: 'offered',
      esma: 'waiting',
      faris: 'waiting',
    });
    const [counted] = await q<object>(
      'select taken, waiting from pub.occurrence where occurrence_id = $1',
      [d],
    );
    expect(counted).toEqual({ taken: 2, waiting: 2 });
  });

  it('offers nothing for a date that was cancelled or has begun', async () => {
    const [off, begun] = [await date(), await date({ startDate: '2027-07-06' })];
    for (const d of [off, begun]) {
      const first = await book('ada', d);
      await book('bilal', d);
      await cancel(first);
    }
    await cancelDate(off);
    w.setNow(new Date('2027-07-06T18:00:00+01:00'));
    expect(await round()).toMatchObject({ offered: 0 });
    for (const d of [off, begun]) expect(await states(d)).toMatchObject({ bilal: 'waiting' });
  });

  it('gives a night offer its full time in the morning', async () => {
    const d = await date();
    const first = await book('ada', d);
    await book('bilal', d);
    await wants('bookings', ['bilal']);
    w.setNow(new Date('2027-07-05T23:30:00+01:00'));
    await cancel(first);
    await round();
    expect(told()).toEqual([]);
    const [r] = await q<{ offer_ends_at: Date }>(
      `select offer_ends_at from participation.registration where status = 'offered'`,
    );
    expect(r?.offer_ends_at.toISOString()).toBe('2027-07-06T09:00:00.000Z');
    w.setNow(new Date('2027-07-06T08:00:00+01:00'));
    await round();
    expect(told()).toEqual(['bilal']);
  });
});

describe('a message', () => {
  it('goes only to those who still want it at the moment it leaves (C05)', async () => {
    const d = await date({ capacity: 10 });
    for (const name of ['ada', 'bilal', 'cala']) await book(name, d);
    await wants('bookings', ['ada', 'bilal']);
    await cancelDate(d);
    // The other one stops while the first message is on its way.
    w.post.send = async (email) => {
      await stop(email.to.startsWith('ada') ? 'bilal' : 'ada');
      return 'sent' as const;
    };
    await round();
    await round();
    expect(told()).toHaveLength(1);
  });

  it('follows the choice made with this operator, not with another one (C05)', async () => {
    const d = await date({ capacity: 5 });
    for (const name of ['ada', 'bilal']) await book(name, d);
    await wants('bookings', ['ada']);
    await wants('bookings', ['bilal'], 'email', 'b1');
    await cancelDate(d);
    await round();
    expect(told()).toEqual(['ada']);
  });

  it('about a cancelled event says so once, and no reminder follows (C06)', async () => {
    const d = await date({ startDate: '2027-07-06', capacity: 10 });
    const early = new Date(NOON.getTime() - 3 * 24 * HOUR);
    await book('ada', d, 1, early);
    await book('bilal', d, 1, early);
    await wants('bookings', ['ada', 'bilal']);
    // 18:00 tomorrow is more than a day away. Then the date is cancelled in the middle of sending.
    await round();
    expect(told()).toEqual([]);
    later(7 * HOUR);
    w.post.send = async () => {
      if (w.outgoing.length === 1) await cancelDate(d);
      return 'sent' as const;
    };
    await round();
    expect(w.outgoing.map((m) => m.subject)).toEqual(['A reminder about your booking']);
    await round();
    await round();
    expect(w.outgoing.map((m) => m.subject).sort()).toEqual([
      'A reminder about your booking',
      'Something you booked is cancelled',
      'Something you booked is cancelled',
    ]);
  });

  it('is not sent to someone whose account was closed', async () => {
    const d = await date({ capacity: 5 });
    for (const name of ['ada', 'bilal']) await book(name, d);
    await wants('bookings', ['ada', 'bilal']);
    await cancelDate(d);
    const close = (at: Date | null) =>
      q('update identity.person set disabled_at = $2 where id = $1', [id('ada'), at]);
    await close(w.now());
    try {
      await round();
      expect(told()).toEqual(['bilal']);
    } finally {
      await close(null);
    }
  });

  it('stops for the night in the middle of a round, and says nothing once the event began', async () => {
    const d = await date({ startDate: '2027-07-06', time: { time: '08:30' }, capacity: 5 });
    for (const name of ['ada', 'bilal', 'cala']) await book(name, d);
    await wants('bookings', ['ada', 'bilal', 'cala']);
    await cancelDate(d);
    w.setNow(new Date('2027-07-05T20:59:59+01:00'));
    w.post.send = () => {
      w.setNow(new Date('2027-07-05T21:00:00+01:00'));
      return 'sent';
    };
    await round();
    expect(told()).toHaveLength(1);
    w.setNow(new Date('2027-07-06T08:30:00+01:00'));
    await round();
    expect(told()).toHaveLength(1);
  });

  it('waits for the morning, and is dropped if it no longer matters then', async () => {
    const early = new Date(NOON.getTime() - 9 * 24 * HOUR);
    const dawn = await date({ startDate: '2027-07-06', time: { time: '05:00' }, capacity: 5 });
    const day = await date({ startDate: '2027-07-06', time: { time: '11:00' }, capacity: 5 });
    await book('ada', dawn, 1, early);
    await book('bilal', day, 1, early);
    await wants('bookings', ['ada', 'bilal']);
    w.setNow(new Date('2027-07-05T21:00:00+01:00'));
    await round();
    w.setNow(new Date('2027-07-06T07:59:00+01:00'));
    await round();
    expect(told()).toEqual([]);
    later(60_000);
    await round();
    expect(told()).toEqual(['bilal']);
  });

  it('shows nothing private on a lock screen, and can be stopped in one step', async () => {
    const d = await date({ title: 'Support after bereavement', capacity: 3 });
    await book('ada', d);
    await cancelDate(d);
    await wants('bookings', ['ada']);
    await round();
    const [mail] = w.outgoing;
    const seen = `${mail?.subject}\n${mail?.text.split('\n')[0]}`;
    expect(seen).not.toMatch(/Example|ada|bereavement/i);
    expect(mail?.text).not.toMatch(/bereavement/i);
    const link = `http://localhost:3000/stop/${'ada-bookings-email'.padEnd(43, '_')}`;
    expect(mail?.stopLink).toBe(link);
    expect(mail?.text).toContain(link);
    expect(w.logs.join('')).not.toMatch(/ada-bookings|@example/);
  });

  it('that could not leave is tried again later, and never twice when nobody knows', async () => {
    const d = await date({ capacity: 3 });
    await book('ada', d);
    await cancelDate(d);
    await wants('bookings', ['ada']);
    w.post.send = () => 'temporary';
    await round();
    await round();
    expect(told()).toHaveLength(1);
    later(5 * 60_000 + 1);
    w.post.send = () => 'unknown';
    await round();
    later(HOUR);
    await round();
    expect(told()).toHaveLength(2);
  });

  it('is not sent for a mosque that switched the service off', async () => {
    const d = await date({ capacity: 1 });
    const first = await book('ada', d);
    await book('bilal', d);
    await wants('bookings', ['bilal']);
    await cancel(first);
    const turn = (on: boolean) =>
      atSite(w.t.admin, 'a1', (c) =>
        c.query('update registry.module_state set enabled = $1', [on]),
      );
    await turn(false);
    try {
      expect(await round()).toEqual({ failed: 0 });
      expect(await states(d)).toMatchObject({ bilal: 'waiting' });
    } finally {
      await turn(true);
    }
  });
});

describe('a message to a browser', () => {
  const device = (name: string, n: number) =>
    q(
      `insert into identity.device (person_id, endpoint, p256dh, auth, created_at)
       values ($1,$2,$3,$4,now())`,
      [id(name), `https://fcm.googleapis.com/${name}-${n}`, 'B'.repeat(87), 'a'.repeat(22)],
    );

  it('goes to each browser with no detail, and forgets one that is gone', async () => {
    const d = await date();
    const first = await book('ada', d);
    await book('bilal', d);
    await wants('bookings', ['bilal'], 'push');
    await device('bilal', 1);
    await device('bilal', 2);
    await device('ada', 1);
    await cancel(first);
    w.phone.send = (endpoint) => (endpoint.endsWith('1') ? 'gone' : 'sent');
    expect(await round()).toMatchObject({ sent: 1 });
    expect(w.outgoing).toEqual([]);
    expect(w.pushed).toHaveLength(2);
    expect(w.pushed[0]).toMatchObject({
      title: 'A place is free for you',
      path: '/account',
      seconds: 2 * 3600,
    });
    expect((await q('select endpoint from identity.device order by 1')).length).toBe(2);
    await round();
    expect(w.pushed).toHaveLength(2);
    // Closing an account forgets its browsers at once.
    await q('update identity.person set disabled_at = now() where id = $1', [id('bilal')]);
    expect(await q('select endpoint from identity.device')).toHaveLength(1);
    await q('update identity.person set disabled_at = null where id = $1', [id('bilal')]);
  });
});

describe('a shift', () => {
  const at = (from: string, to: string, day = '2027-07-08') => ({
    startsAt: `${day}T${from}:00+01:00`,
    endsAt: `${day}T${to}:00+01:00`,
  });
  const make = (from: string, to: string, day?: string) =>
    insertShift(w.t.admin, 'a1', { ...at(from, to, day), people: 1 }, id('coordinator'));
  const call = (shiftId: string) =>
    q('update participation.shift set calls = calls + 1, called_at = $2 where id = $1', [
      shiftId,
      w.now(),
    ]);

  it('with a gap is announced once to people who are free and chose to hear', async () => {
    const s = await make('18:00', '20:00');
    const other = await make('19:00', '21:00');
    await helper('ada', other, 'confirmed');
    await helper('bilal', s, 'asked');
    await wants('cover', ['ada', 'bilal', 'cala', 'dawud']);
    await wants('shifts', ['esma']);
    await call(s);
    await round();
    await round();
    expect(told().sort()).toEqual(['cala', 'dawud']);
    expect(w.outgoing[0]?.subject).toBe('Can you help?');
    await call(s);
    await round();
    expect(told().sort()).toEqual(['cala', 'cala', 'dawud', 'dawud']);
  });

  it('that is filled while the call goes out is not announced any further', async () => {
    const s = await make('18:00', '20:00');
    await wants('cover', ['cala', 'dawud', 'esma']);
    await call(s);
    w.post.send = async () => {
      if (w.outgoing.length === 1) await helper('faris', s, 'confirmed');
      return 'sent' as const;
    };
    await round();
    expect(told()).toHaveLength(1);
  });

  it('tells a helper about the answer, and reminds them the day before', async () => {
    const s = await make('18:00', '20:00');
    await helper('ada', s, 'confirmed');
    await wants('shifts', ['ada']);
    await round();
    w.setNow(new Date('2027-07-07T17:59:00+01:00'));
    await round();
    expect(w.outgoing.map((m) => m.subject)).toEqual(['Your offer to help is confirmed']);
    later(60_000);
    await round();
    await round();
    expect(w.outgoing.map((m) => m.subject)).toEqual([
      'Your offer to help is confirmed',
      'A reminder about your shift',
    ]);
  });

  it('that someone left is reported to the coordinator, without a name', async () => {
    const s = await make('18:00', '20:00');
    const event = await w.event('a1', 'shift.gap', { shiftId: s });
    await w.worker.handle({ event });
    expect(told()).toEqual(['coordinator']);
    expect(w.outgoing[0]?.text).toContain('When: Thursday 8 July 2027, 18:00');
    await helper('faris', s, 'confirmed');
    const again = await w.event('a1', 'shift.gap', { shiftId: s });
    await w.worker.handle({ event: again });
    expect(w.outgoing).toHaveLength(1);
  });
});

describe('a corrected timetable', () => {
  it('is mentioned to those who chose it, for today and tomorrow only', async () => {
    await wants('corrections', ['ada']);
    const people = { author: id('writer'), approver: id('checker') };
    const publish = (on: string) =>
      insertPublishedDay(w.t.admin, 'a1', ordinaryInput(on), people, { at: w.now() });
    await publish('2027-07-06');
    await publish('2027-07-08');
    await publish('2027-07-08');
    await round();
    expect(told()).toEqual([]);
    await publish('2027-07-06');
    await round();
    await round();
    expect(told()).toEqual(['ada']);
    expect(w.outgoing[0]?.text).toContain('http://localhost:3000/m/example-north');
  });
});

describe('an appointment', () => {
  const service = (name: string, enabled: boolean) =>
    atSite(w.t.admin, 'a1', (c) =>
      c.query('update registry.module_state set enabled = $2 where module = $1', [name, enabled]),
    );
  beforeAll(() => enableModule(w.t.admin, 'a1', 'operations', id('checker')));
  afterAll(() => service('operations', false));

  const slotAt = (startsAt: string) =>
    insertSlot(
      w.t.admin,
      'a1',
      { startsAt, endsAt: new Date(Date.parse(startsAt) + 1_200_000).toISOString() },
      id('coordinator'),
    );
  const take = (slotId: string, name: string | null) =>
    atSite(w.t.admin, 'a1', async (c) => {
      const { orgId, mosqueId } = siteOf('a1');
      await c.query(
        `insert into facilities.appointment (org_id, mosque_id, slot_id, person_id, guest_name, phone, people, status, booked_at, until)
         values ($1,$2,$3,$4,$5,'01632 960005',1,'booked',$6,$6)`,
        [orgId, mosqueId, slotId, name && id(name), name ? null : 'Walk-in Guest', w.now()],
      );
    });
  const withdraw = (slotId: string) =>
    atSite(w.t.admin, 'a1', async (c) => {
      await c.query(
        `update facilities.appointment set status = 'released', closed_at = $2 where slot_id = $1`,
        [slotId, w.now()],
      );
      await c.query(
        'update facilities.slot set cancelled_at = $2, cancelled_by = $3 where id = $1',
        [slotId, w.now(), id('coordinator')],
      );
    });

  it('that the office withdrew is told once to whoever chose it, and says nothing private', async () => {
    const slot = await slotAt('2027-07-08T14:00:00+01:00');
    const other = await slotAt('2027-07-08T15:00:00+01:00');
    const guest = await slotAt('2027-07-08T16:00:00+01:00');
    await take(slot, 'ada');
    await take(other, 'bilal');
    await take(guest, null);
    await wants('bookings', ['ada']);
    for (const s of [slot, other, guest]) await withdraw(s);
    await round();
    await round();
    expect(told()).toEqual(['ada']);
    const [message] = w.outgoing;
    expect(message?.subject).toBe('A time you booked was withdrawn');
    expect(message?.text).toContain('When: Thursday 8 July 2027, 14:00');
    for (const word of ['imam', 'nikah', 'visit', '01632', 'Example office', 'Person ada'])
      expect(`${message?.subject ?? ''}${message?.text ?? ''}`).not.toContain(word);
  });

  it('is remembered the day before, and not once it was cancelled', async () => {
    const slot = await slotAt('2027-07-08T14:00:00+01:00');
    const other = await slotAt('2027-07-08T15:00:00+01:00');
    await take(slot, 'ada');
    await take(other, 'bilal');
    await wants('bookings', ['ada', 'bilal']);
    await atSite(w.t.admin, 'a1', (c) =>
      c.query(
        `update facilities.appointment set status = 'cancelled', closed_at = now() where slot_id = $1`,
        [other],
      ),
    );
    w.setNow(new Date('2027-07-07T13:59:00+01:00'));
    await round();
    expect(told()).toEqual([]);
    w.setNow(new Date('2027-07-07T15:00:00+01:00'));
    await round();
    await round();
    expect(w.outgoing.map((m) => m.subject)).toEqual(['A reminder about your appointment']);
  });

  it('taken within the last day is not repeated back to them', async () => {
    w.setNow(new Date('2027-07-07T15:00:00+01:00'));
    await take(await slotAt('2027-07-08T14:00:00+01:00'), 'ada');
    await wants('bookings', ['ada']);
    await round();
    expect(told()).toEqual([]);
  });

  it('and an event each stay silent while their own service is off', async () => {
    const slot = await slotAt('2027-07-08T14:00:00+01:00');
    await take(slot, 'ada');
    await withdraw(slot);
    const d = await date();
    const first = await book('bilal', d);
    await book('cala', d);
    await cancel(first);
    await wants('bookings', ['ada', 'bilal', 'cala']);

    await service('community', false);
    expect(await round()).toMatchObject({ offered: 0, sent: 1 });
    expect(told()).toEqual(['ada']);
    await service('community', true);
    await service('operations', false);
    await take(await slotAt('2027-07-08T17:00:00+01:00'), 'ada');
    expect(await round()).toMatchObject({ offered: 1, sent: 1 });
    expect(told()).toEqual(['ada', 'cala']);
    await service('operations', true);
  });
});
