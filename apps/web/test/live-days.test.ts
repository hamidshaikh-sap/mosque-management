import { beforeEach, describe, expect, it } from 'vitest';
import type { DayInput } from '@mosque/domain';
import { FRIDAY, fridayInput, mustResolve, ordinaryInput } from '@mosque/domain/testing';
import { LiveDays, type DayCheck, type PublicDay } from '@/lib/live-days';

const ZONE = 'Europe/London';
const SAT = '2027-07-10';
const at = (time: string, date = FRIDAY) => Date.parse(`${date}T${time}+01:00`);
const MIN = 60_000;

const docFor = (input: DayInput, revision: number, sourceExpiresAt: string | null = null) => ({
  slug: 'north',
  siteName: 'Example North Mosque',
  locality: 'Northtown',
  phone: '01632 960101',
  date: input.date,
  zone: ZONE,
  revision,
  publishedAt: '2027-07-08T10:00:00.000Z',
  sourceExpiresAt,
  day: mustResolve(input),
});

/** A server, a device and the link between them, all under the test's control. */
class World {
  server = at('14:00');
  /** Device minus server, in ms. */
  skew = 0;
  mono = 1000;
  online = true;
  answer: ((url: string) => Response) | null = null;
  days = new Map<string, PublicDay | string>();
  stored: string | null = null;
  asked: { url: string; etag: string | null }[] = [];

  advance(ms: number, sleeping = false) {
    this.server += ms;
    if (!sleeping) this.mono += ms;
  }
  clock = () => ({ wall: this.server + this.skew, mono: this.mono });
  fetch = async (url: string, init: RequestInit) => {
    const etag = new Headers(init.headers).get('if-none-match');
    this.asked.push({ url, etag });
    if (!this.online) throw new TypeError('Failed to fetch');
    if (this.answer) return this.answer(url);
    const headers = { date: new Date(this.server).toUTCString() };
    const day = this.days.get(url.slice(-10)) ?? 'no_approved_day';
    if (typeof day === 'string')
      return new Response(JSON.stringify({ code: day }), {
        status: day === 'no_approved_day' || day === 'not_found' ? 404 : 410,
        headers: { ...headers, 'content-type': 'application/problem+json' },
      });
    const tag = `"r${day.revision}"`;
    if (etag === tag)
      return new Response(null, { status: 304, headers: { ...headers, etag: tag } });
    return Response.json(day, { headers: { ...headers, etag: tag } });
  };
  open(keep = false, initial: DayCheck[] = []) {
    return new LiveDays({
      slug: 'north',
      zone: ZONE,
      initial,
      fetch: this.fetch,
      clock: this.clock,
      storage: keep ? { read: () => this.stored, write: (v) => void (this.stored = v) } : null,
    });
  }
}

let w: World;
beforeEach(() => {
  w = new World();
  w.days.set(FRIDAY, docFor(fridayInput(), 7));
  w.days.set(SAT, docFor(ordinaryInput(SAT), 1));
});
const iqamah = (live: LiveDays) => live.view().next?.next?.congregation?.local;

describe('the Friday correction', () => {
  it('shows 14:30, then 14:45 on the first check after revision 8', async () => {
    const live = w.open();
    expect(live.view().status).toBe('waiting');
    expect(await live.check()).toBe(true);
    expect([live.view().status, iqamah(live)]).toEqual(['current', '14:30']);
    w.days.set(FRIDAY, docFor(fridayInput('14:30', '14:45'), 8));
    w.advance(30_000);
    await live.check();
    expect([live.view().doc?.revision, iqamah(live)]).toEqual([8, '14:45']);
  });

  it('asks with the tag it holds and stays current on 304', async () => {
    const live = w.open();
    await live.check();
    w.advance(50_000);
    await live.check();
    expect(w.asked.at(-1)?.etag ?? w.asked.at(-2)?.etag).toBeTruthy();
    w.advance(50_000);
    expect(live.view().status).toBe('current');
  });
});

