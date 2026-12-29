import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { enableModule, insertSession } from '@mosque/db/testing';
import { IDS, startHarness, type Harness } from './harness.js';

let h: Harness;
let n = 0;
/** Another one for each test, because the public form counts by address. */
let ip = '';
const key = () => ({ 'idempotency-key': `care-key-${String(++n).padStart(12, '0')}` });
type Json = Record<string, unknown>;
/** Monday, 2 pm at the mosque. */
const START = new Date('2027-07-05T14:00:00+01:00');
const DAY = 86_400_000;
const STAFF = ['lead', 'ali', 'bea', 'both', 'rev', 'admin', 'editor', 'central'] as const;
const NAME = 'Amina Example';
const PHONE = '01632 960777';
const WORDS = 'Secret words about the family';
const HOURS = {
  phone: '01632 960001',
  weekdays: [1, 2, 3, 4, 5],
  opens: '10:00',
  closes: '16:00',
  replyDays: 1,
  accepting: true,
};
const DETAILS = {
  name: NAME,
  phone: PHONE,
  language: 'en',
  voice: 'woman',
  safe: { days: [2, 4], from: '10:00', to: '12:00' },
};
const PAGE = '/v1/public/mosques/example-north/help';
const site = (path: string, mosque: string = IDS.a1) => `/v1/mosques/${mosque}/${path}`;

const open = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  h.call('POST', `${PAGE}${path}`, { host: 'public', body, headers, ip });
const ask = async (over: Json = {}) => {
  const res = await open('', { ...DETAILS, ...over }, key());
  expect(res.status, res.text).toBe(201);
  return res.json.reference as string;
};
const post = (as: string, path: string, body?: unknown) =>
  h.call('POST', site(path), { as, headers: key(), ...(body === undefined ? {} : { body }) });
const get = (as: string, path: string) => h.call('GET', site(path), { as });
const itemsOf = async (as: string, path: string) =>
  ((await get(as, path)).json.items ?? []) as Json[];
const status = async (reference: string) => (await open('/status', { reference })).json;

/** What the worker is asked to tell staff about, for one request. */
const eventsOf = async (id: string) => {
  const { rows } = await h.t.admin.query<{ topic: string }>(
    `select topic from ops.outbox where payload->>'requestId' = $1 order by id`,
    [id],
  );
  return rows.map((r) => r.topic);
};

/** Somebody asks, and the lead sees it. Returns what each side holds. */
async function asked(over: Json = {}) {
  const before = new Set((await itemsOf('lead', 'help-requests')).map((r) => r.id));
  const reference = await ask(over);
  const fresh = (await itemsOf('lead', 'help-requests')).find((r) => !before.has(r.id));
  return { reference, id: String(fresh?.id) };
}
const give = (id: string, who: string) =>
  post('lead', `help-requests/${id}/assignment`, { personId: h.personId(who) });
const talk = (who: string, id: string, kind = 'spoke', body: string | null = WORDS) =>
  post(who, `cases/${id}/entries`, { kind, body });
const answer = (who: string, id: string, outcome = 'not_possible') =>
  post(who, `cases/${id}/decision`, { outcome, reason: WORDS, told: true });
async function closed(who = 'ali') {
  const made = await asked();
  await give(made.id, who);
  await talk(who, made.id);
  expect((await answer(who, made.id)).status).toBe(201);
  return made;
}
async function underReview() {
  const made = await closed();
  expect((await open('/review', { reference: made.reference })).json.stage).toBe('review');
  const reviews = await itemsOf('rev', 'reviews');
  return { ...made, review: String(reviews.at(-1)?.id) };
}
/** Everyone signs in again at another time. */
async function goTo(at: Date) {
  h.setNow(at);
  await h.t.admin.query('delete from identity.session');
  for (const who of STAFF)
    await insertSession(h.t.admin, h.personId(who), who, { at, host: 'staff' });
}

