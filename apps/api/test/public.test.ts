import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FRIDAY, fridayInput } from '@mosque/domain/testing';
import { insertPublishedDay } from '@mosque/db/testing';
import { IDS, startHarness, type Harness } from './harness.js';

let h: Harness;
const get = (url: string, headers: Record<string, string> = {}) =>
  h.call('GET', url, { host: 'public', headers });
let people: { author: string; approver: string };
/** Put the example Friday live and return its new revision. */
const publish = (khutbah?: string, iqamah?: string) =>
  insertPublishedDay(h.t.admin, 'a1', fridayInput(khutbah, iqamah), people, { at: h.now() });
const withdraw = () =>
  insertPublishedDay(h.t.admin, 'a1', { withdraw: FRIDAY }, people, { at: h.now() });
const DAY = `/v1/public/mosques/example-north/days/${FRIDAY}`;
/** 14:00 in London on the example Friday. */
const TWO = new Date('2027-07-09T13:00:00Z');

beforeAll(async () => {
  h = await startHarness({ at: TWO });
  people = { author: await h.person('author'), approver: await h.person('approver') };
  await publish();
});
afterAll(() => h.stop());

describe('the directory', () => {
  it('shows the next congregation for each mosque and says when nothing is approved', async () => {
    const { json, headers } = await get('/v1/public/mosques');
    const items = json.items as {
      slug: string;
      localDate: string;
      congregation: { reason: string; next: { congregation: { local: string } } | null };
    }[];
    expect(items.map((i) => i.slug)).toEqual(['example-central', 'example-north', 'example-west']);
    const north = items.find((i) => i.slug === 'example-north');
    expect(north?.localDate).toBe(FRIDAY);
    expect(north?.congregation.next?.congregation.local).toBe('14:30');
    const west = items.find((i) => i.slug === 'example-west');
    expect(west?.congregation).toMatchObject({ next: null, reason: 'today_not_approved' });
    // The answer moves with the clock, so no cache may keep it.
    expect(headers['cache-control']).toBe('no-store');
  });

  it.each([
    ['name in any case', 'NORTH mosque', ['example-north']],
    ['part of a name', 'mith', ['example-central']],
    ['nothing that matches', 'zzz', []],
    ['only punctuation', '%', []],
    ['a wildcard is an ordinary character', 'n_rth', []],
  ])('finds by %s', async (_, q, expected) => {
    const { status, json } = await get(`/v1/public/mosques?q=${encodeURIComponent(q)}`);
    expect(status).toBe(200);
    expect((json.items as { slug: string }[]).map((i) => i.slug)).toEqual(expected);
  });

  it('uses only the district of a full postcode and never logs what was typed', async () => {
    const { rows } = await h.t.admin.query<{ outward: string; slug: string }>(
      'select outward, slug from pub.site order by slug',
    );
    const target = rows[0];
    if (!target) throw new Error('no site');
    const same = rows.filter((r) => r.outward === target.outward).map((r) => r.slug);
    const typed = `${target.outward} 9ZZ`;
    const { json } = await get(`/v1/public/mosques?q=${encodeURIComponent(typed)}`);
    expect((json.items as { slug: string }[]).map((i) => i.slug)).toEqual(same);
    expect(h.logs.join('\n')).not.toMatch(/9ZZ|q=/);
  });

  it('matches a facility only when it is confirmed', async () => {
    const list = async (q: string) =>
      ((await get(`/v1/public/mosques?${q}`)).json.items as { slug: string }[]).map((i) => i.slug);
    const set = (slug: string, value: string) =>
      h.t.admin.query(
        `update pub.site set facilities = facilities || jsonb_build_object('stepFreeAccess', $2::text) where slug = $1`,
        [slug, value],
      );
    await set('example-north', 'yes');
    await set('example-west', 'unknown');
    await set('example-central', 'no');
    expect(await list('stepFreeAccess=yes')).toEqual(['example-north']);
    expect((await get('/v1/public/mosques?stepFreeAccess=no')).status).toBe(400);
  });

  it('pages without skipping or repeating a mosque', async () => {
    const seen: string[] = [];
    let cursor = '';
    for (let i = 0; i < 5; i++) {
      const { json } = await get(`/v1/public/mosques?limit=1${cursor && `&cursor=${cursor}`}`);
      seen.push(...(json.items as { slug: string }[]).map((x) => x.slug));
      if (json.nextCursor === null) break;
      cursor = json.nextCursor as string;
    }
    expect(seen).toEqual(['example-central', 'example-north', 'example-west']);
    const altered = Buffer.from('not a slug').toString('base64url');
    expect((await get(`/v1/public/mosques?cursor=${altered}`)).status).toBe(400);
  });
});