describe('without the server', () => {
  it('stops saying current at 60 seconds and hides after six hours', async () => {
    const live = w.open();
    await live.check();
    w.online = false;
    w.advance(59_999);
    expect(live.view().status).toBe('current');
    w.advance(1);
    expect(await live.check()).toBe(false);
    expect(live.view()).toMatchObject({ status: 'stale', checkedAt: at('14:00') });
    expect(iqamah(live)).toBe('14:30');
    w.advance(6 * 60 * MIN - MIN - 1);
    expect(live.view().status).toBe('stale');
    w.advance(1);
    expect(live.view()).toMatchObject({
      status: 'hidden',
      reason: 'unverified_too_long',
      doc: null,
      next: null,
    });
  });

  it('hides today at local midnight and shows tomorrow only from its own approved record', async () => {
    w.server = at('22:00');
    const live = w.open();
    await live.check();
    w.online = false;
    w.advance(2 * 60 * MIN - 1);
    expect(live.view().date).toBe(FRIDAY);
    w.advance(1);
    expect(live.view()).toMatchObject({ date: SAT, status: 'stale' });
    expect(live.view().doc?.date).toBe(SAT);

    const unapproved = new World();
    unapproved.server = at('22:00');
    unapproved.days.set(FRIDAY, docFor(fridayInput(), 7));
    const other = unapproved.open();
    await other.check();
    unapproved.online = false;
    unapproved.advance(2 * 60 * MIN);
    // Two hours ago nothing was approved for Saturday. That may have changed since.
    expect(other.view()).toMatchObject({ status: 'waiting', reason: null, doc: null });
    unapproved.online = true;
    await other.check();
    expect(other.view()).toMatchObject({ status: 'empty', reason: 'not_approved', doc: null });
    unapproved.advance(MIN);
    expect(other.view().status).toBe('waiting');
  });

  it('hides at the end of the source, to the millisecond', async () => {
    w.days.set(FRIDAY, docFor(fridayInput(), 7, new Date(at('14:10')).toISOString()));
    const live = w.open();
    await live.check();
    w.online = false;
    w.advance(10 * MIN - 1);
    expect(live.view().status).toBe('stale');
    w.advance(1);
    expect(live.view()).toMatchObject({ status: 'hidden', reason: 'source_expired' });
  });
});

describe('contact', () => {
  it.each([
    ['day_withdrawn', 'withdrawn'],
    ['source_expired', 'source_expired'],
    ['not_found', 'not_listed'],
    ['no_approved_day', 'not_approved'],
  ])('clears the times when the server says %s', async (code, reason) => {
    const live = w.open();
    await live.check();
    w.days.set(FRIDAY, code);
    await live.check();
    expect(live.view()).toMatchObject({ status: 'empty', reason, doc: null, next: null });
    w.days.set(FRIDAY, docFor(fridayInput(), 9));
    await live.check();
    expect(live.view().doc?.revision).toBe(9);
  });

  it.each([
    ['a login page', () => new Response('<html>', { headers: { 'content-type': 'text/html' } })],
    ['a plain 404', () => new Response('nope', { status: 404 })],
    ['a 404 in another format', () => Response.json({ code: 'not_found' }, { status: 404 })],
    [
      'a server fault',
      () =>
        new Response('{}', {
          status: 503,
          headers: { 'content-type': 'application/problem+json' },
        }),
    ],
    ['another mosque', () => Response.json({ ...docFor(fridayInput(), 9), slug: 'west' })],
    ['another date', () => Response.json(docFor(ordinaryInput('2027-07-11'), 9))],
    ['broken JSON', () => new Response('{', { headers: { 'content-type': 'application/json' } })],
  ])('does not count %s as a successful check', async (_, answer) => {
    const live = w.open();
    await live.check();
    w.answer = () => {
      const r = answer();
      r.headers.set('date', new Date(w.server).toUTCString());
      return r;
    };
    w.advance(61_000);
    expect(await live.check()).toBe(false);
    expect(live.view()).toMatchObject({ status: 'stale' });
    expect(live.view().doc?.revision).toBe(7);
  });

  it('ignores an answer with no server time', async () => {
    w.answer = (url) => Response.json(w.days.get(url.slice(-10)));
    const live = w.open();
    expect(await live.check()).toBe(false);
    expect(live.view().status).toBe('waiting');
  });

  it('does not take "unchanged" for an answer when it holds nothing to compare', async () => {
    w.days.set(FRIDAY, 'day_withdrawn');
    const live = w.open();
    await live.check();
    w.answer = () =>
      new Response(null, { status: 304, headers: { date: new Date(w.server).toUTCString() } });
    expect(await live.check()).toBe(false);
  });

  it('asks once when several triggers arrive together', async () => {
    const live = w.open();
    await Promise.all([live.check(), live.check(), live.check()]);
    expect(w.asked).toHaveLength(2);
  });
});