beforeAll(async () => {
  h = await startHarness({ at: START });
  await h.person('lead', [{ role: 'care_lead', at: 'a1' }]);
  await h.person('ali', [{ role: 'caseworker', at: 'a1' }]);
  await h.person('bea', [{ role: 'caseworker', at: 'a1' }]);
  await h.person('both', [
    { role: 'caseworker', at: 'a1' },
    { role: 'care_reviewer', at: 'a1' },
  ]);
  await h.person('rev', [{ role: 'care_reviewer', at: 'a1' }]);
  await h.person('admin', [{ role: 'site_admin', at: 'a1' }]);
  await h.person('editor', [{ role: 'timetable_editor', at: 'a1' }]);
  await h.person('central', [
    { role: 'care_lead', at: 'b1' },
    { role: 'caseworker', at: 'b1' },
    { role: 'care_reviewer', at: 'b1' },
  ]);
  await enableModule(h.t.admin, 'a1', 'care', h.personId('admin'));
  await enableModule(h.t.admin, 'b1', 'care', h.personId('admin'));
});
afterAll(() => h.stop());
beforeEach(async () => {
  await goTo(START);
  await h.t.admin.query('delete from care.request');
  ip = `10.0.0.${String((n += 1) % 250)}`;
  const saved = await h.call('PUT', site('help-service'), { as: 'lead', body: HOURS });
  expect(saved.status, saved.text).toBe(200);
});

