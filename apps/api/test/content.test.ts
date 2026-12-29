import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, startHarness, type Harness } from './harness.js';

let h: Harness;
let n = 0;
const key = () => ({ 'idempotency-key': `notice-key-${String(++n).padStart(12, '0')}` });
const SITE = `/v1/mosques/${IDS.a1}/notices`;
const input = (over: object = {}) => ({
  title: 'Car park closed on Friday',
  body: 'Please use the side street. The step-free entrance stays open.',
  urgent: false,
  validFrom: '2027-07-08T09:00:00Z',
  validUntil: '2027-07-10T09:00:00Z',
  owner: 'Office',
  ...over,
});

beforeAll(async () => {
  h = await startHarness({ at: new Date('2027-07-08T10:00:00Z') });
  await h.person('writer', [{ role: 'content_editor', at: 'a1' }]);
  await h.person('writer2', [{ role: 'content_editor', at: 'a1' }]);
  await h.person('checker', [{ role: 'content_approver', at: 'a1' }]);
  await h.person('both', [
    { role: 'content_editor', at: 'a1' },
    { role: 'content_approver', at: 'a1' },
  ]);
  await h.person('b1-both', [
    { role: 'content_editor', at: 'b1' },
    { role: 'content_approver', at: 'b1' },
  ]);
  await h.person('timetable', [{ role: 'timetable_approver', at: 'a1' }]);
});
afterAll(() => h.stop());

type Text = { language: string; version: number; status: string; outdated: boolean };
const create = (as = 'writer', over: object = {}, headers = key()) =>
  h.call('POST', SITE, { as, headers, body: input(over) });
const put = (id: string, language: string, from: number, as = 'writer', over: object = {}) =>
  h.call('PUT', `${SITE}/${id}/texts/${language}`, {
    as,
    body: { title: 'عنوان', body: 'نص للاختبار فقط', from, ...over },
  });
const approve = (id: string, language: string, version: number, as = 'checker') =>
  h.call('POST', `${SITE}/${id}/texts/${language}/approval`, { as, body: { version } });
const withdraw = (id: string, as = 'checker') => h.call('POST', `${SITE}/${id}/withdrawal`, { as });
const shown = async (language = 'en', slug = 'example-north') =>
  (
    await h.call('GET', `/v1/public/mosques/${slug}/notices?language=${language}`, {
      host: 'public',
    })
  ).json.items as { id: string; language: string; title: string; urgent: boolean }[];
const idOf = (r: { json: Record<string, unknown> }) => String(r.json.id);
const texts = (r: { json: Record<string, unknown> }) => r.json.texts as Text[];

describe('a notice', () => {
  it('is public only after a different person approves the words they read', async () => {
    const made = await create();
    expect(made.status).toBe(201);
    const id = idOf(made);
    expect(await shown()).toEqual([]);
    expect((await approve(id, 'en', 1, 'writer')).status).toBe(403);
    expect((await approve(id, 'en', 1, 'timetable')).status).toBe(403);
    const ok = await approve(id, 'en', 1);
    expect([ok.status, ok.json.status]).toEqual([200, 'approved']);
    expect(await shown()).toMatchObject([
      { id, language: 'en', title: 'Car park closed on Friday' },
    ]);
    // A lost answer is repeated safely; a second approver is told it is done.
    expect((await approve(id, 'en', 1)).status).toBe(200);
    expect((await approve(id, 'en', 1, 'both')).json.code).toBe('already_approved');
    expect((await withdraw(id)).json.status).toBe('withdrawn');
    expect(await shown()).toEqual([]);
  });

  it('cannot be approved by anyone who wrote part of it', async () => {
    const id = idOf(await create('both'));
    expect((await approve(id, 'en', 1, 'both')).json.code).toBe('own_text');
    // Another person fixing a comma does not turn the first author into a reviewer.
    expect(
      (await put(id, 'en', 1, 'writer', { title: 'Car park closed', body: 'Shut.' })).status,
    ).toBe(200);
    expect((await approve(id, 'en', 2, 'both')).json.code).toBe('own_text');
    expect((await approve(id, 'en', 2)).status).toBe(200);
    await withdraw(id);
  });

  it('is approved at the version that was read, and is fixed afterwards', async () => {
    const id = idOf(await create());
    expect(
      (await put(id, 'en', 1, 'writer2', { title: 'Changed', body: 'New words.' })).status,
    ).toBe(200);
    expect((await approve(id, 'en', 1)).status).toBe(412);
    expect((await put(id, 'en', 1, 'writer')).status).toBe(412);
    expect((await approve(id, 'en', 2)).status).toBe(200);
    expect((await put(id, 'en', 2)).json.code).toBe('already_approved');
    expect(await shown()).toMatchObject([{ title: 'Changed' }]);
    await withdraw(id);
  });

  it('answers a repeated create once and refuses changed details under the same key', async () => {
    const headers = key();
    const first = await create('writer', {}, headers);
    const again = await create('writer', {}, headers);
    expect(idOf(again)).toBe(idOf(first));
    expect((await create('writer', { title: 'Other' }, headers)).status).toBe(409);
    await withdraw(idOf(first));
  });

  it.each([
    ['ends before it starts', { validUntil: '2027-07-08T08:00:00Z' }],
    [
      'has already ended',
      { validFrom: '2027-07-01T09:00:00Z', validUntil: '2027-07-08T10:00:00Z' },
    ],
    ['runs for years', { validUntil: '2029-07-08T10:00:00Z' }],
  ])('is refused when it %s', async (_, over) => {
    const res = await create('writer', over);
    expect([res.status, res.json.code]).toEqual([422, 'invalid_dates']);
  });

  it('shows only between its dates and puts urgent notices first', async () => {
    const validUntil = '2027-07-08T10:10:00Z';
    const ids: string[] = [];
    for (const over of [
      { title: 'Later', validFrom: '2027-07-08T10:05:00Z' },
      { title: 'Plain' },
      { title: 'Urgent', urgent: true, validFrom: '2027-07-01T09:00:00Z' },
    ])
      ids.push(idOf(await create('writer', { validUntil, ...over })));
    for (const id of ids) expect((await approve(id, 'en', 1)).status).toBe(200);
    const titles = async () => (await shown()).map((i) => i.title);
    const before = h.now();
    try {
      expect(await titles()).toEqual(['Urgent', 'Plain']);
      h.setNow(new Date('2027-07-08T10:05:00Z'));
      expect(await titles()).toEqual(['Urgent', 'Later', 'Plain']);
      h.setNow(new Date(validUntil));
      expect(await titles()).toEqual([]);
      expect((await put(ids[1] ?? '', 'ar', 0)).json.code).toBe('notice_ended');
    } finally {
      h.setNow(before);
    }
    for (const id of ids) await withdraw(id);
  });
});

