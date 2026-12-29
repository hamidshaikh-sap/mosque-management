import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DayInput } from '@mosque/domain';
import { FRIDAY, fridayInput, ordinaryInput } from '@mosque/domain/testing';
import { insertPublishedDay } from '@mosque/db/testing';
import { health } from '../src/registry/network.service.js';
import { IDS, startHarness, type Harness } from './harness.js';

let h: Harness;
let n = 0;
const key = () => ({ 'idempotency-key': `test-key-${String(++n).padStart(12, '0')}` });
const source = { reference: 'Fictional printed timetable, July 2027, page 1' };
const SITE = `/v1/mosques/${IDS.a1}`;

beforeAll(async () => {
  h = await startHarness({ at: new Date('2027-07-08T10:00:00Z') });
  await h.person('editor', [{ role: 'timetable_editor', at: 'a1' }]);
  await h.person('editor2', [{ role: 'timetable_editor', at: 'a1' }]);
  await h.person('approver', [{ role: 'timetable_approver', at: 'a1' }]);
  await h.person('approver2', [{ role: 'timetable_approver', at: 'a1' }]);
  await h.person('both', [
    { role: 'timetable_editor', at: 'a1' },
    { role: 'timetable_approver', at: 'a1' },
  ]);
  await h.person('b1-both', [
    { role: 'timetable_editor', at: 'b1' },
    { role: 'timetable_approver', at: 'b1' },
  ]);
  await h.person('network', [{ role: 'network_support' }]);
});
afterAll(() => h.stop());

const submit = (day: DayInput, as = 'editor', extra: object = {}, headers = key()) =>
  h.call('POST', `${SITE}/drafts`, {
    as,
    headers,
    body: { action: 'publish', day, source, ...extra },
  });
const approve = (
  date: string,
  draftId: unknown,
  ifMatch: unknown,
  as = 'approver',
  headers = key(),
) =>
  h.call('PUT', `${SITE}/days/${date}`, {
    as,
    headers: { ...headers, 'if-match': String(ifMatch) },
    body: { draftId },
  });
const idOf = (res: { json: Record<string, unknown> }) => String(res.json.id);
const tag = async (date: string) =>
  String((await h.call('GET', `${SITE}/days/${date}`, { as: 'approver' })).headers.etag);
const count = async (table: string, where = 'true') =>
  Number(
    (await h.t.admin.query<{ n: string }>(`select count(*) n from ${table} where ${where}`)).rows[0]
      ?.n,
  );
const shown = async (date: string, site: string = IDS.a1) =>
  (
    await h.t.admin.query<{
      revision: number;
      day: {
        slots: { kind: string; seq: number; congregation: { local: string } | null }[];
      } | null;
    }>('select revision, day from pub.day where local_date = $1 and mosque_id = $2', [date, site])
  ).rows[0];

