import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  atSite,
  enableModule,
  insertEvent,
  insertSession,
  insertShift,
  type EventFixture,
} from '@mosque/db/testing';
import { IDS, startHarness, type Harness, type SiteKey } from './harness.js';

let h: Harness;
let n = 0;
const key = () => ({ 'idempotency-key': `community-key-${String(++n).padStart(10, '0')}` });
type Json = Record<string, unknown>;
interface EventView {
  id: string;
  version: number;
  status: string;
  dates: { id: string | null; date: string; startsAt: string; cancelled: boolean }[];
}
interface BookingView {
  id: string;
  status: string;
  seats: number;
  offerEndsAt: string | null;
  name: string;
  event: { booking: { left: number; waiting: number } };
}
interface ShiftView {
  id: string;
  confirmed: number;
  cancelled: boolean;
  helpers: { id: string; name: string; status: string }[];
}
const MEMBERS = ['maryam', 'yusuf', 'hana', 'idris', 'salma'];
/** Moves the clock. Nobody stays signed in that long, so everyone here signs in again. */
async function travel(ms: number) {
  h.advance(ms);
  for (const token of ['coordinator', ...MEMBERS]) {
    const id = h.personId(token);
    await h.t.admin.query('delete from identity.session where person_id = $1', [id]);
    const host = token === 'coordinator' ? 'staff' : 'public';
    await insertSession(h.t.admin, id, token, { at: h.now(), host });
  }
}
const STAFF = `/v1/mosques/${IDS.a1}`;
const NORTH = '/v1/public/mosques/example-north/events';

beforeAll(async () => {
  h = await startHarness({ at: new Date('2027-03-01T09:00:00Z') });
  await h.person('admin', [{ role: 'site_admin', at: 'a1' }]);
  await h.person('writer', [{ role: 'content_editor', at: 'a1' }]);
  await h.person('checker', [{ role: 'content_approver', at: 'a1' }]);
  await h.person('coordinator', [{ role: 'coordinator', at: 'a1' }]);
  await h.person('central', [
    { role: 'coordinator', at: 'b1' },
    { role: 'content_editor', at: 'b1' },
    { role: 'content_approver', at: 'b1' },
  ]);
  for (const name of MEMBERS) await h.person(name, [], { host: 'public' });
  await enableModule(h.t.admin, 'a1', 'community', h.personId('admin'));
  await enableModule(h.t.admin, 'b1', 'community', h.personId('admin'));
});
afterAll(() => h.stop());

const words = { en: { title: 'Tajwid class', about: 'Bring your own copy of the Qur’an.' } };
const input = (over: Json = {}) => ({
  kind: 'class',
  audience: 'everyone',
  words,
  venue: 'Upstairs hall',
  access: 'Lift from the side entrance. Chairs at the back.',
  startDate: '2027-03-23',
  time: { time: '19:00' },
  minutes: 60,
  weeklyUntil: null,
  except: [],
  booking: { capacity: 2, maxSeats: 2, offerMinutes: 120 },
  ...over,
});
const staff = (method: string, path: string, as: string, body?: unknown, headers = {}) =>
  h.call(method, `${STAFF}${path}`, { as, headers, ...(body === undefined ? {} : { body }) });
const self = (method: string, path: string, as: string | null, body?: unknown, headers = {}) =>
  h.call(method, `/v1/me${path}`, {
    as,
    host: 'public',
    headers,
    ...(body === undefined ? {} : { body }),
  });
const visit = (url: string) => h.call('GET', url, { host: 'public' });
/** An approved event made directly in the database, for tests about what comes after. */
const dates = (over: Partial<EventFixture> = {}, site: SiteKey = 'a1') =>
  insertEvent(
    h.t.admin,
    site,
    { startDate: '2027-03-10', capacity: 1, ...over },
    { author: h.personId('writer'), approver: h.personId('checker') },
  );
const book = (as: string, dateId: string, over: Json = {}, headers = key()) =>
  self(
    'POST',
    '/bookings',
    as,
    { slug: 'example-north', dateId, seats: 1, queue: true, ...over },
    headers,
  );
