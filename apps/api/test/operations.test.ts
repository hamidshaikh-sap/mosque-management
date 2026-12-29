import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  enableModule,
  insertEvent,
  insertRoom,
  insertSession,
  insertShift,
  insertSlot,
} from '@mosque/db/testing';
import { IDS, startHarness, type Harness } from './harness.js';

let h: Harness;
let n = 0;
const key = () => ({ 'idempotency-key': `operations-key-${String(++n).padStart(9, '0')}` });
type Json = Record<string, unknown>;
interface RoomView {
  id: string;
  name: string;
  inUse: boolean;
  closures: { id: string; from: string; until: string | null; reason: string; by: string }[];
  clashes: number;
}
interface RoomBookingView {
  id: string;
  status: string;
  mine: boolean;
  closed: string | null;
  startsAt: string;
}
interface ItemView {
  id: string;
  name: string;
  inUse: boolean;
  loan: { id: string; borrower: string; phone: string | null; overdue: boolean } | null;
}
interface RepairView {
  id: string;
  title: string;
  status: string;
}
interface TimeView {
  id: string;
  startsAt: string;
  endsAt: string;
  withdrawn: boolean;
  visitors: { id: string; name: string; phone: string | null; status: string }[];
}
interface AppointmentView {
  id: string;
  status: string;
  time: TimeView;
}
interface ReportView {
  events: { held: number; cancelled: number; places: Groups };
  shifts: Json;
  rooms: Json;
  appointments: { offered: number; taken: Groups };
  repairs: Json & { recurring: { name: string; times: number }[] };
  access: Json;
}
interface Groups {
  groups: Record<string, number | null>;
  total: number | null;
}
const STAFF = ['coordinator', 'second', 'caretaker', 'admin', 'editor', 'central'] as const;
const MEMBERS = ['maryam', 'yusuf', 'hana'] as const;
/** Moves the clock. Nobody stays signed in that long, so everyone here signs in again. */
async function goTo(at: string) {
  h.setNow(new Date(at));
  for (const token of [...STAFF, ...MEMBERS]) {
    const id = h.personId(token);
    await h.t.admin.query('delete from identity.session where person_id = $1', [id]);
    const host = (STAFF as readonly string[]).includes(token) ? 'staff' : 'public';
    await insertSession(h.t.admin, id, token, { at: h.now(), host });
  }
}

beforeAll(async () => {
  // A Monday in winter time. The clocks change on 28 March 2027.
  h = await startHarness({ at: new Date('2027-03-01T09:00:00Z') });
  await h.person('admin', [{ role: 'site_admin', at: 'a1' }]);
  await h.person('coordinator', [{ role: 'coordinator', at: 'a1' }]);
  await h.person('second', [{ role: 'coordinator', at: 'a1' }]);
  await h.person('caretaker', [{ role: 'caretaker', at: 'a1' }]);
  await h.person('editor', [{ role: 'content_editor', at: 'a1' }]);
  await h.person('central', [
    { role: 'coordinator', at: 'b1' },
    { role: 'caretaker', at: 'b1' },
  ]);
  for (const name of MEMBERS) await h.person(name, [], { host: 'public' });
  for (const site of ['a1', 'b1'] as const)
    await enableModule(h.t.admin, site, 'operations', h.personId('admin'));
});
afterAll(() => h.stop());

const staff = (method: string, path: string, as: string, body?: unknown, headers = {}) =>
  h.call(method, `/v1/mosques/${IDS.a1}${path}`, {
    as,
    headers,
    ...(body === undefined ? {} : { body }),
  });
const self = (method: string, path: string, as: string | null, body?: unknown, headers = {}) =>
  h.call(method, `/v1/me${path}`, {
    as,
    host: 'public',
    headers,
    ...(body === undefined ? {} : { body }),
  });
const items = <T>(r: { json: Json }) => r.json.items as T[];
const view = <T>(r: { json: Json }) => r.json as unknown as T;

const addRoom = async (name: string) =>
  view<RoomView>(await staff('POST', '/rooms', 'caretaker', { name, holds: 40, notes: null })).id;