describe('one approved day', () => {
  it('changes its tag with a correction and answers 304 while nothing changed', async () => {
    const first = await get(DAY);
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ slug: 'example-north', date: FRIDAY, revision: 1 });
    expect(first.headers['cache-control']).toBe('public, no-cache');
    const tag = String(first.headers.etag);
    const again = await get(DAY, { 'if-none-match': tag });
    expect([again.status, again.text, again.headers.etag]).toEqual([304, '', tag]);
    expect((await get(DAY, { 'if-none-match': `"other", W/${tag}` })).status).toBe(304);

    await publish('14:30', '14:45');
    const corrected = await get(DAY, { 'if-none-match': tag });
    expect(corrected.status).toBe(200);
    expect(corrected.json.revision).toBe(2);
    expect(corrected.headers.etag).not.toBe(tag);
    const { json } = await get('/v1/public/mosques?q=northtown');
    expect(json.items).toMatchObject([
      {
        congregation: {
          next: { kind: 'jumuah', seq: 2, congregation: { local: '14:45' } },
        },
      },
    ]);
  });

  it('changes its tag when the office number changes, since screens show it', async () => {
    const tag = String((await get(DAY)).headers.etag);
    await h.t.admin.query(
      `update pub.site set phone = '01632 960999' where slug = 'example-north'`,
    );
    const now = await get(DAY, { 'if-none-match': tag });
    expect([now.status, now.json.phone]).toEqual([200, '01632 960999']);
  });

  it('tells a screen to clear a withdrawn day even when the screen holds a current tag', async () => {
    const tag = String((await get(DAY)).headers.etag);
    await withdraw();
    const gone = await get(DAY, { 'if-none-match': tag });
    expect([gone.status, gone.json.code]).toEqual([410, 'day_withdrawn']);
    expect(gone.text).not.toMatch(/14:45|13:30/);
    // A shared cache may keep 404 and 410 by default, which would hide a restored day.
    expect(gone.headers['cache-control']).toBe('no-store');
    const { json } = await get('/v1/public/mosques?q=northtown');
    expect(json.items).toMatchObject([
      { congregation: { next: null, reason: 'today_not_approved' } },
    ]);
    await publish();
    expect((await get(DAY)).status).toBe(200);
  });

  it('stops at the end of the approved source, in the day and in the directory', async () => {
    const at = h.now();
    await insertPublishedDay(h.t.admin, 'a1', fridayInput(), people, { at, sourceExpiresAt: TWO });
    const ended = await get(DAY);
    expect([ended.status, ended.json.code]).toEqual([410, 'source_expired']);
    const { json } = await get('/v1/public/mosques?q=northtown');
    expect(json.items).toMatchObject([{ congregation: { next: null } }]);
    await publish();
    expect((await get(DAY)).status).toBe(200);
  });

  it('has no entry for a day nobody approved, and refuses a date that does not exist', async () => {
    const none = await get('/v1/public/mosques/example-north/days/2027-07-10');
    expect([none.status, none.json.code]).toEqual([404, 'no_approved_day']);
    expect(none.headers['cache-control']).toBe('no-store');
    expect((await get('/v1/public/mosques/example-north/days/2027-02-30')).status).toBe(400);
    expect((await get('/v1/public/mosques/nowhere/days/2027-07-09')).status).toBe(404);
  });
});

describe('a hidden mosque', () => {
  it('disappears from every public address at once', async () => {
    await h.t.admin.query(`update pub.site set visible = false where slug = 'example-north'`);
    for (const url of ['', `/days/${FRIDAY}`, '/notices'])
      expect((await get(`/v1/public/mosques/example-north${url}`)).status, url).toBe(404);
    const { json } = await get('/v1/public/mosques');
    expect((json.items as { slug: string }[]).map((i) => i.slug)).toEqual([
      'example-central',
      'example-west',
    ]);
    await h.t.admin.query(`update pub.site set visible = true where slug = 'example-north'`);
  });
});