describe('the Friday correction', () => {
  it('moves only the second session, after a second person approves', async () => {
    const people = { author: h.personId('editor'), approver: h.personId('approver') };
    for (let i = 0; i < 7; i++)
      await insertPublishedDay(h.t.admin, 'a1', fridayInput(), people, {
        source: source.reference,
      });
    expect(await tag(FRIDAY)).toBe(`"d-${FRIDAY}-r7"`);

    const draft = await submit(fridayInput('14:30', '14:45'), 'editor', {
      note: 'Speaker is delayed',
    });
    expect(draft.status).toBe(201);
    expect(draft.json).toMatchObject({
      status: 'submitted',
      mine: true,
      baseRevision: 7,
      liveRevision: 7,
      upToDate: true,
    });
    expect(draft.json.changes).toEqual([
      { path: 'jumuah.2.khutbah', kind: 'changed', before: '14:15 +01:00', after: '14:30 +01:00' },
      {
        path: 'jumuah.2.congregation',
        kind: 'changed',
        before: '14:30 +01:00',
        after: '14:45 +01:00',
      },
    ]);
    expect((await shown(FRIDAY))?.revision).toBe(7);

    const done = await approve(FRIDAY, draft.json.id, await tag(FRIDAY));
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({ revision: 8, status: 'live', etag: `"d-${FRIDAY}-r8"` });
    expect(done.headers.etag).toBe(`"d-${FRIDAY}-r8"`);
    const live = await shown(FRIDAY);
    expect(
      live?.day?.slots.filter((s) => s.kind === 'jumuah').map((s) => s.congregation?.local),
    ).toEqual(['13:30', '14:45']);

    const day = await h.call('GET', `${SITE}/days/${FRIDAY}`, { as: 'editor' });
    expect(day.json).toMatchObject({
      approvedBy: 'Person approver',
      source: { reference: source.reference },
    });
    expect((day.json.history as unknown[])[0]).toMatchObject({
      revision: 8,
      author: 'Person editor',
      approver: 'Person approver',
      note: 'Speaker is delayed',
    });
    expect(
      await count('ops.outbox', `topic = 'day.changed' and payload->>'date' = '${FRIDAY}'`),
    ).toBe(1);
    expect(
      await count(
        'ops.audit',
        `action = 'day.published' and actor_id = '${h.personId('approver')}'`,
      ),
    ).toBe(1);
  });
});

describe('two people', () => {
  const date = '2027-07-12';
  it('an author cannot approve their own draft, with any mix of roles', async () => {
    const draft = await submit(ordinaryInput(date), 'both');
    expect((await approve(date, draft.json.id, await tag(date), 'both')).json.code).toBe(
      'own_draft',
    );
    expect((await approve(date, draft.json.id, await tag(date), 'editor')).json.code).toBe(
      'forbidden',
    );
    expect((await submit(ordinaryInput(date), 'approver')).json.code).toBe('forbidden');
    expect((await approve(date, draft.json.id, await tag(date), 'approver')).status).toBe(200);
  });
  it('the database refuses it too', async () => {
    const me = h.personId('both');
    await expect(
      insertPublishedDay(h.t.admin, 'a1', ordinaryInput('2027-07-13'), {
        author: me,
        approver: me,
      }),
    ).rejects.toThrow('day_revision_two_people');
  });
  it('history and submitted drafts cannot be edited, even by the owner', async () => {
    for (const statement of [
      `update worship.day_revision set note = 'x'`,
      `delete from worship.slot`,
      `update worship.draft set note = 'x' where status = 'submitted'`,
      `update worship.draft set status = 'submitted' where status = 'published'`,
      `delete from worship.draft`,
      `update worship.day_head set revision = 1 where revision > 2`,
    ]) {
      await submit(ordinaryInput('2027-07-14'), 'editor2');
      await expect(h.t.admin.query(statement), statement).rejects.toThrow(
        /append-only|cannot change|kept as a record|one revision/,
      );
    }
  });
});