const ask = (roomId: string, time: string, over: Json = {}, as = 'coordinator', headers = key()) =>
  staff(
    'POST',
    '/room-bookings',
    as,
    { roomId, purpose: 'Study circle', date: '2027-03-10', time: { time }, minutes: 60, ...over },
    headers,
  );
const decide = (id: string, decision: string, as = 'caretaker') =>
  staff('POST', `/room-bookings/${id}/decision`, as, { decision });
const close = (roomId: string, over: Json = {}, as = 'caretaker') =>
  staff(
    'POST',
    `/rooms/${roomId}/closures`,
    as,
    {
      from: { date: '2027-03-10', time: { time: '12:00' } },
      until: { date: '2027-03-11', time: { time: '12:00' } },
      reason: 'New carpet',
      ...over,
    },
    key(),
  );
const roomNamed = async (name: string) =>
  items<RoomView>(await staff('GET', '/rooms?limit=100', 'coordinator')).find(
    (r) => r.name === name,
  );

describe('a room', () => {
  it('is held by a request, and never given to two (O01)', async () => {
    const hall = await addRoom('Upstairs hall');
    const first = await ask(hall, '19:00');
    expect(first.status, first.text).toBe(201);
    expect(first.json).toMatchObject({ status: 'asked', mine: true, closed: null });
    const second = await ask(hall, '19:30', {}, 'second');
    expect([second.status, second.json.code]).toEqual([409, 'room_taken']);
    // One hour ends as the next begins.
    expect((await ask(hall, '20:00', {}, 'second')).status).toBe(201);

    const { id } = view<RoomBookingView>(first);
    expect((await decide(id, 'approve', 'coordinator')).status).toBe(403);
    expect((await decide(id, 'approve')).json.status).toBe('approved');
    expect((await decide(id, 'approve')).status).toBe(200);
    expect((await decide(id, 'decline')).json.code).toBe('already_decided');

    const notMine = await staff('POST', `/room-bookings/${id}/cancellation`, 'second');
    expect([notMine.status, notMine.json.code]).toEqual([403, 'not_yours']);
    const given = await staff('POST', `/room-bookings/${id}/cancellation`, 'coordinator');
    expect(given.json.status).toBe('cancelled');
    const listed = items<RoomBookingView>(await staff('GET', '/room-bookings', 'coordinator'));
    expect(listed.map((b) => b.id)).not.toContain(id);
    expect((await ask(hall, '19:00', {}, 'second')).status).toBe(201);
  });

  it('gives one answer for a request sent twice', async () => {
    const roomId = await addRoom('Library');
    const headers = key();
    const both = [
      await ask(roomId, '10:00', {}, 'coordinator', headers),
      await ask(roomId, '10:00', {}, 'coordinator', headers),
    ];
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(both[0]?.json.id).toBe(both[1]?.json.id);
  });

  it('that closes keeps its bookings and marks each one (O03)', async () => {
    const roomId = await addRoom('Kitchen');
    const before = view<RoomBookingView>(await ask(roomId, '11:00'));
    const inside = view<RoomBookingView>(await ask(roomId, '13:00'));
    await decide(inside.id, 'approve');
    expect((await close(roomId, {}, 'coordinator')).status).toBe(403);
    const closed = await close(roomId);
    expect(closed.status, closed.text).toBe(201);
    expect(closed.json).toMatchObject({
      clashes: 1,
      closures: [
        {
          from: '2027-03-10T12:00:00.000Z',
          until: '2027-03-11T12:00:00.000Z',
          reason: 'New carpet',
          by: 'Person caretaker',
        },
      ],
    });
    const marked = items<RoomBookingView>(
      await staff('GET', '/room-bookings?clashes=true', 'coordinator'),
    );
    expect(marked).toMatchObject([{ id: inside.id, status: 'approved', closed: 'New carpet' }]);
    const all = items<RoomBookingView>(await staff('GET', '/room-bookings', 'coordinator'));
    expect(all.find((b) => b.id === before.id)?.closed).toBeNull();
    expect((await ask(roomId, '15:00')).json.code).toBe('room_closed');

    // Moved elsewhere: nothing is left to deal with.
    await decide(inside.id, 'cancel');
    expect((await roomNamed('Kitchen'))?.clashes).toBe(0);
  });

  it('opens again early, and a closure that never began leaves nothing', async () => {
    const roomId = await addRoom('Side room');
    const planned = view<RoomView>(await close(roomId)).closures[0]?.id ?? '';
    const open = (id: string) => staff('POST', `/rooms/${roomId}/closures/${id}/end`, 'caretaker');
    expect((await open(planned)).json.closures).toEqual([]);
    expect((await open(planned)).status).toBe(200);
    // Closed since this morning, until nobody knows when.
    const now = await close(roomId, {
      from: { date: '2027-03-01', time: { time: '06:00' } },
      until: null,
    });
    expect(now.json.closures).toMatchObject([{ from: h.now().toISOString(), until: null }]);
    expect((await ask(roomId, '18:00', { date: '2027-06-01' })).json.code).toBe('room_closed');
    expect((await open(view<RoomView>(now).closures[0]?.id ?? '')).json.closures).toEqual([]);
    expect((await ask(roomId, '18:00', { date: '2027-06-01' })).status).toBe(201);
  });

  it('keeps what happened: a past booking stays, and an ended closure keeps its days', async () => {
    const [used, shut] = [await addRoom('Room in use'), await addRoom('Room under repair')];
    const { id } = view<RoomBookingView>(await ask(used, '10:00', { date: '2027-03-01' }));
    const closureId =
      view<RoomView>(
        await close(shut, { from: { date: '2027-03-01', time: { time: '09:00' } }, until: null }),
      ).closures[0]?.id ?? '';
    await goTo('2027-03-01T11:00:00Z');
    for (const late of [
      await decide(id, 'approve'),
      await decide(id, 'cancel'),
      await staff('POST', `/room-bookings/${id}/cancellation`, 'coordinator'),
    ])
      expect([late.status, late.json.code]).toEqual([409, 'booking_passed']);
    await staff('POST', `/rooms/${shut}/closures/${closureId}/end`, 'caretaker');
    const { rows } = await h.t.admin.query(
      'select lower(during) as "from", upper(during) as "until" from facilities.closure where id = $1',
      [closureId],
    );
    expect(rows).toEqual([
      { from: new Date('2027-03-01T09:00:00Z'), until: new Date('2027-03-01T11:00:00Z') },
    ]);
    await goTo('2027-03-01T09:00:00Z');
  });

  it('refuses an end before the start, a passed time, and a time the clocks skip', async () => {
    const roomId = await addRoom('Garden room');
    const bad = await close(roomId, { until: { date: '2027-03-10', time: { time: '12:00' } } });
    expect([bad.status, bad.json.code]).toEqual([422, 'invalid_time']);
    const passed = await close(roomId, { until: { date: '2027-03-01', time: { time: '08:00' } } });
    expect(passed.json.issues).toMatchObject([{ path: 'until.date' }]);
    expect((await ask(roomId, '08:00', { date: '2027-03-01' })).json.code).toBe('invalid_time');
    expect((await ask(roomId, '01:30', { date: '2027-03-28' })).json.issues).toMatchObject([
      { code: 'time_does_not_exist' },
    ]);
  });

  it('has a name of its own, and can be taken out of use', async () => {
    const roomId = await addRoom('Annexe');
    const twin = await staff('POST', '/rooms', 'caretaker', {
      name: 'ANNEXE',
      holds: null,
      notes: null,
    });
    expect([twin.status, twin.json.code]).toEqual([409, 'name_taken']);
    const body = { name: 'Annexe', holds: null, notes: 'Key at the office', inUse: false };
    expect((await staff('PUT', `/rooms/${roomId}`, 'coordinator', body)).status).toBe(403);
    expect((await staff('PUT', `/rooms/${roomId}`, 'caretaker', body)).json).toMatchObject(body);
    expect((await ask(roomId, '18:00')).json.code).toBe('room_not_in_use');
  });

  it('of another mosque cannot be found', async () => {
    const theirs = await insertRoom(h.t.admin, 'b1', 'Their hall');
    expect((await ask(theirs, '18:00')).status).toBe(404);
    expect((await close(theirs)).status).toBe(404);
    expect(await roomNamed('Their hall')).toBeUndefined();
  });

  it('lists every room once, however small the pages', async () => {
    const seen: string[] = [];
    let cursor = '';
    do {
      const r = await staff('GET', `/rooms?limit=2${cursor}`, 'caretaker');
      seen.push(...items<RoomView>(r).map((x) => x.name));
      cursor = typeof r.json.nextCursor === 'string' ? `&cursor=${r.json.nextCursor}` : '';
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toEqual([...seen].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    expect(seen.length).toBeGreaterThan(5);
  });
});

describe('equipment', () => {
  const add = async (name: string) =>
    view<ItemView>(
      await staff('POST', '/equipment', 'caretaker', { name, keptAt: 'Store cupboard' }),
    ).id;
  const lend = (itemId: string, over: Json = {}) =>
    staff(
      'POST',
      `/equipment/${itemId}/loans`,
      'coordinator',
      { borrower: 'Ibrahim Example', phone: '01632 960001', dueOn: '2027-03-05', ...over },
      key(),
    );
  const find = async (name: string) =>
    items<ItemView>(await staff('GET', '/equipment?limit=100', 'coordinator')).find(
      (i) => i.name === name,
    );

  it('goes to one person, comes back, and goes to the next (O02)', async () => {
    const itemId = await add('Projector');
    const lent = view<ItemView>(await lend(itemId));
    expect(lent.loan).toMatchObject({ borrower: 'Ibrahim Example', overdue: false });
    const again = await lend(itemId, { borrower: 'Someone else' });
    expect([again.status, again.json.code]).toEqual([409, 'item_lent']);
    const back = () =>
      staff('POST', `/equipment/${itemId}/loans/${lent.loan?.id ?? ''}/return`, 'caretaker');
    expect((await back()).json.loan).toBeNull();
    expect((await back()).status).toBe(200);
    expect((await lend(itemId, { borrower: 'Someone else' })).status).toBe(201);
  });

  it('keeps its loan when the caretaker corrects it, and is late from the next day', async () => {
    const itemId = await add('Speaker');
    await lend(itemId, { dueOn: '2027-03-01' });
    const body = { name: 'Speaker, large', keptAt: 'Office', inUse: true };
    const changed = await staff('PUT', `/equipment/${itemId}`, 'caretaker', body);
    expect(changed.json).toMatchObject({ ...body, loan: { borrower: 'Ibrahim Example' } });
    await goTo('2027-03-01T23:59:00Z');
    expect((await find('Speaker, large'))?.loan?.overdue).toBe(false);
    await goTo('2027-03-02T00:00:00Z');
    expect((await find('Speaker, large'))?.loan?.overdue).toBe(true);
  });

  it('refuses a return date that has passed or is years away', async () => {
    const itemId = await add('Long table');
    for (const dueOn of ['2027-03-01', '2028-12-31'])
      expect((await lend(itemId, { dueOn })).json.code, dueOn).toBe('invalid_date');
  });

  it('out of use is not lent, and an unknown item is not found', async () => {
    const itemId = await add('Old urn');
    await staff('PUT', `/equipment/${itemId}`, 'caretaker', {
      name: 'Old urn',
      keptAt: 'Store',
      inUse: false,
    });
    expect((await lend(itemId)).json.code).toBe('item_not_in_use');
    expect((await lend(IDS.a1)).status).toBe(404);
    const unknown = { name: 'x', keptAt: 'y', inUse: true };
    expect((await staff('PUT', `/equipment/${IDS.a1}`, 'caretaker', unknown)).status).toBe(404);
  });
});

describe('a repair', () => {
  const report = (title: string, over: Json = {}) =>
    staff(
      'POST',
      '/repairs',
      'coordinator',
      { title, detail: null, danger: false, barrier: false, roomId: null, itemId: null, ...over },
      key(),
    );

  it('puts danger first, is assigned and closed by the caretaker, and stays closed', async () => {
    const roomId = await addRoom('Wudu area');
    const tap = view<RepairView>(await report('Dripping tap', { roomId }));
    const wire = view<RepairView>(await report('Bare wire', { danger: true }));
    const list = async (query = '') =>
      items<RepairView>(await staff('GET', `/repairs${query}`, 'coordinator')).map((r) => r.title);
    expect(await list()).toEqual(['Bare wire', 'Dripping tap']);
    const page = await staff('GET', '/repairs?limit=1', 'coordinator');
    expect(await list(`?limit=1&cursor=${String(page.json.nextCursor)}`)).toEqual(['Dripping tap']);

    const assign = (as: string) =>
      staff('POST', `/repairs/${wire.id}/assignment`, as, { to: 'Example Electricians' });
    expect((await assign('coordinator')).status).toBe(403);
    expect((await assign('caretaker')).json).toMatchObject({
      status: 'assigned',
      assignedTo: 'Example Electricians',
    });
    const finish = (id: string) =>
      staff('POST', `/repairs/${id}/closure`, 'caretaker', { outcome: 'Made safe' });
    expect((await finish(wire.id)).json).toMatchObject({ status: 'closed', outcome: 'Made safe' });
    expect((await finish(wire.id)).json.code).toBe('repair_closed');
    h.advance(60_000);
    expect((await finish(tap.id)).status).toBe(200);
    expect(await list()).toEqual([]);
    expect(await list('?closed=true')).toEqual(['Dripping tap', 'Bare wire']);
    const last = await staff('GET', '/repairs?closed=true&limit=1', 'coordinator');
    expect(await list(`?closed=true&limit=1&cursor=${String(last.json.nextCursor)}`)).toEqual([
      'Bare wire',
    ]);
  });

  it('is about a room or an item of this mosque, not both', async () => {
    const roomId = await addRoom('Lobby');
    expect((await report('Lift', { roomId, itemId: IDS.a1 })).status).toBe(400);
    expect((await report('Lift', { itemId: IDS.a1 })).status).toBe(404);
    const theirs = await insertRoom(h.t.admin, 'b1', 'Their lobby');
    expect((await report('Lift', { roomId: theirs })).status).toBe(404);
    expect((await report('Lift', { roomId, barrier: true })).json).toMatchObject({
      about: 'Lobby',
      barrier: true,
      reportedBy: 'Person coordinator',
    });
  });
});

describe('an appointment', () => {
  const offer = (over: Json = {}, headers = key()) =>
    staff(
      'POST',
      '/appointment-times',
      'coordinator',
      {
        kind: 'imam',
        place: 'Office',
        date: '2027-03-15',
        time: { time: '14:00' },
        minutes: 20,
        count: 3,
        ...over,
      },
      headers,
    );
  const times = (as = 'maryam', query = '') =>
    self('GET', `/mosques/example-north/appointment-times${query}`, as);
  const make = (as: string, timeId: string, over: Json = {}, headers = key()) =>
    self(
      'POST',
      '/appointments',
      as,
      { slug: 'example-north', timeId, people: 2, phone: null, ...over },
      headers,
    );

  it('is offered by the office, taken by one person, and free again after a cancellation', async () => {
    const offered = items<TimeView>(await offer());
    expect(offered.map((t) => t.startsAt)).toEqual([
      '2027-03-15T14:00:00.000Z',
      '2027-03-15T14:20:00.000Z',
      '2027-03-15T14:40:00.000Z',
    ]);
    const [first = { id: '' }, next = { id: '' }] = offered;
    const mine = await make('maryam', first.id, { phone: '01632 960002' });
    expect(mine.status, mine.text).toBe(201);
    expect(mine.json).toMatchObject({ status: 'booked', site: { slug: 'example-north' } });
    // The next person sees a time less, and never who has it.
    const left = await times('yusuf');
    expect(items<TimeView>(left).map((t) => t.id)).not.toContain(first.id);
    expect(left.text).not.toContain('maryam');
    expect((await make('yusuf', first.id)).json.code).toBe('time_taken');
    // One of each kind, so that nobody holds several.
    expect((await make('maryam', next.id)).json.code).toBe('one_each');

    const own = view<AppointmentView>(mine).id;
    expect((await self('POST', `/appointments/${own}/cancellation`, 'yusuf')).status).toBe(404);
    const given = await self('POST', `/appointments/${own}/cancellation`, 'maryam');
    expect(given.json.status).toBe('cancelled');
    expect((await self('POST', `/appointments/${own}/cancellation`, 'maryam')).status).toBe(200);
    expect((await make('yusuf', first.id)).status).toBe(201);
    expect(items<AppointmentView>(await self('GET', '/appointments', 'maryam'))).toMatchObject([
      { status: 'cancelled' },
    ]);
  });

  it('asks for no reason and refuses one that is sent', async () => {
    const [time] = items<TimeView>(await offer({ kind: 'visit', count: 1 }));
    const res = await make('hana', time?.id ?? '', { reason: 'Something private' });
    expect(res.status).toBe(400);
    expect(h.logs.join('')).not.toContain('Something private');
  });

  it('for a funeral does not exist (O04)', async () => {
    for (const kind of ['janazah', 'funeral'])
      expect((await offer({ kind })).status, kind).toBe(400);
  });

  it('made at the counter shows the name and number to the office only', async () => {
    const [time] = items<TimeView>(await offer({ date: '2027-03-16', count: 1 }));
    const path = `/appointment-times/${time?.id ?? ''}/appointments`;
    const guest = { name: 'Walk-in Guest', phone: '01632 960003', people: 4 };
    expect((await staff('POST', path, 'caretaker', guest, key())).status).toBe(403);
    const made = view<TimeView>(await staff('POST', path, 'coordinator', guest, key()));
    expect(made.visitors).toMatchObject([
      { name: 'Walk-in Guest', phone: '01632 960003', status: 'booked' },
    ]);
    expect((await staff('POST', path, 'coordinator', guest, key())).json.code).toBe('time_taken');
    const { id } = made.visitors[0] ?? { id: '' };
    const free = await staff('POST', `/appointments/${id}/cancellation`, 'second');
    expect(free.json).toMatchObject({ visitors: [], withdrawn: false });
  });

  it('that the office withdraws releases the visitor and stays listed for the call', async () => {
    const [time, spare] = items<TimeView>(await offer({ kind: 'nikah', count: 2 }));
    await make('hana', time?.id ?? '', { phone: '01632 960004' });
    const withdraw = (id = '') =>
      staff('POST', `/appointment-times/${id}/withdrawal`, 'coordinator');
    expect((await withdraw(time?.id)).json).toMatchObject({
      withdrawn: true,
      visitors: [{ name: 'Person hana', phone: '01632 960004', status: 'released' }],
    });
    expect((await withdraw(time?.id)).status).toBe(200);
    await withdraw(spare?.id);
    const listed = items<TimeView>(
      await staff('GET', '/appointment-times?limit=100', 'coordinator'),
    ).map((t) => t.id);
    expect(listed).toContain(time?.id);
    expect(listed).not.toContain(spare?.id);
    expect((await make('yusuf', time?.id ?? '')).json.code).toBe('time_gone');
    expect(items<AppointmentView>(await self('GET', '/appointments', 'hana'))[0]?.status).toBe(
      'released',
    );
  });

  it('lists free times by kind and page, soonest first, at the clock of the mosque', async () => {
    // The day after the clocks go forward: 14:00 at the mosque is 13:00 UTC.
    await offer({ kind: 'visit', date: '2027-03-29', count: 3 });
    const all = items<TimeView>(await times('maryam', '?kind=visit&limit=50'));
    expect(all.map((t) => t.startsAt)).toContain('2027-03-29T13:00:00.000Z');
    expect(all.map((t) => t.startsAt)).toEqual(all.map((t) => t.startsAt).sort());
    const page = await times('maryam', '?kind=visit&limit=1');
    const rest = await times(
      'maryam',
      `?kind=visit&limit=50&cursor=${String(page.json.nextCursor)}`,
    );
    expect([...items<TimeView>(page), ...items<TimeView>(rest)]).toEqual(all);
  });

  it('cannot be taken or given back once it began', async () => {
    const slot = { startsAt: '2027-03-02T10:00:00Z', endsAt: '2027-03-02T10:20:00Z' };
    const timeId = await insertSlot(
      h.t.admin,
      'a1',
      { ...slot, kind: 'visit' },
      h.personId('coordinator'),
    );
    const made = view<AppointmentView>(await make('yusuf', timeId));
    await goTo('2027-03-02T10:00:00Z');
    const late = await self('POST', `/appointments/${made.id}/cancellation`, 'yusuf');
    expect([late.status, late.json.code]).toEqual([409, 'time_gone']);
    const withdrawn = await staff('POST', `/appointment-times/${timeId}/withdrawal`, 'coordinator');
    expect([withdrawn.status, withdrawn.json.code]).toEqual([409, 'time_gone']);
  });

  it('needs the service to be on, and a person who signed in', async () => {
    expect((await times('maryam')).status).toBe(200);
    const west = await self('GET', '/mosques/example-west/appointment-times', 'maryam');
    expect(west.status).toBe(403);
    const nobody = await self('GET', '/mosques/example-north/appointment-times', null);
    expect(nobody.status).toBe(401);
  });
});

describe('the monthly review', () => {
  const read = (month: string, as = 'admin') => staff('GET', `/reports/${month}`, as);
  const event = async (o: {
    audience: 'everyone' | 'women' | 'men';
    startDate: string;
    taken: number;
  }) => {
    const [id] = await insertEvent(
      h.t.admin,
      'a1',
      { startDate: o.startDate, audience: o.audience, capacity: 500 },
      { author: h.personId('editor'), approver: h.personId('admin') },
    );
    await h.t.admin.query('update pub.occurrence set taken = $2 where occurrence_id = $1', [
      id,
      o.taken,
    ]);
    return id;
  };

  it('is for the site administrator, and only for a month that has ended', async () => {
    for (const who of ['coordinator', 'caretaker', 'editor', 'central'])
      expect((await read('2027-02', who)).status, who).toBe(403);
    expect((await read('2027-03')).json.code).toBe('month_not_ended');
    expect((await read('2027-13')).status).toBe(400);
    expect((await read('2027-02')).json).toMatchObject({
      events: { held: 0, places: { total: 0 } },
      repairs: { recurring: [] },
    });
  });

  it('counts what happened, and hides every small group (O05)', async () => {
    await event({ audience: 'everyone', startDate: '2027-04-01', taken: 120 });
    await event({ audience: 'women', startDate: '2027-04-30', taken: 9 });
    await event({ audience: 'men', startDate: '2027-04-15', taken: 10 });
    // The day before and the day after do not belong to April.
    await event({ audience: 'men', startDate: '2027-03-31', taken: 300 });
    await event({ audience: 'men', startDate: '2027-05-01', taken: 300 });
    const off = await event({ audience: 'everyone', startDate: '2027-04-20', taken: 50 });
    await h.t.admin.query('update pub.occurrence set cancelled = true where occurrence_id = $1', [
      off,
    ]);
    const by = h.personId('coordinator');
    const shift = { startsAt: '2027-04-10T17:00:00Z', endsAt: '2027-04-10T19:00:00Z' };
    await insertShift(h.t.admin, 'a1', { ...shift, people: 2 }, by);
    for (let i = 0; i < 12; i += 1)
      await insertSlot(
        h.t.admin,
        'a1',
        {
          kind: i < 11 ? 'imam' : 'nikah',
          startsAt: `2027-04-12T${String(8 + i).padStart(2, '0')}:00:00Z`,
          endsAt: `2027-04-12T${String(8 + i).padStart(2, '0')}:20:00Z`,
        },
        by,
      );
    await h.t.admin.query(
      `update facilities.slot set taken = true where mosque_id = $1 and starts_at >= '2027-04-01'`,
      [IDS.a1],
    );
    const unused = await insertSlot(
      h.t.admin,
      'a1',
      { kind: 'imam', startsAt: '2027-04-13T08:00:00Z', endsAt: '2027-04-13T08:20:00Z' },
      by,
    );
    await h.t.admin.query(
      'update facilities.slot set cancelled_at = now(), cancelled_by = $2 where id = $1',
      [unused, by],
    );
    const roomId = await addRoom('Reading room');
    await decide(
      view<RoomBookingView>(await ask(roomId, '10:00', { date: '2027-04-05' })).id,
      'approve',
    );
    await ask(roomId, '10:00', { date: '2027-04-06' });

    // 1 May begins at 23:00 UTC on 30 April, because of summer time.
    await goTo('2027-04-30T22:59:59Z');
    for (const [title, over] of [
      ['Leak', { roomId }],
      ['Leak again', { roomId, danger: true }],
      ['Lift', { barrier: true }],
    ] as const)
      await staff(
        'POST',
        '/repairs',
        'coordinator',
        { title, detail: null, danger: false, barrier: false, roomId: null, itemId: null, ...over },
        key(),
      );
    expect((await read('2027-04')).json.code).toBe('month_not_ended');
    await goTo('2027-04-30T23:00:00Z');
    const res = await read('2027-04');
    expect(res.status, res.text).toBe(200);
    const report = view<ReportView>(res);
    expect(report.events).toEqual({
      held: 3,
      cancelled: 1,
      places: {
        groups: { everyone: 120, women: null, men: 10, families: 0, young_people: 0 },
        total: null,
      },
    });
    expect(report.shifts).toEqual({ held: 1, cancelled: 0, short: 1 });
    expect(report.rooms).toEqual({ used: 1, unanswered: 1 });
    expect(report.appointments).toEqual({
      offered: 12,
      taken: { groups: { nikah: null, imam: 11, visit: 0 }, total: null },
    });
    // The lift reported in March is still open too.
    expect(report.repairs).toMatchObject({
      reported: 3,
      closed: 0,
      open: 4,
      dangers: 1,
      barriers: 2,
      recurring: [{ name: 'Reading room', times: 2 }],
    });
    for (const secret of ['Person ', 'Leak', h.personId('coordinator')])
      expect(res.text).not.toContain(secret);

    // What happens in May does not rewrite April.
    await goTo('2027-05-04T09:00:00Z');
    const open = items<RepairView>(await staff('GET', '/repairs', 'caretaker'));
    const lift = open.find((r) => r.title === 'Lift')?.id ?? '';
    const done = await staff('POST', `/repairs/${lift}/closure`, 'caretaker', { outcome: 'Reset' });
    expect(done.status, done.text).toBe(200);
    expect((await read('2027-04')).json).toEqual(res.json);
  });

  it('counts who was given access and whose access was ended early', async () => {
    const add = (action: string, at: string) =>
      h.t.admin.query(
        `insert into ops.audit (org_id, mosque_id, actor_id, action, subject, at) values ($1,$2,$3,$4,'x',$5)`,
        [IDS.orgA, IDS.a1, h.personId('admin'), action, at],
      );
    await add('invitation.accepted', '2027-01-10T10:00:00Z');
    await add('grant.revoked', '2027-01-31T23:59:59Z');
    await add('grant.revoked', '2027-02-01T00:00:00Z');
    expect(view<ReportView>(await read('2027-01')).access).toEqual({ given: 1, ended: 1 });
  });
});

it('every change is in the record, without names or free text', async () => {
  const { rows } = await h.t.admin.query<{ action: string; detail: Json }>(
    `select distinct action, detail from ops.audit where action ~ '^(room|item|repair|appointment)\\.'`,
  );
  expect([...new Set(rows.map((r) => r.action))].sort()).toEqual([
    'appointment.cancelled',
    'appointment.made',
    'appointment.time_withdrawn',
    'appointment.times_offered',
    'item.added',
    'item.changed',
    'item.lent',
    'item.returned',
    'repair.assigned',
    'repair.closed',
    'repair.reported',
    'room.added',
    'room.asked',
    'room.changed',
    'room.closed',
    'room.decided',
    'room.given_up',
    'room.opened',
  ]);
  const kept = JSON.stringify(rows);
  for (const text of ['Ibrahim', '01632', 'carpet', 'Electricians', 'Study circle'])
    expect(kept).not.toContain(text);
});