describe('a translation', () => {
  it('waits for the English, needs its own reviewer and never hides the English', async () => {
    const id = idOf(await create());
    expect((await put(id, 'ar', 0, 'both')).status).toBe(200);
    expect((await approve(id, 'ar', 1)).json.code).toBe('english_first');
    await approve(id, 'en', 1);
    expect(await shown('ar')).toMatchObject([{ id, language: 'en' }]);
    expect((await approve(id, 'ar', 1, 'both')).json.code).toBe('own_text');
    expect((await approve(id, 'ar', 1)).status).toBe(200);
    expect(await shown('ar')).toMatchObject([{ id, language: 'ar', title: 'عنوان' }]);
    expect(await shown('en')).toMatchObject([{ id, language: 'en' }]);
    expect(await shown('ur')).toMatchObject([{ id, language: 'en' }]);
    await withdraw(id);
    expect(await shown('ar')).toEqual([]);
  });

  it('must be written again when the English changes after it', async () => {
    const id = idOf(await create());
    await put(id, 'ur', 0);
    const edited = await put(id, 'en', 1, 'writer', { title: 'New title', body: 'New words.' });
    expect(texts(edited).find((t) => t.language === 'ur')?.outdated).toBe(true);
    await approve(id, 'en', 2);
    expect((await approve(id, 'ur', 1)).json.code).toBe('translation_outdated');
    await put(id, 'ur', 1);
    expect((await approve(id, 'ur', 2)).status).toBe(200);
    await withdraw(id);
  });
});

describe('at the same moment', () => {
  it('an approval and an edit never publish unread words', async () => {
    for (let i = 0; i < 6; i++) {
      const id = idOf(await create());
      const [a, e] = await Promise.all([
        approve(id, 'en', 1),
        put(id, 'en', 1, 'writer2', { title: 'Sneaked in', body: 'Unread.' }),
      ]);
      expect([a.status, e.status].sort()).toEqual(a.status === 200 ? [200, 409] : [200, 412]);
      expect((await shown()).map((s) => s.title)).toEqual(
        a.status === 200 ? ['Car park closed on Friday'] : [],
      );
      await withdraw(id);
    }
  });

  it('a withdrawal always wins over an approval in the end', async () => {
    for (let i = 0; i < 6; i++) {
      const id = idOf(await create());
      await Promise.all([approve(id, 'en', 1), withdraw(id, 'writer')]);
      expect(await shown()).toEqual([]);
    }
  });
});

describe('other mosques', () => {
  it('cannot read, edit, approve or remove this mosque’s notices', async () => {
    const id = idOf(await create());
    await approve(id, 'en', 1);
    const other = `/v1/mosques/${IDS.b1}/notices/${id}`;
    for (const [method, url, body] of [
      ['GET', SITE, undefined],
      ['POST', `${SITE}/${id}/withdrawal`, undefined],
      ['POST', `${SITE}/${id}/texts/en/approval`, { version: 1 }],
    ] as const)
      expect((await h.call(method, url, { as: 'b1-both', body })).status, url).toBe(403);
    // Naming their own mosque with our notice finds nothing.
    for (const [method, url, body] of [
      ['POST', `${other}/withdrawal`, undefined],
      ['POST', `${other}/texts/en/approval`, { version: 1 }],
      ['PUT', `${other}/texts/ar`, { title: 'x', body: 'y', from: 0 }],
    ] as const)
      expect((await h.call(method, url, { as: 'b1-both', body })).status, url).toBe(404);
    expect(
      (await h.call('GET', `/v1/mosques/${IDS.b1}/notices`, { as: 'b1-both' })).json.items,
    ).toEqual([]);
    expect(await shown('en', 'example-central')).toEqual([]);
    expect(await shown()).toHaveLength(1);
    await withdraw(id);
  });
});

describe('records', () => {
  it('keeps notice words out of the audit, the outbox and the logs', async () => {
    const id = idOf(await create('writer', { title: 'Zebra-title', body: 'Zebra-body' }));
    await approve(id, 'en', 1);
    await withdraw(id);
    const { rows } = await h.t.admin.query<{ all: string }>(
      `select (select string_agg(a::text, '') from ops.audit a) || (select string_agg(o::text, '') from ops.outbox o) as all`,
    );
    expect(rows[0]?.all).toContain('notice.approved');
    expect(rows[0]?.all).not.toMatch(/Zebra/);
    expect(h.logs.join('')).not.toMatch(/Zebra/);
  });
});