describe('simultaneous and repeated decisions', () => {
  it('gives one winner for the first publication of a day', async () => {
    const date = '2027-07-15';
    const [one, two] = [
      await submit(ordinaryInput(date), 'editor'),
      await submit(ordinaryInput(date), 'editor2'),
    ];
    const none = await tag(date);
    expect(none).toBe(`"d-${date}-r0"`);
    const results = await Promise.all([
      approve(date, one.json.id, none, 'approver'),
      approve(date, two.json.id, none, 'approver2'),
      approve(date, one.json.id, none, 'approver2'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 412, 412]);
    expect(await count('worship.day_revision', `local_date = '${date}'`)).toBe(1);
    expect(await count('worship.draft', `local_date = '${date}' and status = 'superseded'`)).toBe(
      1,
    );
    expect(await count('ops.outbox', `payload->>'date' = '${date}'`)).toBe(1);
  });
  it('gives one winner for a correction too', async () => {
    const date = '2027-07-27';
    const people = { author: h.personId('editor'), approver: h.personId('approver') };
    await insertPublishedDay(h.t.admin, 'a1', ordinaryInput(date), people);
    const at = (time: string) => ({ ...ordinaryInput(date), sunrise: { time } });
    const one = await submit(at('04:55'), 'editor');
    const two = await submit(at('04:56'), 'editor2');
    const before = await tag(date);
    const results = await Promise.all([
      approve(date, one.json.id, before, 'approver'),
      approve(date, two.json.id, before, 'approver2'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 412]);
    expect((await shown(date))?.revision).toBe(2);
  });
  const endings = [
    [
      'grant',
      'forbidden',
      'update registry.role_grant set revoked_at = now() where person_id = $1',
    ],
    ['site', 'suspended', "update registry.mosque set status = 'suspended' where id = $1"],
  ] as const;
  const waitingFor = (user: string) => async () =>
    (
      await h.t.admin.query(
        "select 1 from pg_stat_activity where datname = current_database() and usename = $1 and wait_event_type = 'Lock'",
        [user],
      )
    ).rowCount;
  async function racing(what: 'grant' | 'site', date: string) {
    const who = `racing-${date}`;
    await h.person(who, [{ role: 'timetable_approver', at: 'a1' }]);
    await insertPublishedDay(h.t.admin, 'a1', ordinaryInput(date), {
      author: h.personId('editor'),
      approver: h.personId('approver'),
    });
    const draft = await submit({ ...ordinaryInput(date), sunrise: { time: '04:55' } });
    const before = await tag(date);
    return {
      id: what === 'grant' ? h.personId(who) : IDS.a1,
      decide: () => approve(date, draft.json.id, before, who),
    };
  }
  const reopen = () =>
    h.t.admin.query("update registry.mosque set status = 'listed' where id = $1", [IDS.a1]);

  it.each(endings)('stops when the %s was already ending', async (what, code, change) => {
    const date = what === 'grant' ? '2027-07-28' : '2027-07-29';
    const { id, decide } = await racing(what, date);
    const other = await h.t.admin.connect();
    try {
      await other.query('begin');
      await other.query(change, [id]);
      const waiting = decide();
      await expect.poll(waitingFor('mosque_api')).toBe(1);
      await other.query('commit');
      expect((await waiting).json.code).toBe(code);
    } finally {
      other.release();
      await reopen();
    }
    expect((await shown(date))?.revision).toBe(1);
  });
  it.each(endings)('finishes before the %s can end, then stops', async (what, code, change) => {
    const date = what === 'grant' ? '2027-07-10' : '2027-07-11';
    const { id, decide } = await racing(what, date);
    const [other, ending] = [await h.t.admin.connect(), await h.t.admin.connect()];
    try {
      const { rows } = await ending.query<{ user: string }>('select current_user as user');
      await other.query('begin');
      await other.query('select 1 from worship.day_head where local_date = $1 for update', [date]);
      const waiting = decide();
      await expect.poll(waitingFor('mosque_api')).toBe(1);
      const ended = ending.query(change, [id]);
      await expect.poll(waitingFor(rows[0]?.user ?? '')).toBe(1);
      await other.query('commit');
      expect((await waiting).status).toBe(200);
      await ended;
      expect((await decide()).json.code).toBe(code);
    } finally {
      other.release();
      ending.release();
      await reopen();
    }
    expect((await shown(date))?.revision).toBe(2);
  });
  it('refuses a draft sent to another day’s address', async () => {
    const draft = await submit(ordinaryInput('2027-07-30'));
    const res = await approve('2027-07-31', draft.json.id, await tag('2027-07-31'));
    expect(res.status).toBe(404);
  });
  it('replays the same answer after a lost response, and acts once', async () => {
    const date = '2027-07-16';
    const draft = await submit(ordinaryInput(date));
    const [k, before] = [key(), await tag(date)];
    const first = await approve(date, draft.json.id, before, 'approver', k);
    const again = await approve(date, draft.json.id, before, 'approver', k);
    expect(again.json).toEqual(first.json);
    expect(await count('worship.day_revision', `local_date = '${date}'`)).toBe(1);
    expect((await approve(date, draft.json.id, `"d-${date}-r1"`, 'approver', k)).json.code).toBe(
      'idempotency_conflict',
    );
  });
  it('checks the grant before replaying', async () => {
    const date = '2027-07-17';
    await h.person('leaver', [{ role: 'timetable_approver', at: 'a1' }]);
    const draft = await submit(ordinaryInput(date));
    const [k, before] = [key(), await tag(date)];
    expect((await approve(date, draft.json.id, before, 'leaver', k)).status).toBe(200);
    await h.t.admin.query(
      'update registry.role_grant set revoked_at = now() where person_id = $1',
      [h.personId('leaver')],
    );
    expect((await approve(date, draft.json.id, before, 'leaver', k)).json.code).toBe('forbidden');
  });
  it('refuses an old view, a weak tag, a wildcard and a missing tag', async () => {
    const date = '2027-07-18';
    const draft = await submit(ordinaryInput(date));
    for (const bad of [`"d-${date}-r3"`, `W/"d-${date}-r0"`, '*'])
      expect((await approve(date, draft.json.id, bad)).status, bad).toBe(412);
    const missing = await h.call('PUT', `${SITE}/days/${date}`, {
      as: 'approver',
      headers: key(),
      body: { draftId: draft.json.id },
    });
    expect([missing.status, JSON.stringify(missing.json.issues)]).toEqual([
      400,
      expect.stringContaining('if-match'),
    ]);
  });
  it('refuses a draft written against an older revision', async () => {
    const date = '2027-07-19';
    const old = await submit(ordinaryInput(date), 'editor');
    await insertPublishedDay(h.t.admin, 'a1', ordinaryInput(date), {
      author: h.personId('editor2'),
      approver: h.personId('approver'),
    });
    const view = await h.call('GET', `${SITE}/drafts/${idOf(old)}`, { as: 'approver' });
    expect(view.json).toMatchObject({ baseRevision: 0, liveRevision: 1, upToDate: false });
    expect((await approve(date, old.json.id, await tag(date))).json.code).toBe('draft_outdated');
  });
});

describe('withdrawal and rejection', () => {
  it('needs two people, clears the public day, and can be restored', async () => {
    const date = '2027-07-20';
    const withdraw = (as = 'editor') =>
      h.call('POST', `${SITE}/drafts`, {
        as,
        headers: key(),
        body: { action: 'withdraw', date, note: 'Hall closed by a burst pipe' },
      });
    expect((await withdraw()).json.code).toBe('nothing_to_withdraw');
    const first = await submit(ordinaryInput(date));
    await approve(date, first.json.id, await tag(date));
    const draft = await withdraw('both');
    expect((draft.json.changes as { kind: string }[]).every((c) => c.kind === 'removed')).toBe(
      true,
    );
    expect((await approve(date, draft.json.id, await tag(date), 'both')).json.code).toBe(
      'own_draft',
    );
    expect((await approve(date, draft.json.id, await tag(date))).json).toMatchObject({
      status: 'withdrawn',
      revision: 2,
    });
    expect(await shown(date)).toEqual({ revision: 2, day: null });
    const again = await submit(ordinaryInput(date));
    expect((await approve(date, again.json.id, await tag(date))).json).toMatchObject({
      status: 'live',
      revision: 3,
    });
  });
  it('sends a draft back once, with a reason the author can read', async () => {
    const date = '2027-07-21';
    const draft = await submit(ordinaryInput(date));
    const reject = () =>
      h.call('POST', `${SITE}/drafts/${idOf(draft)}/rejection`, {
        as: 'approver',
        body: { reason: 'Asr is on page 2, not page 1' },
      });
    expect((await reject()).status).toBe(200);
    expect((await reject()).json.code).toBe('draft_closed');
    expect(
      (await h.call('GET', `${SITE}/drafts/${idOf(draft)}`, { as: 'editor' })).json,
    ).toMatchObject({ status: 'rejected', rejection: 'Asr is on page 2, not page 1' });
    expect((await approve(date, draft.json.id, await tag(date))).json.code).toBe('draft_closed');
  });
});

describe('what a draft may contain', () => {
  const base = ordinaryInput('2027-07-22');
  it('reports every error with its field, and saves nothing', async () => {
    const before = await count('worship.draft');
    const bad = {
      ...base,
      slots: base.slots.map((s) =>
        s.kind === 'asr' ? { ...s, congregation: { time: '12:00' } } : s,
      ),
    };
    const res = await submit(bad);
    expect([res.status, res.json.code]).toEqual([422, 'invalid_day']);
    expect(res.json.issues).toContainEqual(
      expect.objectContaining({ path: 'asr.1.congregation', code: 'time_order' }),
    );
    expect(await count('worship.draft')).toBe(before);
  });
  it('refuses past days, far years, expired sources and unchanged days', async () => {
    expect((await submit(ordinaryInput('2027-07-07'))).json.code).toBe('date_in_past');
    expect((await submit(ordinaryInput('2029-07-07'))).json.code).toBe('date_too_far');
    expect(
      (await submit(base, 'editor', { source: { ...source, expiresAt: '2027-07-21T12:00:00Z' } }))
        .json.code,
    ).toBe('source_expired');
    const people = { author: h.personId('editor'), approver: h.personId('approver') };
    await insertPublishedDay(h.t.admin, 'a1', base, people, { source: source.reference });
    expect((await submit(base)).json.code).toBe('no_change');
    expect(
      (await submit(base, 'editor', { source: { reference: 'Corrected source' } })).status,
    ).toBe(201);
  });
  it('shows a missing iqamah as a warning, never as a filled-in time', async () => {
    const res = await submit(
      ordinaryInput('2027-07-24', { dhuhr: { kind: 'dhuhr', seq: 1, adhan: { time: '13:12' } } }),
    );
    expect(res.json).toMatchObject({ warnings: 1 });
    expect(
      (res.json.day as { slots: { kind: string; congregation: unknown }[] }).slots.find(
        (s) => s.kind === 'dhuhr',
      )?.congregation,
    ).toBeNull();
  });
  it('replaces the same author’s earlier draft and leaves a colleague’s alone', async () => {
    const date = '2027-07-25';
    const mine = await submit(ordinaryInput(date), 'editor');
    const theirs = await submit(ordinaryInput(date), 'editor2');
    await submit({ ...ordinaryInput(date), sunrise: { time: '04:55' } }, 'editor');
    const status = async (id: unknown) =>
      (await h.call('GET', `${SITE}/drafts/${String(id)}`, { as: 'editor' })).json.status;
    expect([await status(mine.json.id), await status(theirs.json.id)]).toEqual([
      'superseded',
      'submitted',
    ]);
  });
});

describe('import', () => {
  const head =
    'date,sunrise,fajr_adhan,fajr_iqamah,dhuhr_adhan,dhuhr_iqamah,asr_adhan,asr_iqamah,maghrib_adhan,maghrib_iqamah,isha_adhan,isha_iqamah';
  const row = (date: string, dhuhr = '13:30') =>
    `${date},04:52,03:12,04:00,13:12,${dhuhr},17:30,18:30,21:30,21:35,22:45,23:00`;
  const send = (rows: string[], commit: boolean, headers = key(), as = 'editor') =>
    h.call('POST', `${SITE}/imports`, {
      as,
      headers,
      body: { csv: [head, ...rows].join('\n'), source, commit },
    });

  it('checks first, then submits every day at once', async () => {
    const rows = ['2027-08-02', '2027-08-03', '2027-08-05'].map((d) => row(d));
    const check = await send(rows, false);
    expect(check.json).toMatchObject({
      committed: false,
      days: 3,
      unchanged: 0,
      missingDates: ['2027-08-04'],
      rowErrors: [],
    });
    expect(await count('worship.draft', `local_date >= '2027-08-01'`)).toBe(0);
    const k = key();
    const done = await send(rows, true, k);
    expect(done.json).toMatchObject({ committed: true });
    expect((await send(rows, true, k)).json).toEqual(done.json);
    expect(await count('worship.draft', `local_date >= '2027-08-01'`)).toBe(3);
    const [first] = done.json.results as { draftId: string; date: string }[];
    expect((await approve('2027-08-02', first?.draftId, await tag('2027-08-02'))).status).toBe(200);
    expect((await send(rows, false)).json).toMatchObject({ unchanged: 1 });
  });
  it('saves nothing when one line is wrong', async () => {
    const pastLine = await send([row('2027-08-10'), row('2026-08-12')], true);
    expect(pastLine.json).toMatchObject({
      committed: false,
      rowErrors: [{ line: 3, message: '2026-08-12 has passed.' }],
    });
    const badOrder = await send([row('2027-08-10'), row('2027-08-11', '12:00')], true);
    expect(badOrder.json).toMatchObject({ committed: false, rowErrors: [] });
    expect((badOrder.json.results as unknown[])[1]).toMatchObject({
      date: '2027-08-11',
      draftId: null,
      issues: [{ code: 'time_order' }],
    });
    expect(await count('worship.draft', `local_date between '2027-08-10' and '2027-08-12'`)).toBe(
      0,
    );
  });
  it('takes a full year in one file', async () => {
    const rows = Array.from({ length: 366 }, (_, i) =>
      new Date(Date.UTC(2027, 6, 23 + i)).toISOString().slice(0, 10),
    ).map((d) => row(d, d === '2027-08-02' ? '13:45' : '13:30'));
    const res = await send(rows, true, key(), 'editor2');
    expect(res.json).toMatchObject({ days: 366, missingDates: [], rowErrors: [], committed: true });
  });
});

describe('independent sites', () => {
  it('publishing at one mosque changes nothing at another', async () => {
    const people = { author: h.personId('b1-both'), approver: h.personId('network') };
    await insertPublishedDay(h.t.admin, 'b1', fridayInput(), people);
    expect((await shown(FRIDAY, IDS.b1))?.revision).toBe(1);
    expect((await shown(FRIDAY))?.revision).toBe(8);
  });
  it('a draft from another mosque does not exist here', async () => {
    const theirs = await h.call('POST', `/v1/mosques/${IDS.b1}/drafts`, {
      as: 'b1-both',
      headers: key(),
      body: { action: 'publish', day: ordinaryInput('2027-07-26'), source },
    });
    expect(theirs.status).toBe(201);
    expect((await h.call('GET', `${SITE}/drafts/${idOf(theirs)}`, { as: 'approver' })).status).toBe(
      404,
    );
    expect((await approve('2027-07-26', theirs.json.id, await tag('2027-07-26'))).status).toBe(404);
    expect(
      (
        await h.call('POST', `${SITE}/drafts/${idOf(theirs)}/rejection`, {
          as: 'approver',
          body: { reason: 'x' },
        })
      ).status,
    ).toBe(404);
  });
  it('an author can take back their own waiting draft, once, and nobody else’s', async () => {
    const date = '2027-07-27';
    const draft = await submit(ordinaryInput(date));
    const back = (as: string) =>
      h
        .call('DELETE', `${SITE}/drafts/${idOf(draft)}`, { as })
        .then((r) => [r.status, r.json.code]);
    await h.person('other-editor', [{ role: 'timetable_editor', at: 'a1' }]);
    expect(await back('other-editor')).toEqual([403, 'not_your_draft']);
    expect(await back('approver')).toEqual([403, 'forbidden']);
    expect(await back('b1-both')).toEqual([403, 'forbidden']);
    expect(await back('editor')).toEqual([200, undefined]);
    expect(await back('editor')).toEqual([409, 'draft_closed']);
    expect((await approve(date, draft.json.id, await tag(date))).json.code).toBe('draft_closed');
  });
  it('lists every date of a month: live, withdrawn, waiting or missing', async () => {
    const people = { author: h.personId('editor'), approver: h.personId('approver') };
    await insertPublishedDay(h.t.admin, 'a1', ordinaryInput('2028-07-31'), people);
    await insertPublishedDay(h.t.admin, 'a1', ordinaryInput('2028-08-01'), people);
    await insertPublishedDay(h.t.admin, 'a1', { withdraw: '2028-08-01' }, people);
    await insertPublishedDay(h.t.admin, 'a2', ordinaryInput('2028-08-02'), people);
    expect((await submit(ordinaryInput('2028-08-03'))).status).toBe(201);
    expect((await submit(ordinaryInput('2028-08-03'), 'editor2')).status).toBe(201);
    const res = await h.call('GET', `${SITE}/days?from=2028-07-31&count=5`, { as: 'approver' });
    const items = res.json.items as { date: string; status: string; waiting: number }[];
    expect(items.map((d) => [d.date, d.status, d.waiting])).toEqual([
      ['2028-07-31', 'live', 0],
      ['2028-08-01', 'withdrawn', 0],
      ['2028-08-02', 'empty', 0],
      ['2028-08-03', 'empty', 2],
      ['2028-08-04', 'empty', 0],
    ]);
    const plain = await h.call('GET', `${SITE}/days`, { as: 'editor' });
    expect((plain.json.items as { date: string }[])[0]?.date).toBe('2027-07-08');
    for (const bad of ['from=2027-02-30', 'count=63', 'count=0'])
      expect((await h.call('GET', `${SITE}/days?${bad}`, { as: 'editor' })).status).toBe(400);
  });
  it('network support sees how far ahead each site is approved, and nothing more', async () => {
    h.setNow(new Date('2027-07-15T10:00:00Z'));
    await h.person('support', [{ role: 'network_support' }]);
    const res = await h.call('GET', '/v1/network/operators', { as: 'support' });
    const sites = (res.json.items as { sites: { id: string; timetable: object }[] }[]).flatMap(
      (o) => o.sites,
    );
    expect(sites.find((s) => s.id === IDS.a1)?.timetable).toEqual({
      today: 'approved',
      approvedThrough: '2027-07-17',
    });
    expect(sites.find((s) => s.id === IDS.a2)?.timetable).toEqual({
      today: 'missing',
      approvedThrough: null,
    });
    expect(res.text).not.toMatch(/13:30|jumuah|Fictional printed/);
  });
  it('does not count a day whose source ends before the day does', () => {
    const now = new Date('2027-07-15T10:00:00Z');
    const day = (date: string, sourceExpiresAt: string | null) => ({
      date,
      withdrawn: false,
      sourceExpiresAt: sourceExpiresAt ? new Date(sourceExpiresAt) : null,
    });
    const of = (...days: ReturnType<typeof day>[]) => health(days, '2027-07-15', now);
    // Midnight in London is 23:00 UTC.
    const [full, short] = ['2027-07-16T23:00:00Z', '2027-07-16T22:59:59Z'];
    expect(of(day('2027-07-15', null), day('2027-07-16', full))).toEqual({
      today: 'approved',
      approvedThrough: '2027-07-16',
    });
    expect(of(day('2027-07-15', null), day('2027-07-16', short)).approvedThrough).toBe(
      '2027-07-15',
    );
    expect(of(day('2027-07-15', '2027-07-15T10:00:00Z')).today).toBe('expired');
    expect(of(day('2027-07-15', '2027-07-15T10:00:01Z')).today).toBe('approved');
    expect(of().today).toBe('missing');
  });
});