describe('W01 asking for a call', () => {
  it('gives the hours, and keeps the form closed until enough people are there', async () => {
    const page = () => h.call('GET', PAGE, { host: 'public' });
    const { accepting, ...hours } = HOURS;
    expect((await page()).json).toEqual({ ...hours, accepting });
    expect((await page()).headers['cache-control']).toBe('no-store');
    await h.call('PUT', site('help-service'), {
      as: 'lead',
      body: { ...HOURS, accepting: false },
    });
    expect((await page()).json).toMatchObject({ phone: HOURS.phone, accepting: false });
    const refused = await open('', DETAILS, key());
    expect([refused.status, refused.json.code]).toEqual([409, 'help_closed']);

    // Central has hours but nobody who could review what the only volunteer decides.
    await h.call('PUT', site('help-service', IDS.b1), { as: 'central', body: HOURS });
    const central = await h.call('GET', PAGE.replace('north', 'central'), { host: 'public' });
    expect(central.json).toMatchObject({ accepting: false });
    const settings = await h.call('GET', site('help-service', IDS.b1), { as: 'central' });
    expect(settings.json).toMatchObject({ caseworkers: 1, reviewers: 1, ready: false });
    const west = await h.call('GET', PAGE.replace('north', 'west'), { host: 'public' });
    expect(west.status, 'switched off there').toBe(404);
  });

  it('refuses hours in which nobody could choose an hour that is safe', async () => {
    for (const [opens, closes, status] of [
      ['10:00', '10:59', 422],
      ['16:00', '10:00', 422],
      ['10:00', '11:00', 200],
    ] as const) {
      const body = { ...HOURS, opens, closes };
      const saved = await h.call('PUT', site('help-service'), { as: 'lead', body });
      expect(saved.status, `${opens} to ${closes}`).toBe(status);
      if (status === 422)
        expect(saved.json).toMatchObject({ code: 'invalid_hours', issues: [{ path: 'closes' }] });
    }
  });

  it('has no place for a reason and refuses one', async () => {
    for (const [over, path] of [
      [{ reason: 'He hits me' }, ''],
      [{ message: 'x' }, ''],
      [{ name: 'Amina 07700 900123' }, 'name'],
      [{ name: 'Please help me because my husband has left me alone' }, 'name'],
      [{ name: '' }, 'name'],
      [{ phone: 'call my sister' }, 'phone'],
      [{ safe: { ...DETAILS.safe, note: 'x' } }, 'safe'],
      [{ safe: { ...DETAILS.safe, days: [2, 2] } }, 'safe.days'],
      [{ safe: { ...DETAILS.safe, days: [] } }, 'safe.days'],
      [{ language: 'fr' }, 'language'],
    ] as [Json, string][]) {
      const res = await open('', { ...DETAILS, ...over }, key());
      expect([res.status, res.json.code], JSON.stringify(over)).toEqual([400, 'invalid_request']);
      expect((res.json.issues as Json[]).map((i) => i.path)).toContain(path);
    }
    expect(await itemsOf('lead', 'help-requests')).toEqual([]);
  });

  it('refuses a time when nobody could call, and names the field', async () => {
    for (const [safe, path] of [
      [{ days: [6], from: '10:00', to: '12:00' }, 'safe.days'],
      [{ days: [2], from: '09:00', to: '12:00' }, 'safe.from'],
      [{ days: [2], from: '15:30', to: '16:00' }, 'safe.to'],
    ] as const) {
      const res = await open('', { ...DETAILS, safe }, key());
      expect([res.status, res.json.code]).toEqual([422, 'invalid_call_times']);
      expect((res.json.issues as Json[])[0]?.path).toBe(path);
    }
  });

  it('gives a reference once, and the same one when the answer was lost', async () => {
    const headers = key();
    const first = await open('', DETAILS, headers);
    expect(first.json).toEqual({
      reference: expect.stringMatching(/^([2-9A-HJ-NP-Z]{4}-){2}[2-9A-HJ-NP-Z]{4}$/) as string,
      callBy: '2027-07-06T11:00:00.000Z',
    });
    expect((await open('', DETAILS, headers)).json).toEqual(first.json);
    const twins = key();
    const both = await Promise.all([open('', DETAILS, twins), open('', DETAILS, twins)]);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(both[0].json).toEqual(both[1].json);
    expect(both[0].json.reference).not.toBe(first.json.reference);
    expect(await itemsOf('lead', 'help-requests')).toHaveLength(2);
    const { rows } = await h.t.admin.query<{ whole: string }>(
      'select r::text as whole from care.request r',
    );
    const kept = rows.map((r) => r.whole).join();
    for (const res of [first, both[0]])
      for (const shown of [
        String(res.json.reference),
        String(res.json.reference).replace(/-/g, ''),
      ])
        expect(kept).not.toContain(shown);
  });

  it('shows how far it is with the reference, however it is written', async () => {
    const reference = await ask();
    const expected = {
      stage: 'waiting',
      callBy: '2027-07-06T11:00:00.000Z',
      late: false,
      lastCallAt: null,
      canWithdraw: true,
      reviewUntil: null,
    };
    for (const written of [
      reference,
      reference.toLowerCase(),
      reference.replace(/-/g, ' '),
      ` ${reference.replace(/-/g, '')} `,
    ])
      expect((await open('/status', { reference: written })).json, written).toEqual(expected);
    const wrong = await open('/status', { reference: '2222-2222-2222' });
    expect([wrong.status, wrong.json.detail]).toEqual([
      404,
      'A request with this reference was not found.',
    ]);
    const elsewhere = await h.call('POST', `${PAGE.replace('north', 'central')}/status`, {
      host: 'public',
      body: { reference },
      ip,
    });
    expect(elsewhere.status, 'at another mosque').toBe(404);
    expect((await open('/status', { reference: 'short' })).status).toBe(400);
  });

  it('takes a request back at once, and erases the name and the number', async () => {
    const { reference, id } = await asked();
    await give(id, 'ali');
    const back = await open('/withdrawal', { reference });
    expect(back.json).toMatchObject({ stage: 'withdrawn', canWithdraw: false });
    expect((await open('/withdrawal', { reference })).json, 'twice').toEqual(back.json);
    expect((await get('ali', `cases/${id}`)).status).toBe(404);
    expect(await itemsOf('lead', 'help-requests?view=finished')).toMatchObject([
      { id, name: null, stage: 'withdrawn', holder: null },
    ]);
    const { rows } = await h.t.admin.query('select 1 from care.contact');
    expect(rows).toEqual([]);
  });

  it('says so when the time has passed and nobody has called', async () => {
    const { reference, id } = await asked();
    await goTo(new Date('2027-07-06T12:00:01+01:00'));
    expect(await status(reference)).toMatchObject({ late: true, lastCallAt: null });
    expect((await itemsOf('lead', 'help-requests'))[0]).toMatchObject({ id, late: true });
    await give(id, 'ali');
    await talk('ali', id, 'no_answer', null);
    expect(await status(reference)).toMatchObject({
      late: false,
      lastCallAt: '2027-07-06T11:00:01.000Z',
    });
  });

  it('slows down somebody who tries many references', async () => {
    let last = 0;
    for (let i = 0; i < 31; i += 1) last = (await open('/status', { reference: 'x' })).status;
    expect(last).toBe(429);
    const page = await h.call('GET', PAGE, { host: 'public' });
    expect(page.status, 'the number is still there').toBe(200);
  });
});