describe('the device clock', () => {
  it.each([5 * MIN, -5 * MIN])('hides the times when it is wrong by %i ms', async (skew) => {
    w.skew = skew;
    const live = w.open();
    await live.check();
    expect(live.view()).toMatchObject({ status: 'hidden', reason: 'clock_untrusted', doc: null });
    w.skew = 0;
    await live.check();
    expect(live.view().status).toBe('current');
  });
  it('hides the times when somebody turns it back after a check', async () => {
    const live = w.open();
    await live.check();
    w.advance(10 * MIN);
    w.skew = -9 * MIN;
    expect(live.view()).toMatchObject({ status: 'hidden', reason: 'clock_untrusted' });
  });
  it('accepts a device that slept, and says the check is old', async () => {
    const live = w.open();
    await live.check();
    w.advance(20 * MIN, true);
    expect(live.view().status).toBe('stale');
  });
});

describe('the evening', () => {
  it('takes the next congregation from tomorrow’s approved day', async () => {
    w.server = at('23:30');
    const live = w.open();
    await live.check();
    expect(live.view().next?.next).toMatchObject({ kind: 'fajr', date: SAT });
    expect(live.view().status).toBe('current');
    expect(live.view().tomorrow?.date).toBe(SAT);
  });
  it('says tomorrow is not approved, and separately when nobody could ask', async () => {
    w.server = at('23:30');
    w.days.delete(SAT);
    const live = w.open();
    await live.check();
    expect(live.view()).toMatchObject({
      tomorrowKnown: true,
      next: { reason: 'tomorrow_not_approved' },
    });

    const [today] = [w.days.get(FRIDAY)];
    w.answer = (url) => {
      if (url.endsWith(SAT)) throw new TypeError('lost');
      return Response.json(today, { headers: { date: new Date(w.server).toUTCString() } });
    };
    const partial = w.open();
    expect(await partial.check()).toBe(false);
    expect(partial.view()).toMatchObject({
      status: 'stale',
      tomorrowKnown: false,
      next: { next: null },
    });
  });
  it('forgets tomorrow after six hours without an answer about it, though today is fresh', async () => {
    w.server = at('17:15');
    const live = w.open();
    await live.check();
    const today = w.days.get(FRIDAY);
    w.answer = (url) => {
      if (url.endsWith(SAT)) throw new TypeError('lost');
      return Response.json(today, { headers: { date: new Date(w.server).toUTCString() } });
    };
    w.advance(6 * 60 * MIN);
    await live.check();
    expect(live.view()).toMatchObject({ date: FRIDAY, tomorrowKnown: false, next: { next: null } });
    // A screen may not keep showing tomorrow's times once nobody can say they still hold.
    expect(live.view().tomorrow).toBeNull();
  });
});

describe('a saved mosque', () => {
  it('opens offline after a restart with the age of the last check, not a fresh one', async () => {
    await w.open(true).check();
    w.online = false;
    w.advance(20 * MIN);
    w.mono = 5;
    const again = w.open(true);
    expect(again.view()).toMatchObject({ status: 'stale', checkedAt: at('14:00') });
    expect(iqamah(again)).toBe('14:30');
    w.advance(6 * 60 * MIN);
    expect(w.open(true).view().status).toBe('hidden');
  });
  it('keeps nothing unless asked, and ignores storage from another mosque or a broken one', async () => {
    await w.open(false).check();
    expect(w.stored).toBeNull();
    for (const bad of [
      '{',
      '[]',
      '{"slug":"west","checks":[]}',
      JSON.stringify({
        slug: 'west',
        checks: [{ date: FRIDAY, outcome: 'withdrawn', doc: null, serverTime: 1, wall: 1 }],
      }),
      '{"slug":"north","checks":[{"date":1}]}',
    ]) {
      w.stored = bad;
      expect(w.open(true).view().status).toBe('waiting');
    }
  });
  it('prefers the newer of the saved answer and the page it arrived with', async () => {
    const page: DayCheck = {
      date: FRIDAY,
      outcome: 'day',
      doc: docFor(fridayInput(), 6),
      etag: '"r6"',
      serverTime: at('13:00'),
      wall: at('13:00'),
      mono: null,
    };
    await w.open(true).check();
    expect(w.open(true, [page]).view().doc?.revision).toBe(7);
    w.advance(MIN);
    const drawn = { serverTime: w.server, wall: w.server };
    const later = { ...page, doc: docFor(fridayInput(), 8), ...drawn };
    expect(w.open(true, [later]).view().doc?.revision).toBe(8);
  });
});