describe('visit information', () => {
  it('shows public details and nothing internal', async () => {
    const { json, headers } = await get('/v1/public/mosques/example-north');
    expect(json).toMatchObject({ slug: 'example-north', zone: 'Europe/London' });
    expect(JSON.stringify(json)).not.toContain(IDS.a1);
    expect(JSON.stringify(json)).not.toContain(IDS.orgA);
    const again = await get('/v1/public/mosques/example-north', {
      'if-none-match': String(headers.etag),
    });
    expect(again.status).toBe(304);
  });
});

describe('the mosque’s logo', () => {
  const PNG = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('rest of the picture'),
  ]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
  const upload = (as: string, mediaType: string, image: Buffer) =>
    h.call('PUT', `/v1/mosques/${IDS.a1}/logo`, {
      as,
      body: { mediaType, image: image.toString('base64') },
    });
  const site = async () => (await get('/v1/public/mosques/example-north')).json;
  beforeAll(async () => {
    await h.person('logo-admin', [{ role: 'site_admin', at: 'a1' }]);
    await h.person('logo-editor', [{ role: 'content_editor', at: 'a1' }]);
  });

  it('has none until the site administrator adds one', async () => {
    expect((await site()).logo).toBeNull();
    expect((await get('/v1/public/mosques/example-north/logo')).status).toBe(404);
    expect((await upload('logo-editor', 'image/png', PNG)).status).toBe(403);
    expect((await site()).logo).toBeNull();
  });

  it('shows the image as it was sent, under an address that changes with each new logo', async () => {
    const first = await upload('logo-admin', 'image/png', PNG);
    expect(first.status).toBe(200);
    expect(first.json.logo).toBe(`/v1/mosques/${IDS.a1}/logo?v=1`);
    const shown = (await site()).logo as string;
    expect(shown).toBe('/v1/public/mosques/example-north/logo?v=1');
    const image = await get(shown);
    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.headers['x-content-type-options']).toBe('nosniff');
    expect(image.raw.equals(PNG)).toBe(true);
    expect((await get(shown, { 'if-none-match': String(image.headers.etag) })).status).toBe(304);

    await upload('logo-admin', 'image/jpeg', JPEG);
    expect((await site()).logo).toBe('/v1/public/mosques/example-north/logo?v=2');
    const after = await get('/v1/public/mosques/example-north/logo');
    expect([after.headers['content-type'], after.raw.equals(JPEG)]).toEqual(['image/jpeg', true]);
    const staff = await h.call('GET', `/v1/mosques/${IDS.a1}/logo`, { as: 'logo-editor' });
    expect(staff.raw.equals(JPEG)).toBe(true);
  });

  it('refuses a file that is not the image it claims to be, and keeps the logo there was', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    for (const [type, image] of [
      ['image/png', svg],
      ['image/png', JPEG],
      ['image/svg+xml', svg],
    ] as const) {
      const res = await upload('logo-admin', type, image);
      expect(res.status, type).toBe(400);
    }
    const big = await upload(
      'logo-admin',
      'image/png',
      Buffer.concat([PNG, Buffer.alloc(200 * 1024)]),
    );
    expect(big.status).toBe(400);
    expect((await site()).logo).toBe('/v1/public/mosques/example-north/logo?v=2');
  });

  it('goes with the mosque when it is hidden, and is gone once removed', async () => {
    await h.t.admin.query(`update pub.site set visible = false where slug = 'example-north'`);
    expect((await get('/v1/public/mosques/example-north/logo')).status).toBe(404);
    await h.t.admin.query(`update pub.site set visible = true where slug = 'example-north'`);

    const removed = await h.call('DELETE', `/v1/mosques/${IDS.a1}/logo`, { as: 'logo-admin' });
    expect(removed.json.logo).toBeNull();
    expect((await site()).logo).toBeNull();
    expect((await get('/v1/public/mosques/example-north/logo')).status).toBe(404);
    const { rows } = await h.t.admin.query<{ action: string }>(
      `select action from ops.audit where action like 'site.logo%' order by id`,
    );
    expect(rows.map((r) => r.action)).toEqual([
      'site.logo_changed',
      'site.logo_changed',
      'site.logo_removed',
    ]);
  });
});