describe('W02 one volunteer has the case', () => {
  it('shows the lead the name, and never the number or a note', async () => {
    const { id } = await asked();
    await give(id, 'ali');
    await talk('ali', id);
    const list = await get('lead', 'help-requests');
    expect(list.json.items).toMatchObject([
      {
        id,
        name: NAME,
        voice: 'woman',
        safe: DETAILS.safe,
        stage: 'working',
        holder: { id: h.personId('ali'), name: 'Person ali', hasAccess: true },
      },
    ]);
    expect(list.text).not.toContain(PHONE);
    expect(list.text).not.toContain(WORDS);
    for (const path of [`cases/${id}`, `cases/${id}/entries`, 'cases', 'reviews'])
      expect((await get('lead', path)).status, path).toBe(403);
  });

  it('opens for nobody else', async () => {
    const { id } = await asked();
    await give(id, 'ali');
    const file = await get('ali', `cases/${id}`);
    expect(file.json).toMatchObject({ name: NAME, phone: PHONE, spoke: false, noAnswers: 0 });
    for (const path of ['', '/entries']) {
      expect((await get('bea', `cases/${id}${path}`)).status).toBe(404);
      for (const who of ['admin', 'editor', 'rev'])
        expect((await get(who, `cases/${id}${path}`)).status, who).toBe(403);
    }
    expect(await itemsOf('bea', 'cases')).toEqual([]);
    for (const [path, body] of [
      [`cases/${id}/entries`, { kind: 'note', body: 'x' }],
      [`cases/${id}/decision`, { outcome: 'helped', reason: 'x', told: true }],
      [`cases/${id}/return`, undefined],
    ] as const)
      expect((await post('bea', path, body)).status, path).toBe(404);
    for (const path of ['help-requests', 'help-service', 'caseworkers'])
      for (const who of ['ali', 'admin', 'rev'])
        expect((await get(who, path)).status, `${who} ${path}`).toBe(403);
    for (const path of ['help-requests', 'cases', 'reviews'])
      expect((await h.call('GET', site(path, IDS.b1), { as: 'central' })).json.items).toEqual([]);
  });

  it('closes for the first volunteer when the lead gives it to another', async () => {
    const { id } = await asked();
    await give(id, 'ali');
    await talk('ali', id);
    expect((await give(id, 'ali')).json.holder, 'twice is not an error').toMatchObject({
      name: 'Person ali',
    });
    expect((await give(id, 'bea')).json.holder).toMatchObject({ name: 'Person bea' });
    expect((await get('ali', `cases/${id}`)).status).toBe(404);
    expect((await talk('ali', id)).status).toBe(404);
    const entries = await itemsOf('bea', `cases/${id}/entries`);
    expect(entries).toMatchObject([{ kind: 'spoke', body: WORDS, by: 'Person ali' }]);
    expect(await itemsOf('lead', 'caseworkers')).toEqual(
      expect.arrayContaining([
        { id: h.personId('ali'), name: 'Person ali', cases: 0 },
        { id: h.personId('bea'), name: 'Person bea', cases: 1 },
      ]),
    );
    expect((await give(id, 'rev')).status, 'not a volunteer').toBe(404);
  });

  it('closes on the next request when the access of a volunteer ends', async () => {
    const { id } = await asked();
    await give(id, 'ali');
    await h.t.admin.query(
      `update registry.role_grant set revoked_at = now() where person_id = $1 and role = 'caseworker'`,
      [h.personId('ali')],
    );
    expect((await get('ali', `cases/${id}`)).json.code).toBe('forbidden');
    expect((await itemsOf('lead', 'help-requests'))[0]?.holder).toMatchObject({
      name: 'Person ali',
      hasAccess: false,
    });
    await h.t.admin.query(
      `insert into registry.role_grant (person_id, level, org_id, mosque_id, role, reason, granted_by, expires_at)
       values ($1,'mosque',$2,$3,'caseworker','again',$4,'2030-01-01')`,
      [h.personId('ali'), IDS.orgA, IDS.a1, h.personId('admin')],
    );
  });

  it('can be given back, and waits again', async () => {
    const { id } = await asked();
    await give(id, 'ali');
    expect((await post('ali', `cases/${id}/return`)).status).toBe(200);
    expect((await get('ali', `cases/${id}`)).status).toBe(404);
    expect((await itemsOf('lead', 'help-requests'))[0]).toMatchObject({
      stage: 'waiting',
      holder: null,
    });
    // The lead has to hear of it, or it would wait unseen.
    expect(await eventsOf(id)).toEqual(['help.asked', 'help.assigned', 'help.asked']);
  });

  it('tells the volunteer whether a call is safe now', async () => {
    const { id } = await asked();
    await give(id, 'ali');
    expect((await get('ali', `cases/${id}`)).json.safety).toEqual({
      now: false,
      from: '2027-07-06T09:00:00.000Z',
      until: '2027-07-06T11:00:00.000Z',
    });
    await goTo(new Date('2027-07-06T10:30:00+01:00'));
    expect((await get('ali', `cases/${id}`)).json.safety).toEqual({
      now: true,
      from: null,
      until: '2027-07-06T11:00:00.000Z',
    });
    expect((await itemsOf('ali', 'cases'))[0]).toMatchObject({ id, safeNow: true });
  });

  it('writes down a call once, also when the button is pressed twice', async () => {
    const { id } = await asked();
    await give(id, 'ali');
    const twice = { as: 'ali', headers: key(), body: { kind: 'no_answer', body: null } };
    const url = site(`cases/${id}/entries`);
    expect((await h.call('POST', url, twice)).status).toBe(201);
    expect((await h.call('POST', url, twice)).status).toBe(201);
    expect(await itemsOf('ali', `cases/${id}/entries`)).toHaveLength(1);
    expect((await post('ali', `cases/${id}/entries`, { kind: 'note', body: null })).status).toBe(
      400,
    );
  });

  it('writes a request down for somebody who called', async () => {
    const headers = key();
    const sent = { as: 'lead', headers, body: DETAILS };
    const res = await h.call('POST', site('help-requests'), sent);
    expect(res.status).toBe(201);
    expect((await h.call('POST', site('help-requests'), sent)).json).toEqual(res.json);
    expect(await itemsOf('lead', 'help-requests')).toMatchObject([{ byPhone: true, name: NAME }]);
    expect((await status(String(res.json.reference))).stage).toBe('waiting');
  });

  it('lists every open request once, the earliest promise first', async () => {
    const late = await asked({ safe: { days: [4], from: '10:00', to: '12:00' } });
    const early = await asked();
    const again = await asked();
    const seen: unknown[] = [];
    let cursor: string | null = null;
    do {
      const res = await get('lead', `help-requests?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...(res.json.items as Json[]).map((r) => r.id));
      cursor = res.json.nextCursor as string | null;
    } while (cursor);
    expect(seen).toEqual([early.id, again.id, late.id]);
  });
});

describe('W03 the answer and its review', () => {
  it('wants a conversation or three calls first', async () => {
    const { id } = await asked();
    await give(id, 'ali');
    expect((await answer('ali', id)).json.code).toBe('talk_first');
    for (let i = 0; i < 2; i += 1) await talk('ali', id, 'no_answer', null);
    expect((await answer('ali', id, 'not_reached')).json.code).toBe('more_calls');
    await talk('ali', id, 'no_answer', null);
    expect((await get('ali', `cases/${id}`)).json).toMatchObject({ spoke: false, noAnswers: 3 });
    expect((await answer('ali', id, 'not_reached')).status).toBe(201);
  });

  it('tells the person that it is answered, and never what the answer was', async () => {
    const { reference, id } = await closed();
    const res = await open('/status', { reference });
    expect(res.json).toMatchObject({
      stage: 'closed',
      canWithdraw: false,
      reviewUntil: new Date(START.getTime() + 28 * DAY).toISOString(),
    });
    expect(res.text).not.toContain(WORDS);
    expect(res.text).not.toContain('not_possible');
    expect((await get('ali', `cases/${id}`)).status, 'closed for the volunteer').toBe(404);
    expect((await open('/withdrawal', { reference })).json.code).toBe('not_open');
  });

  it('never gives the review to somebody who had the case', async () => {
    const { id } = await asked();
    await give(id, 'both');
    await give(id, 'ali');
    await talk('ali', id);
    await answer('ali', id);
    expect((await post('lead', `help-requests/${id}/review`)).json.stage).toBe('review');
    const [found] = await itemsOf('both', 'reviews');
    const review = String(found?.id);
    const had = await post('both', `reviews/${review}/take`, { over: false });
    expect([had.status, had.json.code]).toEqual([409, 'had_this_case']);
    expect((await get('both', `reviews/${review}`)).json.code).toBe('take_first');
    expect((await post('rev', `reviews/${review}/take`, { over: false })).status).toBe(200);
    const over = await post('both', `reviews/${review}/take`, { over: true });
    expect(over.json.code, 'not by taking it over either').toBe('had_this_case');
  });

  it('opens only after taking it, and says nothing about whose it is before', async () => {
    const { review } = await underReview();
    const list = await get('rev', 'reviews');
    expect(list.json.items).toMatchObject([{ id: review, takenBy: null, mine: false }]);
    expect(list.text).not.toContain(NAME);
    for (const path of ['', '/entries'])
      expect((await get('rev', `reviews/${review}${path}`)).json.code).toBe('take_first');
    const before = await post('rev', `reviews/${review}/result`, { result: 'stands', reason: 'x' });
    expect(before.json.code).toBe('take_first');
    await post('rev', `reviews/${review}/take`, { over: false });
    expect((await get('rev', `reviews/${review}`)).json).toMatchObject({
      phone: PHONE,
      answers: [{ outcome: 'not_possible', reason: WORDS, by: 'Person ali', review: null }],
    });
    expect(await itemsOf('rev', `reviews/${review}/entries`)).toHaveLength(1);
    const taken = await post('both', `reviews/${review}/take`, { over: false });
    expect(taken.json.code).toBe('already_taken');
    expect((await post('both', `reviews/${review}/take`, { over: true })).status).toBe(200);
    expect((await get('rev', `reviews/${review}`)).json.code).toBe('take_first');
    expect((await post('both', `reviews/${review}/release`)).status).toBe(200);
    expect(await itemsOf('rev', 'reviews')).toMatchObject([{ takenBy: null }]);
  });

  it('ends when the answer stands', async () => {
    const { review, reference, id } = await underReview();
    await post('rev', `reviews/${review}/take`, { over: false });
    const sent = { as: 'rev', headers: key(), body: { result: 'stands', reason: WORDS } };
    for (let i = 0; i < 2; i += 1)
      expect((await h.call('POST', site(`reviews/${review}/result`), sent)).status).toBe(201);
    expect((await get('rev', `reviews/${review}`)).status).toBe(404);
    expect(await status(reference)).toMatchObject({ stage: 'closed', reviewUntil: null });
    expect((await open('/review', { reference })).json.code).toBe('no_review');
    expect((await post('lead', `help-requests/${id}/review`)).json.code).toBe('no_review');
  });

  it('starts afresh when the reviewer asks for it, and shows why to the next volunteer', async () => {
    const { review, reference, id } = await underReview();
    await goTo(new Date(START.getTime() + 7 * DAY));
    await post('rev', `reviews/${review}/take`, { over: false });
    await post('rev', `reviews/${review}/result`, { result: 'again', reason: 'Look at the rent' });
    expect(await status(reference)).toMatchObject({
      stage: 'waiting',
      late: false,
      lastCallAt: null,
      callBy: '2027-07-13T11:00:00.000Z',
    });
    expect(await eventsOf(id)).toEqual([
      'help.asked',
      'help.assigned',
      'help.review_asked',
      'help.asked',
    ]);
    await give(id, 'bea');
    expect((await get('bea', `cases/${id}`)).json).toMatchObject({
      spoke: false,
      answers: [{ by: 'Person ali', review: { result: 'again', reason: 'Look at the rent' } }],
    });
    expect((await answer('bea', id)).json.code, 'a new conversation').toBe('talk_first');
    await talk('bea', id);
    await answer('bea', id, 'helped');
    expect((await open('/review', { reference })).json.stage, 'and a new right to ask').toBe(
      'review',
    );
  });

  it('promises a new call although the hours have changed since', async () => {
    const { review, reference } = await underReview();
    await goTo(new Date(START.getTime() + 7 * DAY));
    await h.call('PUT', site('help-service'), { as: 'lead', body: { ...HOURS, weekdays: [1] } });
    await post('rev', `reviews/${review}/take`, { over: false });
    const done = await post('rev', `reviews/${review}/result`, { result: 'again', reason: 'x' });
    expect(done.status).toBe(201);
    expect(await status(reference)).toMatchObject({ callBy: '2027-07-13T11:00:00.000Z' });
  });

  it('ends the right to ask after 28 days', async () => {
    const { reference } = await closed();
    await goTo(new Date(START.getTime() + 28 * DAY + 1));
    expect(await status(reference)).toMatchObject({ reviewUntil: null });
    expect((await open('/review', { reference })).json.code).toBe('review_too_late');
  });
});

describe('what stays private', () => {
  it('keeps names, numbers, references and notes out of logs, messages and records', async () => {
    const { reference, review } = await underReview();
    await post('rev', `reviews/${review}/take`, { over: false });
    await post('rev', `reviews/${review}/entries`, { kind: 'note', body: WORDS });
    await open('', { ...DETAILS, reason: WORDS }, key());
    // A failure inside the database must not write down what was sent.
    await h.t.admin.query(
      `alter table care.contact add constraint broken check (phone <> '01632 960777') not valid`,
    );
    const failed = await open('', DETAILS, key());
    await h.t.admin.query('alter table care.contact drop constraint broken');
    expect([failed.status, failed.json.code]).toEqual([500, 'internal']);
    const { rows } = await h.t.admin.query<{ kept: string }>(
      `select x::text as kept from ops.outbox x
       union all select x::text from ops.audit x
       union all select x::text from ops.idempotency_key x`,
    );
    expect(rows.length).toBeGreaterThan(5);
    const written = [failed.text, ...h.logs, ...rows.map((r) => r.kept)].join('\n');
    expect(written).toContain('/v1/public/mosques/:slug/help/status');
    for (const secret of [
      NAME,
      'Amina',
      PHONE,
      WORDS,
      reference,
      reference.replace(/-/g, ''),
      'not_possible',
    ])
      expect(written, secret).not.toContain(secret);
  });

  it('records who gave, took and finished a case, without saying anything about it', async () => {
    const last = await h.t.admin.query<{ id: string }>('select max(id::text) as id from ops.audit');
    const { review, id } = await underReview();
    for (let i = 0; i < 2; i += 1)
      expect((await post('rev', `reviews/${review}/take`, { over: false })).status).toBe(200);
    await h.call('PUT', site('help-service'), {
      as: 'lead',
      body: { ...HOURS, accepting: false },
    });
    const { rows } = await h.t.admin.query<{ action: string; subject: string; detail: Json }>(
      'select action, subject, detail from ops.audit where id::text > $1 order by id',
      [last.rows[0]?.id],
    );
    expect(rows).toEqual([
      { action: 'case.given', subject: id, detail: {} },
      { action: 'case.entry_added', subject: id, detail: {} },
      { action: 'case.decided', subject: id, detail: {} },
      { action: 'review.taken', subject: review, detail: {} },
      { action: 'help.hours_changed', subject: IDS.a1, detail: { accepting: false } },
    ]);
  });

  it('stops working while the mosque is suspended', async () => {
    const { reference, id } = await asked();
    await give(id, 'ali');
    await h.t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [
      IDS.a1,
    ]);
    expect((await open('/status', { reference })).json.code).toBe('suspended');
    expect((await get('ali', `cases/${id}`)).json.code).toBe('suspended');
    await h.t.admin.query(`update registry.mosque set status = 'listed' where id = $1`, [IDS.a1]);
  });
});