const counter = (dateId: string, over: Json = {}, headers = key()) =>
  staff(
    'POST',
    `/event-dates/${dateId}/bookings`,
    'coordinator',
    { name: 'Walk-in guest', phone: null, seats: 1, queue: true, ...over },
    headers,
  );
const bookingOf = (r: { json: Json }) => r.json as unknown as BookingView;
const eventOf = (r: { json: Json }) => r.json as unknown as EventView;
const shiftOf = (r: { json: Json }) => r.json as unknown as ShiftView;
const items = <T>(r: { json: Json }) => r.json.items as T[];
const offer = (id: string, endsAt: string) =>
  atSite(h.t.admin, 'a1', (c) =>
    c.query(
      `update participation.registration set status = 'offered', offer_ends_at = $2 where id = $1`,
      [id, endsAt],
    ),
  );
const outbox = async (topic: string) =>
  (
    await h.t.admin.query<{ payload: Json }>(
      'select payload from ops.outbox where topic = $1 order by created_at',
      [topic],
    )
  ).rows.map((r) => r.payload);

describe('an event', () => {
  it('is public only after another person approves the version they read', async () => {
    const made = await staff('POST', '/events', 'writer', input(), key());
    expect(made.status, made.text).toBe(201);
    const { id } = eventOf(made);
    expect(eventOf(made).dates).toMatchObject([{ id: null, startsAt: '2027-03-23T19:00:00Z' }]);
    const approve = (as: string, version: number) =>
      staff('POST', `/events/${id}/approval`, as, { version });
    expect((await approve('writer', 1)).status).toBe(403);
    const changed = await staff('PUT', `/events/${id}`, 'writer', {
      from: 1,
      event: input({ venue: 'Main hall' }),
    });
    expect(eventOf(changed).version).toBe(2);
    expect((await approve('checker', 1)).json.code).toBe('changed_first');
    expect(items(await visit(NORTH))).toEqual([]);
    expect((await approve('checker', 2)).json.status).toBe('approved');
    expect((await approve('checker', 2)).status).toBe(200);
    expect(items(await visit(NORTH))).toMatchObject([
      { title: 'Tajwid class', venue: 'Main hall', date: '2027-03-23', cancelled: false },
    ]);
    expect(
      (await staff('PUT', `/events/${id}`, 'writer', { from: 2, event: input() })).json.code,
    ).toBe('already_approved');
    expect((await staff('DELETE', `/events/${id}`, 'writer')).json.code).toBe('already_approved');
  });

  it('keeps its local time in every week, across the clock change (C01)', async () => {
    const made = await staff(
      'POST',
      '/events',
      'writer',
      input({ weeklyUntil: '2027-04-06', except: ['2027-03-30'] }),
      key(),
    );
    const { id, version } = eventOf(made);
    const done = await staff('POST', `/events/${id}/approval`, 'checker', { version });
    // The clocks go forward on 28 March 2027. 19:00 stays 19:00 on the wall.
    expect(eventOf(done).dates.map((d) => d.startsAt.replace('.000', ''))).toEqual([
      '2027-03-23T19:00:00Z',
      '2027-04-06T18:00:00Z',
    ]);
  });

  it('refuses dates that cannot happen, and says which', async () => {
    const refused = async (over: Json) => {
      const r = await staff('POST', '/events', 'writer', input(over), key());
      expect(r.status, r.text).toBe(422);
      return (r.json.issues as { path: string }[]).map((i) => i.path);
    };
    expect(await refused({ startDate: '2027-03-28', time: { time: '01:30' } })).toEqual(['time']);
    expect(await refused({ startDate: '2027-10-31', time: { time: '01:30' } })).toEqual([
      'time.offset',
    ]);
    expect(await refused({ startDate: '2027-02-28' })).toEqual(['startDate']);
    expect(await refused({ weeklyUntil: '2027-03-01' })).toEqual(['weeklyUntil']);
    expect(await refused({ except: ['2027-03-24'] })).toEqual(['except']);
    const second = input({ startDate: '2027-10-31', time: { time: '01:30', offset: '+00:00' } });
    expect((await staff('POST', '/events', 'writer', second, key())).status).toBe(201);
  });

  it('gives each reader the reviewed language that exists', async () => {
    const [id] = await dates({ startDate: '2027-03-11', title: 'Sisters’ circle' });
    const one = await visit(`${NORTH}/${id}?language=ur`);
    expect(one.json).toMatchObject({ language: 'en', title: 'Sisters’ circle' });
    expect(one.headers.etag).toBeTruthy();
    expect((await visit(`/v1/public/mosques/example-central/events/${id}`)).status).toBe(404);
  });

  it('cancels one date, or that date and all later ones, and records each once', async () => {
    const ids = await dates({ startDate: '2027-04-01', weeklyUntil: '2027-04-22' });
    const cancel = (id: string | undefined, andLater: boolean, as = 'checker') =>
      staff('POST', `/event-dates/${id}/cancellation`, as, { andLater });
    expect((await cancel(ids[0], false, 'coordinator')).status).toBe(403);
    expect(eventOf(await cancel(ids[0], false)).dates.map((d) => d.cancelled)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(eventOf(await cancel(ids[2], true)).dates.map((d) => d.cancelled)).toEqual([
      true,
      false,
      true,
      true,
    ]);
    await cancel(ids[2], true);
    const { rows } = await h.t.admin.query<{ subject: string }>(
      `select subject from ops.audit where action = 'event.date_cancelled'`,
    );
    expect(rows.map((r) => r.subject).sort()).toEqual([ids[0], ids[2], ids[3]].sort());
    expect((await book('maryam', ids[0] ?? '')).json.code).toBe('event_cancelled');
    expect((await visit(`${NORTH}/${ids[0]}`)).json.cancelled).toBe(true);
  });
});

describe('a booking', () => {
  it('is the same booking when it is asked for twice', async () => {
    const [id = ''] = await dates({ capacity: 5 });
    const headers = key();
    const first = await book('maryam', id, {}, headers);
    expect(first.status, first.text).toBe(201);
    expect(bookingOf(first)).toMatchObject({ status: 'booked', event: { booking: { left: 4 } } });
    const again = [
      await book('maryam', id, {}, headers),
      await book('maryam', id),
      ...(await Promise.all([book('maryam', id), book('maryam', id)])),
    ];
    for (const r of again) expect(bookingOf(r).id).toBe(bookingOf(first).id);
    expect((await book('maryam', id, { seats: 2 })).json.code).toBe('already_booked');
    // A first request sent twice at the same moment, as an impatient tap does.
    const both = await Promise.all([book('yusuf', id), book('yusuf', id)]);
    expect(new Set(both.map((r) => bookingOf(r).id)).size).toBe(1);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
  });

  it('never oversells the last place, online and at the counter together (C02, C07)', async () => {
    const [id = ''] = await dates({ capacity: 1 });
    const people = Array.from({ length: 12 }, (_, i) => `crowd-${i}`);
    for (const p of people) await h.person(p, [], { host: 'public' });
    const results = await Promise.all([
      ...people.map((p) => book(p, id)),
      ...people.map((p) => counter(id, { name: `Guest ${p}` })),
    ]);
    const states = results.map((r) => bookingOf(r).status);
    expect(states.filter((s) => s === 'booked')).toHaveLength(1);
    expect(states.filter((s) => s === 'waiting')).toHaveLength(23);
    expect((await visit(`${NORTH}/${id}`)).json.booking).toMatchObject({ left: 0, waiting: 23 });
  });

  it('follows the same rules at the counter and online (C07)', async () => {
    const [full = ''] = await dates({ capacity: 1 });
    const [family = ''] = await dates({ capacity: 10, maxSeats: 4 });
    const [free = ''] = await dates({ startDate: '2027-03-12', capacity: null });
    const [past = ''] = await dates({ startDate: '2027-03-02' });
    await counter(full);
    await travel(36 * 3_600_000);
    try {
      const cases: [string, Json, number, string][] = [
        [full, { queue: false }, 409, 'full'],
        [family, { seats: 5 }, 422, 'too_many_places'],
        [free, {}, 422, 'no_booking_needed'],
        [past, {}, 409, 'event_started'],
      ];
      for (const [id, over, status, code] of cases)
        for (const r of [await book('hana', id, over), await counter(id, over)])
          expect([r.status, r.json.code]).toEqual([status, code]);
      expect((await visit(`${NORTH}/${full}`)).json.booking).toMatchObject({ left: 0, waiting: 0 });
    } finally {
      await travel(-36 * 3_600_000);
    }
  });

  it('can be cancelled by its owner until the start, and the place then belongs to the queue', async () => {
    const [id = ''] = await dates({ capacity: 1 });
    const mine = bookingOf(await book('maryam', id));
    const waiting = bookingOf(await book('yusuf', id));
    expect(waiting.status).toBe('waiting');
    const cancel = (as: string, booking: string) =>
      self('POST', `/bookings/${booking}/cancellation`, as);
    expect((await cancel('yusuf', mine.id)).status).toBe(404);
    expect(bookingOf(await cancel('maryam', mine.id)).status).toBe('cancelled');
    expect(bookingOf(await cancel('maryam', mine.id)).status).toBe('cancelled');
    // The free place belongs to the person who waited, not to whoever asks next.
    expect((await book('hana', id, { queue: false })).json.code).toBe('full');
    expect((await visit(`${NORTH}/${id}`)).json.booking).toMatchObject({ left: 0, waiting: 1 });
    await travel(20 * 86_400_000);
    expect((await cancel('yusuf', waiting.id)).json.code).toBe('event_started');
    await travel(-20 * 86_400_000);
  });

  it('holds an offered place until its time ends, and no longer (C03)', async () => {
    const [id = ''] = await dates({ capacity: 1, startDate: '2027-03-09' });
    const holder = bookingOf(await book('maryam', id));
    const next = bookingOf(await book('yusuf', id));
    const accept = (as: string, booking: string) =>
      self('POST', `/bookings/${booking}/acceptance`, as);
    expect((await accept('yusuf', next.id)).json.code).toBe('offer_ended');
    await self('POST', `/bookings/${holder.id}/cancellation`, 'maryam');
    await offer(next.id, '2027-03-01T11:00:00Z');
    expect((await accept('maryam', next.id)).status).toBe(404);
    await travel(2 * 3_600_000);
    expect((await accept('yusuf', next.id)).json.code).toBe('offer_ended');
    await travel(-1);
    expect(bookingOf(await accept('yusuf', next.id)).status).toBe('booked');
    expect(bookingOf(await accept('yusuf', next.id)).status).toBe('booked');
    await travel(1 - 2 * 3_600_000);
  });

  it('appears in the person’s own list and nowhere else', async () => {
    const mine = items<BookingView>(await self('GET', '/bookings?limit=100', 'hana'));
    const [id = ''] = await dates({ capacity: 3 });
    await book('hana', id);
    const after = items<BookingView & { site: { slug: string } }>(
      await self('GET', '/bookings?limit=100', 'hana'),
    );
    expect(after).toHaveLength(mine.length + 1);
    expect(after[0]).toMatchObject({ status: 'booked', site: { slug: 'example-north' } });
    expect((await self('GET', '/bookings', null)).status).toBe(401);
    // An event page asks only about its own date.
    const about = async (date: string) =>
      items<{ event: { id: string } }>(await self('GET', `/bookings?dateId=${date}`, 'hana'));
    expect((await about(id)).map((b) => b.event.id)).toEqual([id]);
    expect(await about(IDS.b1)).toEqual([]);
    // A staff cookie is no member session, and the member address does not exist on the staff host.
    expect((await h.call('GET', '/v1/me/bookings', { as: 'coordinator' })).status).toBe(404);
  });

  it('shows the coordinator a name, never an address or a member’s number', async () => {
    const [id = ''] = await dates({ capacity: 3 });
    await book('maryam', id);
    await counter(id, { name: 'Aunt Khadija', phone: '01632 960001' });
    const list = await staff('GET', `/event-dates/${id}/bookings`, 'coordinator');
    expect(items(list)).toMatchObject([
      { name: 'Person maryam', phone: null, atCounter: false },
      { name: 'Aunt Khadija', phone: '01632 960001', atCounter: true },
    ]);
    expect(list.text).not.toContain('@');
    for (const as of ['writer', 'checker', 'admin'])
      expect((await staff('GET', `/event-dates/${id}/bookings`, as)).status).toBe(403);
    expect((await staff('GET', `/event-dates/${id}/bookings`, 'central')).status).toBe(403);
    const elsewhere = `/v1/mosques/${IDS.b1}/event-dates/${id}/bookings`;
    expect((await h.call('GET', elsewhere, { as: 'central' })).status).toBe(404);
  });

  it('that the office makes or cancels is recorded with the person who did it', async () => {
    const [id = ''] = await dates({ capacity: 1 });
    const mine = bookingOf(await book('maryam', id));
    const guest = await counter(id);
    const gone = await staff('POST', `/bookings/${mine.id}/cancellation`, 'coordinator');
    expect(gone.json).toMatchObject({ status: 'cancelled', name: 'Person maryam' });
    const { rows } = await h.t.admin.query(
      `select action, subject from ops.audit where subject = any($1) and actor_id = $2 order by action`,
      [[mine.id, String(guest.json.id)], h.personId('coordinator')],
    );
    expect(rows).toEqual([
      { action: 'booking.cancelled', subject: mine.id },
      { action: 'booking.made', subject: guest.json.id },
    ]);
  });
});

describe('a shift', () => {
  const shift = (over: Json = {}) => ({
    role: 'Iftar kitchen',
    needs: 'Food hygiene certificate',
    meet: 'Kitchen door',
    date: '2027-03-15',
    time: { time: '16:00' },
    minutes: 180,
    people: 1,
    ...over,
  });
  const make = async (over: Json = {}) => {
    const r = await staff('POST', '/shifts', 'coordinator', shift(over), key());
    expect(r.status, r.text).toBe(201);
    return shiftOf(r);
  };
  const ask = (as: string, shiftId: string) =>
    self('POST', '/shifts', as, { slug: 'example-north', shiftId });
  const decide = (shiftId: string, helperId: string, decision: string, as = 'coordinator') =>
    staff('POST', `/shifts/${shiftId}/helpers/${helperId}`, as, { decision });

  it('is confirmed by the coordinator and never overfilled', async () => {
    const { id } = await make();
    const one = await ask('maryam', id);
    expect(one.status, one.text).toBe(201);
    expect((await ask('maryam', id)).json.id).toBe(one.json.id);
    const two = await ask('yusuf', id);
    expect((await decide(id, String(one.json.id), 'confirm', 'writer')).status).toBe(403);
    expect(shiftOf(await decide(id, String(one.json.id), 'confirm')).confirmed).toBe(1);
    expect((await decide(id, String(two.json.id), 'confirm')).json.code).toBe('shift_full');
    const shown = await staff('GET', '/shifts', 'coordinator');
    expect(shown.text).not.toContain('@');
    // A volunteer sees how many are still needed, not who the others are.
    const open = await self('GET', '/mosques/example-north/shifts', 'yusuf');
    expect(items(open)).toMatchObject([{ id, confirmed: 1, mine: { status: 'asked' } }]);
    expect(open.text).not.toContain('Person');
  });

  it('cannot overlap another shift of the same person, at any mosque (C04)', async () => {
    const { id } = await make({ date: '2027-03-16' });
    const other = await make({ date: '2027-03-16', time: { time: '18:59' } });
    const later = await make({ date: '2027-03-16', time: { time: '19:00' } });
    const away = await insertShift(
      h.t.admin,
      'b1',
      { startsAt: '2027-03-16T17:00:00Z', endsAt: '2027-03-16T18:00:00Z' },
      h.personId('central'),
    );
    const mine = await ask('hana', id);
    expect((await ask('hana', other.id)).json.code).toBe('shift_overlap');
    const elsewhere = { slug: 'example-central', shiftId: away };
    expect((await self('POST', '/shifts', 'hana', elsewhere)).json.code).toBe('shift_overlap');
    expect((await ask('hana', later.id)).status).toBe(201);
    await self('POST', `/shifts/${String(mine.json.id)}/withdrawal`, 'hana');
    expect((await ask('hana', other.id)).json.code).toBe('shift_overlap');
    expect((await self('POST', '/shifts', 'hana', elsewhere)).status).toBe(201);
    // Two taps on two overlapping shifts at the same moment: one of them wins.
    const pair = await Promise.all([ask('idris', id), ask('idris', other.id)]);
    expect(pair.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('can be left without a reason, and the coordinator can fill the gap', async () => {
    const { id } = await make({ date: '2027-03-17' });
    const mine = await ask('salma', id);
    await decide(id, String(mine.json.id), 'confirm');
    expect((await staff('POST', `/shifts/${id}/calls`, 'coordinator')).json.code).toBe(
      'shift_full',
    );
    const left = await self('POST', `/shifts/${String(mine.json.id)}/withdrawal`, 'salma');
    expect(left.json).toMatchObject({ status: 'withdrawn', shift: { confirmed: 0 } });
    expect((await self('POST', `/shifts/${String(mine.json.id)}/withdrawal`, 'hana')).status).toBe(
      404,
    );
    expect(await outbox('shift.gap')).toEqual([{ shiftId: id }]);
    const called = await staff('POST', `/shifts/${id}/calls`, 'coordinator');
    expect(called.status, called.text).toBe(200);
    // Who stepped back is not put on show.
    expect(shiftOf(called).helpers).toEqual([]);
    expect((await staff('POST', `/shifts/${id}/calls`, 'coordinator')).json.code).toBe(
      'called_recently',
    );
  });

  it('frees everyone when it is cancelled, and nobody can join after that', async () => {
    const { id } = await make({ date: '2027-03-18', people: 3 });
    const one = await ask('maryam', id);
    await decide(id, String(one.json.id), 'confirm');
    await ask('yusuf', id);
    const gone = shiftOf(await staff('POST', `/shifts/${id}/cancellation`, 'coordinator'));
    expect(gone).toMatchObject({ cancelled: true, confirmed: 0 });
    expect(gone.helpers.map((p) => p.status)).toEqual(['released', 'released']);
    expect((await staff('POST', `/shifts/${id}/cancellation`, 'coordinator')).status).toBe(200);
    expect((await ask('hana', id)).json.code).toBe('shift_closed');
  });

  it('cannot start at a time that does not exist or has passed', async () => {
    for (const over of [{ date: '2027-03-28', time: { time: '01:30' } }, { date: '2027-02-01' }])
      expect((await staff('POST', '/shifts', 'coordinator', shift(over), key())).status).toBe(422);
  });
});

describe('messages', () => {
  const choice = { orgId: IDS.orgA, topic: 'bookings', channel: 'email', wanted: true };
  const linkOf = async (as: string) =>
    (
      await h.t.admin.query<{ stop_token: string }>(
        'select stop_token from registry.consent where person_id = $1',
        [h.personId(as)],
      )
    ).rows[0]?.stop_token ?? '';

  it('are off until a person asks for them, by operator, topic and channel', async () => {
    expect((await self('GET', '/messages', 'maryam')).json).toEqual({
      items: [],
      operator: null,
      pushKey: null,
    });
    expect((await self('GET', '/messages?slug=example-north', 'maryam')).json.operator).toEqual({
      orgId: IDS.orgA,
      name: 'Example Trust A',
    });
    const on = await self('PUT', '/messages', 'maryam', choice);
    expect(on.json).toEqual({ ...choice, operator: 'Example Trust A' });
    expect(items(await self('GET', '/messages', 'maryam'))).toEqual([on.json]);
    expect(items(await self('GET', '/messages', 'yusuf'))).toEqual([]);
    const off = await self('PUT', '/messages', 'maryam', { ...choice, wanted: false });
    expect(off.json.wanted).toBe(false);
    const unknown = { ...choice, orgId: IDS.a1 };
    expect((await self('PUT', '/messages', 'maryam', unknown)).status).toBe(404);
  });

  it('stop with one request and no sign-in, but not because a link was opened (C05)', async () => {
    await self('PUT', '/messages', 'yusuf', choice);
    await self('PUT', '/messages', 'hana', choice);
    const url = `/v1/public/stop/${await linkOf('yusuf')}`;
    expect((await visit(url)).json.wanted).toBe(true);
    expect((await visit(url)).json.wanted).toBe(true);
    // A mail program sends this itself, from no page of ours.
    const stop = () =>
      h.server.inject({
        method: 'POST',
        url,
        headers: {
          host: 'localhost:3000',
          'content-type': 'application/x-www-form-urlencoded',
        },
        payload: 'List-Unsubscribe=One-Click',
      });
    expect((await stop()).json()).toMatchObject({ wanted: false });
    expect((await stop()).statusCode).toBe(200);
    expect(items<{ wanted: boolean }>(await self('GET', '/messages', 'yusuf'))[0]?.wanted).toBe(
      false,
    );
    expect(items<{ wanted: boolean }>(await self('GET', '/messages', 'hana'))[0]?.wanted).toBe(
      true,
    );
    expect((await visit(`/v1/public/stop/${'x'.repeat(43)}`)).status).toBe(404);
    expect(h.logs.join('')).not.toContain(await linkOf('yusuf'));
  });

  it('reach only browsers behind a known push service, and only their last user', async () => {
    const device = (host: string) => ({
      endpoint: `https://${host}/send/abc`,
      keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
    });
    const owners = async () =>
      (await h.t.admin.query('select person_id from identity.device')).rows.map(
        (r: { person_id: string }) => r.person_id,
      );
    for (const host of ['169.254.169.254', 'localhost', 'fcm.googleapis.com.example.org'])
      expect((await self('POST', '/devices', 'maryam', device(host))).status).toBe(400);
    const good = device('fcm.googleapis.com');
    expect((await self('POST', '/devices', 'maryam', good)).status).toBe(200);
    expect((await self('POST', '/devices', 'maryam', good)).status).toBe(200);
    expect(await owners()).toEqual([h.personId('maryam')]);
    await self('POST', '/devices', 'yusuf', good);
    expect(await owners()).toEqual([h.personId('yusuf')]);
    const { endpoint } = good;
    await self('POST', '/devices/removal', 'maryam', { endpoint });
    expect(await owners()).toHaveLength(1);
    await self('POST', '/devices/removal', 'yusuf', { endpoint });
    expect(await owners()).toEqual([]);
    for (let i = 0; i < 12; i++)
      await self('POST', '/devices', 'maryam', { ...good, endpoint: `${endpoint}${i}` });
    expect(await owners()).toHaveLength(10);
  });
});

describe('a mosque that has not switched this service on', () => {
  it('has none of it, for staff, members or visitors', async () => {
    await h.person('west', [
      { role: 'coordinator', at: 'a2' },
      { role: 'content_editor', at: 'a2' },
    ]);
    const west = `/v1/mosques/${IDS.a2}`;
    for (const path of ['/events', '/event-dates', '/shifts'])
      expect((await h.call('GET', west + path, { as: 'west' })).json.code).toBe('module_disabled');
    // The workspace leaves out the pages of a service that is off.
    const sites = async (as: string) => (await h.call('GET', '/v1/me', { as })).json.sites;
    expect(await sites('west')).toMatchObject([{ mosqueId: IDS.a2, services: [] }]);
    expect(await sites('coordinator')).toMatchObject([
      { mosqueId: IDS.a1, services: ['community'] },
    ]);
    const open = await self('GET', '/mosques/example-west/shifts', 'maryam');
    expect(open.json.code).toBe('module_disabled');
    expect((await visit('/v1/public/mosques/example-west')).json.services).toEqual([]);
    expect((await visit('/v1/public/mosques/example-north')).json.services).toEqual(['community']);
  });
});
