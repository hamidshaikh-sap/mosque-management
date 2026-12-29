/**
 * Written by an independent reviewer of the timetable module. Each test states the safe
 * behaviour, so a failing test is a finding. All names, places and times are invented.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DayInput, SlotInput } from '@mosque/domain';
import { checkDay, nextCongregation } from '@mosque/domain';
import { fridayInput, mustResolve, ordinaryInput } from '@mosque/domain/testing';
import { insertPublishedDay } from '@mosque/db/testing';
import { IDS, PUBLIC, STAFF, startHarness, type Harness } from './harness.js';
import { startProvider, type TestProvider } from './provider.js';

let h: Harness;
let idp: TestProvider;
type Res = Awaited<ReturnType<Harness['call']>>;
type Json = Record<string, unknown>;
let n = 0;
const START = new Date('2027-07-08T10:00:00Z');
const key = () => ({ 'idempotency-key': `attack-key-${String(++n).padStart(12, '0')}` });
const source = { reference: 'Fictional printed timetable, page 1' };
const SITE = `/v1/mosques/${IDS.a1}`;
const q = async (text: string, values: unknown[] = []) =>
  (await h.t.admin.query<Json>(text, values)).rows;
const count = async (table: string, where = 'true') =>
  Number((await q(`select count(*)::int as n from ${table} where ${where}`))[0]?.n);

beforeAll(async () => {
  idp = await startProvider([`${STAFF}/v1/auth/callback`, `${PUBLIC}/v1/auth/callback`]);
  h = await startHarness({ at: START, issuer: idp.issuer });
  await h.person('editor', [{ role: 'timetable_editor', at: 'a1' }]);
  await h.person('editor2', [{ role: 'timetable_editor', at: 'a1' }]);
  await h.person('approver', [{ role: 'timetable_approver', at: 'a1' }]);
  await h.person('approver2', [{ role: 'timetable_approver', at: 'a1' }]);
  await h.person('both', [
    { role: 'timetable_editor', at: 'a1' },
    { role: 'timetable_approver', at: 'a1' },
  ]);
  await h.person('admin', [{ role: 'site_admin', at: 'a1' }]);
  await h.person('operator', [{ role: 'operator_admin', at: 'orgA' }]);
  await h.person('network', [{ role: 'network_admin' }]);
});
afterAll(async () => {
  await h.stop();
  await idp.stop();
});

const submit = (day: DayInput, as = 'editor', extra: object = {}, headers = key()) =>
  h.call('POST', `${SITE}/drafts`, {
    as,
    headers,
    body: { action: 'publish', day, source, ...extra },
  });
const withdraw = (date: string, note = 'Hall closed', as = 'editor') =>
  h.call('POST', `${SITE}/drafts`, {
    as,
    headers: key(),
    body: { action: 'withdraw', date, note },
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
const tag = async (date: string) =>
  String((await h.call('GET', `${SITE}/days/${date}`, { as: 'approver' })).headers.etag);
const publish = async (day: DayInput, extra: object = {}) => {
  const draft = await submit(day, 'editor', extra);
  expect(draft.status, draft.text).toBe(201);
  const done = await approve(day.date, draft.json.id, await tag(day.date));
  expect(done.status, done.text).toBe(200);
};
const HEAD =
  'date,sunrise,fajr_adhan,fajr_iqamah,dhuhr_adhan,dhuhr_iqamah,asr_adhan,asr_iqamah,maghrib_adhan,maghrib_iqamah,isha_adhan,isha_iqamah';
const row = (date: string, dhuhr = '13:30') =>
  `${date},04:52,03:12,04:00,13:12,${dhuhr},17:30,18:30,21:30,21:35,22:45,23:00`;
const send = (csv: string, commit = true, as = 'editor', headers = key()) =>
  h.call('POST', `${SITE}/imports`, { as, headers, body: { csv, source, commit } });
const lines = (res: Res) => (res.json.rowErrors as { line: number }[]).map((e) => e.line);
/** Did the person learn of a problem anywhere in the answer? */
const told = (res: Res) =>
  (res.json.rowErrors as unknown[]).length +
  (res.json.results as { issues: unknown[] }[]).reduce((s, r) => s + r.issues.length, 0);

const waiting = async () =>
  Number(
    (
      await q(
        "select count(*)::int as n from pg_stat_activity where datname = current_database() and usename = 'mosque_api' and wait_event_type = 'Lock'",
      )
    )[0]?.n,
  );

describe('T1. an imported cell is kept, or refused with its line', () => {
  it('T1a a long Hijri label is not cut short', async () => {
    const label = `${'Expected by calculation for the committee on that evening and '}not yet confirmed`;
    expect(label.length).toBeGreaterThan(60);
    const res = await send(`${HEAD},hijri_label\n${row('2027-08-02')},${label}`);
    const [d] = await q(
      `select day->>'hijriLabel' as label from worship.draft where local_date = '2027-08-02'`,
    );
    if (res.json.committed)
      expect({ told: told(res), label: d?.label }).toEqual({ told: 0, label });
    else expect(lines(res)).toEqual([2]);
  });
  it('T1b a long venue is not cut short', async () => {
    const venue = `${'Community centre on Sample Lane by the side door opposite the main car park and '}NOT the main hall`;
    const res = await send(`${HEAD},dhuhr_venue\n${row('2027-08-03')},${venue}`);
    const [d] = await q(
      `select jsonb_path_query_first(day, '$.slots[*] ? (@.kind == "dhuhr").venue') #>> '{}' as venue from worship.draft where local_date = '2027-08-03'`,
    );
    if (res.json.committed)
      expect({ told: told(res), venue: d?.venue }).toEqual({ told: 0, venue });
    else expect(lines(res)).toEqual([2]);
  });
  it('T1c a character at the cut does not break the import', async () => {
    const res = await send(`${HEAD},hijri_label\n${row('2027-08-04')},${'x'.repeat(59)}🌙 more`);
    expect(res.status, res.text).toBe(200);
  });
  it('T1d a venue for a session with no times is reported, not dropped', async () => {
    const res = await send(
      `${HEAD},jumuah_1_iqamah,jumuah_2_iqamah,jumuah_2_venue\n${row('2027-08-06')},13:30,,Community centre`,
      false,
    );
    expect(told(res), res.text).toBeGreaterThan(0);
  });
  it('T1e a Friday typed on a 12-hour clock is not read as the early morning', async () => {
    const res = await send(
      'date,fajr_iqamah,dhuhr_iqamah,jumuah_1_khutbah,jumuah_1_iqamah,asr_iqamah,maghrib_iqamah,isha_iqamah\n' +
        '2027-08-13,4:00,not held,1:15,1:30,6:30,9:30,11:00',
    );
    expect({ committed: res.json.committed, told: told(res) > 0 }).toEqual({
      committed: false,
      told: true,
    });
  });
  it('T1f one Jumu’ah typed as 1:30 among 24-hour times is questioned', async () => {
    const res = await send(
      'date,fajr_iqamah,dhuhr_iqamah,jumuah_1_iqamah,asr_iqamah,maghrib_iqamah,isha_iqamah\n' +
        '2027-08-20,04:00,not held,1:30,18:30,21:35,23:00',
      false,
    );
    expect(told(res), res.text).toBeGreaterThan(0);
  });
  it.each([
    ['formula', '=A1'],
    ['Arabic-Indic digits', '١٣:٣٠'],
    ['12-hour marker', '1:30 pm'],
    ['midnight as 24:00', '24:00'],
    ['seconds', '13:30:00'],
    ['a dash', '-'],
  ])('T1g %s stops the whole file and names the line', async (_, cell) => {
    const before = await count('worship.draft');
    const res = await send([HEAD, row('2027-08-09'), row('2027-08-10', cell)].join('\n'));
    expect([res.json.committed, lines(res)]).toEqual([false, [3]]);
    expect(await count('worship.draft')).toBe(before);
  });
  it.each([
    ['semicolons', (s: string) => s.replaceAll(',', ';')],
    ['tabs', (s: string) => s.replaceAll(',', '\t')],
    ['a near-duplicate column', (s: string) => s.replace('dhuhr_adhan', 'Fajr 1 Iqamah')],
    ['a misspelt column', (s: string) => s.replace('asr_iqamah', 'asr_iqama')],
  ])('T1h %s stops the whole file', async (_, change) => {
    const res = await send(change([HEAD, row('2027-08-09')].join('\n')));
    expect([res.json.committed, lines(res).length > 0]).toEqual([false, true]);
  });
  it('T1i takes a BOM, Windows line ends, blank lines and dates in any order', async () => {
    const res = await send(
      `\uFEFF${HEAD}\r\n\r\n${row('2027-08-12')}\r\n${row('2027-08-11')}\r\n`,
      false,
    );
    expect(res.json).toMatchObject({ days: 2, rowErrors: [], missingDates: [] });
  });
  it('T1j 401 days are refused and 400 are taken', async () => {
    const day = (i: number) => new Date(Date.UTC(2027, 6, 9 + i)).toISOString().slice(0, 10);
    const file = (size: number) =>
      [HEAD, ...Array.from({ length: size }, (_, i) => row(day(i)))].join('\n');
    expect(lines(await send(file(401), false))).toEqual([1]);
    expect((await send(file(400), false)).json).toMatchObject({ days: 400, rowErrors: [] });
  });
});

describe('T2. every problem names its own line', () => {
  it('T2a after a cell that holds a Windows line break', async () => {
    const file = `${HEAD},dhuhr_venue\r\n${row('2027-08-09')},"Main\r\nhall"\r\n${row('2027-08-10', 'bad')},x\r\n`;
    expect(file.split('\r\n')[3]).toContain('bad'); // line 4 in any editor
    expect(lines(await send(file, false))).toEqual([4]);
  });
  it('T2b in every line with the wrong number of cells, not only the first', async () => {
    const res = await send(
      [HEAD, `${row('2027-08-09')},extra`, row('2027-08-10'), row('2027-08-11', 'bad')].join('\n'),
      false,
    );
    expect(lines(res)).toEqual([2, 4]);
  });
  it('T2c in a heading that does not start on the first line', async () => {
    expect(lines(await send(`\n\n${HEAD},typo\n${row('2027-08-09')},x`, false))).toEqual([3]);
  });
});

const codes = (day: DayInput) => {
  const { day: ok, issues } = checkDay(day);
  return { accepted: ok !== null, issues: issues.map((i) => i.code) };
};
const at = (time: string, offset?: string) => (offset ? { time, offset } : { time });
const plus = (day: DayInput, ...slots: SlotInput[]): DayInput => ({
  ...day,
  slots: [...day.slots, ...slots],
});

describe('T3. services after midnight and order between prayers', () => {
  const DATE = '2027-08-24';
  const ramadan = (isha: SlotInput, taraweeh: string): DayInput => ({
    ...plus(ordinaryInput(DATE, { isha }), {
      kind: 'taraweeh',
      seq: 1,
      congregation: at(taraweeh),
    }),
    occasion: 'ramadan',
  });
  it('T3a Taraweeh after midnight is refused when Isha’s iqamah is not confirmed yet', async () => {
    const day = ramadan({ kind: 'isha', seq: 1, adhan: at('22:45') }, '00:15');
    const res = await submit(day);
    // As accepted, this is 00:15 on the 24th: the night before the one that was meant.
    expect(res.status, JSON.stringify(res.json.day)).toBe(422);
  });
  it('T3b Taraweeh after midnight is refused when Isha’s iqamah is known', () => {
    const isha = { kind: 'isha' as const, seq: 1, adhan: at('22:45'), congregation: at('23:00') };
    expect(codes(ramadan(isha, '00:15'))).toEqual({ accepted: false, issues: ['time_order'] });
  });
  it('T3c last night’s Isha does not stand in for tonight’s', () => {
    const { issues } = codes(
      ordinaryInput(DATE, {
        isha: { kind: 'isha', seq: 1, congregation: at('00:20'), priorServiceDate: '2027-08-23' },
      }),
    );
    expect(issues).toContain('missing_daily_prayer');
  });
  it('T3d a carried-over service must be before Fajr', () => {
    const late = ordinaryInput(DATE, {
      isha: { kind: 'isha', seq: 1, congregation: at('22:45'), priorServiceDate: '2027-08-23' },
    });
    const reversed: DayInput = {
      ...ordinaryInput(DATE),
      slots: (['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const).map((kind, i) => ({
        kind,
        seq: 1,
        congregation: at(`${23 - i}:00`),
        priorServiceDate: '2027-08-23',
      })),
    };
    expect([codes(late).accepted, codes(reversed).accepted]).toEqual([false, false]);
  });
  it('T3e no Fajr session is after sunrise', () => {
    const day = plus(ordinaryInput(DATE), { kind: 'fajr', seq: 2, congregation: at('06:30') });
    expect(codes(day).accepted).toBe(false);
  });
  it('T3f Jumu’ah before Fajr is refused when no sunrise was supplied', () => {
    const { sunrise: _, ...friday } = fridayInput('14:15', '14:30');
    const day = {
      ...friday,
      slots: friday.slots.map((s) =>
        s.kind === 'jumuah' && s.seq === 1
          ? { ...s, khutbah: at('01:15'), congregation: at('01:30') }
          : s,
      ),
    };
    expect(codes(day).accepted).toBe(false);
  });
  it('T3g a daily prayer takes no khutbah (decision 0004)', () => {
    const fajr = { kind: 'fajr' as const, seq: 1, khutbah: at('03:30'), congregation: at('04:00') };
    expect(codes(ordinaryInput(DATE, { fajr })).accepted).toBe(false);
  });
  it('T3h both clock changes are held for a decision, and the days beside them are not', () => {
    const fajr = (date: string, adhan: object, iqamah: object) =>
      codes(
        ordinaryInput(date, {
          fajr: { kind: 'fajr', seq: 1, adhan, congregation: iqamah } as SlotInput,
        }),
      );
    expect(fajr('2027-03-28', at('01:30'), at('04:00')).issues).toEqual(['time_does_not_exist']);
    expect(fajr('2027-10-31', at('01:30'), at('04:00')).issues).toEqual(['offset_required']);
    expect(fajr('2027-10-31', at('01:45', '+01:00'), at('01:15', '+00:00')).accepted).toBe(true);
    expect(fajr('2027-10-31', at('01:30', '+00:00'), at('01:45', '+01:00')).issues).toEqual([
      'time_order',
    ]);
    for (const date of ['2027-03-27', '2027-03-29', '2027-10-30', '2027-11-01'])
      expect(fajr(date, at('01:30'), at('04:00')).accepted, date).toBe(true);
  });
});

describe('T3i. what is still to come', () => {
  it('T3i an unconfirmed Fajr is not still due at noon', () => {
    const day = mustResolve(
      ordinaryInput('2027-08-24', { fajr: { kind: 'fajr', seq: 1, adhan: at('03:12') } }),
    );
    const found = nextCongregation([day], Date.parse('2027-08-24T11:00:00Z'), 'Europe/London');
    expect(found.next?.kind).toBe('dhuhr');
    expect(found.unconfirmedBefore.map((s) => s.kind)).toEqual([]);
  });
});

describe('T4. the approver sees every difference and nobody approves alone', () => {
  it('T4a a draft that only changes the source or its expiry shows a difference', async () => {
    const date = '2027-09-07';
    await publish(ordinaryInput(date));
    const draft = await submit(ordinaryInput(date), 'editor', {
      source: { ...source, expiresAt: '2027-09-07T03:00:00Z' },
    });
    expect(draft.status, draft.text).toBe(201);
    // Approving this hides the day's times from 04:00, so "no difference" would mislead.
    expect(draft.json.changes).not.toEqual([]);
  });
  it('T4b an importer cannot approve the import, by any draft or any key', async () => {
    const k = key();
    const res = await send([HEAD, row('2027-09-08')].join('\n'), true, 'both', k);
    const id = (res.json.results as { draftId: string }[])[0]?.draftId;
    const none = await tag('2027-09-08');
    for (const headers of [k, key()]) {
      const mine = await approve('2027-09-08', id, none, 'both', headers);
      expect(['own_draft', 'idempotency_conflict']).toContain(mine.json.code);
    }
    expect((await approve('2027-09-08', id, none)).status).toBe(200);
  });
  it('T4c two session cookies in one request act as one person', async () => {
    const date = '2027-09-09';
    const draft = await submit(ordinaryInput(date), 'both');
    for (const cookie of [
      '__Host-staff=both; __Host-staff=approver',
      '__Host-staff=approver; __Host-staff=both',
    ]) {
      const res = await h.call('PUT', `${SITE}/days/${date}`, {
        as: 'both',
        headers: { ...key(), cookie, 'if-match': await tag(date) },
        body: { draftId: draft.json.id },
      });
      expect(['own_draft', 'csrf'], cookie).toContain(res.json.code);
    }
  });
  it('T4d a rejection and an approval at the same moment have one winner', async () => {
    for (let i = 10; i < 20; i++) {
      const date = `2027-09-${i}`;
      const draft = await submit(ordinaryInput(date));
      const none = await tag(date);
      const [yes, no] = await Promise.all([
        approve(date, draft.json.id, none),
        h.call('POST', `${SITE}/drafts/${String(draft.json.id)}/rejection`, {
          as: 'approver2',
          body: { reason: 'Check page 2' },
        }),
      ]);
      expect([yes.status, no.status].sort()).toEqual([200, 409]);
      const live = await count('pub.day', `local_date = '${date}'`);
      expect(live).toBe(yes.status === 200 ? 1 : 0);
    }
  });
  it('T4e a draft replaced by its author while it is being approved gives one clear result', async () => {
    for (let i = 20; i < 28; i++) {
      const date = `2027-09-${i}`;
      const draft = await submit(ordinaryInput(date));
      const none = await tag(date);
      const [yes, next] = await Promise.all([
        approve(date, draft.json.id, none),
        submit({ ...ordinaryInput(date), sunrise: at('04:59') }),
      ]);
      expect(next.status).toBe(201);
      const [shown] = await q(
        `select day->'sunrise'->>'local' as sunrise from pub.day where local_date = $1`,
        [date],
      );
      if (yes.status === 200) expect(shown?.sunrise).toBe('04:52');
      else expect([yes.json.code, shown]).toEqual(['draft_closed', undefined]);
    }
  });
});

describe('T4f. one open draft from each author', () => {
  it('T4g a corrected file that matches the live day retires the author’s wrong draft', async () => {
    const date = '2027-10-06';
    await publish(ordinaryInput(date));
    const wrong = await send([HEAD, row(date, '14:30')].join('\n'));
    const id = (wrong.json.results as { draftId: string }[])[0]?.draftId ?? '';
    expect((await send([HEAD, row(date)].join('\n'))).json).toMatchObject({ unchanged: 1 });
    // The author's latest file says 13:30. Their 14:30 must not still be waiting for approval.
    const res = await approve(date, id, await tag(date));
    expect([res.status, res.json.code]).toEqual([409, 'draft_closed']);
  });
  it('T4f two submissions at the same moment leave one draft in the queue', async () => {
    const date = '2027-10-05';
    const sent = await Promise.all(
      ['04:51', '04:52', '04:53', '04:54'].map((time) =>
        submit({ ...ordinaryInput(date), sunrise: at(time) }),
      ),
    );
    expect(sent.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(await count('worship.draft', `local_date = '${date}' and status = 'submitted'`)).toBe(1);
  });
});

describe('T5. one transaction, one answer', () => {
  const rowsFor = async (date: string) => ({
    revisions: await count('worship.day_revision', `local_date = '${date}'`),
    slots: await count('worship.slot', `local_date = '${date}'`),
    public: await count('pub.day', `local_date = '${date}'`),
    audit: await count('ops.audit', `action = 'day.published' and detail->>'date' = '${date}'`),
    outbox: await count('ops.outbox', `payload->>'date' = '${date}'`),
  });
  it.each(['worship.slot', 'worship.day_head', 'pub.day', 'ops.audit', 'ops.outbox'])(
    'T5a a fault while writing %s leaves nothing behind, and the same key still works',
    async (table) => {
      const date = `2027-10-${10 + ['worship.slot', 'worship.day_head', 'pub.day', 'ops.audit', 'ops.outbox'].indexOf(table)}`;
      const note = 'Call Example Person on 01632 960199';
      const draft = await submit(ordinaryInput(date), 'editor', { note });
      const [k, none] = [key(), await tag(date)];
      await q(
        `create function app.fault() returns trigger language plpgsql as $$ begin raise exception 'fault near %', new; end $$`,
      );
      await q(
        `create trigger fault before ${table === 'worship.day_head' ? 'update' : 'insert'} on ${table} for each row execute function app.fault()`,
      );
      const failed = await approve(date, draft.json.id, none, 'approver', k);
      await q(`drop trigger fault on ${table}`);
      await q('drop function app.fault()');
      expect(failed.status).toBe(500);
      expect(await rowsFor(date)).toEqual({
        revisions: 0,
        slots: 0,
        public: 0,
        audit: 0,
        outbox: 0,
      });
      expect(await count('ops.idempotency_key', `key = '${k['idempotency-key']}'`)).toBe(0);
      expect(h.logs.join('\n')).not.toMatch(/Example Person|960199/);
      expect((await approve(date, draft.json.id, none, 'approver', k)).status).toBe(200);
      expect(await rowsFor(date)).toMatchObject({
        revisions: 1,
        slots: 5,
        public: 1,
        audit: 1,
        outbox: 1,
      });
    },
  );
  it('T5b the same decision sent four times at once acts once and answers alike', async () => {
    const date = '2027-10-16';
    const draft = await submit(ordinaryInput(date));
    const [k, none] = [key(), await tag(date)];
    const all = await Promise.all(
      Array.from({ length: 4 }, () => approve(date, draft.json.id, none, 'approver', k)),
    );
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    for (const r of all) expect(r.json).toEqual(all[0]?.json);
    expect(await rowsFor(date)).toMatchObject({ revisions: 1, outbox: 1, audit: 1 });
  });
  it('T5b2 one key cannot serve two kinds of request', async () => {
    const k = key();
    expect((await submit(ordinaryInput('2027-10-20'), 'editor', {}, k)).status).toBe(201);
    const other = await send([HEAD, row('2027-10-21')].join('\n'), true, 'editor', k);
    expect(other.json.code).toBe('idempotency_conflict');
  });
  it('T5c a replay is refused while the mosque is suspended', async () => {
    const date = '2027-10-17';
    const draft = await submit(ordinaryInput(date));
    const [k, none] = [key(), await tag(date)];
    expect((await approve(date, draft.json.id, none, 'approver', k)).status).toBe(200);
    await q(`update registry.mosque set status = 'suspended' where id = $1`, [IDS.a1]);
    const again = await approve(date, draft.json.id, none, 'approver', k);
    await q(`update registry.mosque set status = 'listed' where id = $1`, [IDS.a1]);
    expect(again.json.code).toBe('suspended');
  });
  it('T5d a withdrawal clears the public copy, and a later approval restores it', async () => {
    const date = '2027-10-18';
    await publish(ordinaryInput(date), {
      source: { ...source, expiresAt: '2027-12-01T00:00:00Z' },
    });
    const w = await withdraw(date, 'Ask for Example Person');
    expect((await approve(date, w.json.id, await tag(date))).json.status).toBe('withdrawn');
    const [gone] = await q(`select * from pub.day where local_date = $1`, [date]);
    expect(gone).toMatchObject({ day: null, source_expires_at: null, revision: 2 });
    expect(JSON.stringify(gone)).not.toMatch(/\d\d:\d\d [+]|Example Person/);
    await publish(ordinaryInput(date));
    expect((await q(`select revision from pub.day where local_date = $1`, [date]))[0]).toEqual({
      revision: 3,
    });
  });
  it('T5e reasons and notes stay out of logs, audit, outbox and the public copy', async () => {
    const date = '2027-10-19';
    const marker = 'zz-personal-marker';
    const first = await submit(ordinaryInput(date), 'editor', { note: marker });
    await h.call('POST', `${SITE}/drafts/${String(first.json.id)}/rejection`, {
      as: 'approver',
      body: { reason: marker },
    });
    await h.call('POST', `${SITE}/drafts/${String(first.json.id)}/rejection`, {
      as: 'approver',
      body: { reason: marker.repeat(100) },
    });
    await publish(ordinaryInput(date), { note: marker, source: { reference: marker } });
    for (const table of ['ops.audit', 'ops.outbox', 'pub.day'])
      expect(await count(`${table} t`, `t::text like '%${marker}%'`), table).toBe(0);
    expect(h.logs.join('\n')).not.toContain(marker);
  });
});

describe('T6. the network view', () => {
  it('T6a a day whose source has expired is not reported as approved', async () => {
    const date = '2027-07-08';
    await insertPublishedDay(
      h.t.admin,
      'a2',
      ordinaryInput(date),
      { author: h.personId('editor'), approver: h.personId('approver') },
      { sourceExpiresAt: new Date('2027-07-08T09:00:00Z') },
    );
    const res = await h.call('GET', '/v1/network/operators', { as: 'network' });
    const site = (res.json.items as { sites: { id: string; timetable: Json }[] }[])
      .flatMap((o) => o.sites)
      .find((s) => s.id === IDS.a2);
    // It is 10:00. Visitors have seen no times since the source ended at 09:00.
    expect(site?.timetable.today).not.toBe('approved');
  });
});

// Commit f263fe4: invitations, removals and administrator levels.
const cookieOf = (res: Res, name: string) =>
  (res.cookies as { name: string; value: string }[]).find((c) => c.name === name)?.value;
let ip = 1;
async function raw(url: string, cookies: string) {
  const res = await h.server.inject({
    method: 'GET',
    url,
    remoteAddress: `10.9.0.${ip++}`,
    headers: { host: new URL(STAFF).host, cookie: cookies },
  });
  return { status: res.statusCode, headers: res.headers, cookies: res.cookies } as unknown as Res;
}
/** Sign in as `sub` up to the last step, so the caller decides when the callback runs. */
async function ready(sub: string, link: string) {
  // The harness stores people under this issuer; use the same record for the real sign-in.
  await q('update identity.person set issuer = $1 where subject = $2', [idp.issuer, sub]);
  idp.signInAs({ sub, name: `Person ${sub}`, email: `${sub}@example.org` });
  const start = await raw(`/v1/auth/login${link}`, '');
  const back = (await idp.visit(String(start.headers.location))).replace(STAFF, '');
  const attempt = cookieOf(start, '__Host-login') ?? '';
  return () => raw(back, `__Host-login=${attempt}`);
}
const accept = async (sub: string, link: string) =>
  String((await (await ready(sub, link))()).headers.location);
const inDays = (d: number) => new Date(h.now().getTime() + d * 86_400_000).toISOString();
const linkOf = (res: Res) => {
  expect(res.status, res.text).toBe(201);
  return `?invitation=${new URL(String(res.json.link)).searchParams.get('invitation')}`;
};
const offer = async (as: string, email: string, role: string, days = 60) =>
  linkOf(
    await h.call(
      'POST',
      role === 'site_admin'
        ? `/v1/operators/${IDS.orgA}/mosques/${IDS.a1}/invitations`
        : `${SITE}/invitations`,
      { as, body: { role, email, reason: 'Agreed', grantExpiresAt: inDays(days) } },
    ),
  );
const grantOf = async (person: string) =>
  String(
    (
      await q('select id from registry.role_grant where person_id = $1 and revoked_at is null', [
        h.personId(person),
      ])
    )[0]?.id,
  );
const remove = (person: string, id: string, as = 'admin') =>
  h.call('DELETE', `${SITE}/grants/${id}`, { as }).then((r) => ({ person, ...r }));
const openLinks = async (as = 'admin') =>
  (await h.call('GET', `${SITE}/grants`, { as })).json.invitations as {
    id: string;
    email: string;
    role: string;
  }[];

describe('T7. access after commit f263fe4', () => {
  it('T7a a site administrator can remove an editor whom the operator has invited to be one', async () => {
    await h.person('rising', [{ role: 'timetable_editor', at: 'a1' }]);
    await offer('operator', 'rising@example.org', 'site_admin');
    const res = await remove('rising', await grantOf('rising'));
    expect([res.status, res.json.code]).toEqual([200, undefined]);
  });
  it('T7a2 nor does that invitation block the removal for ever once it has expired', async () => {
    await h.person('stuck', [{ role: 'timetable_editor', at: 'a1' }]);
    await offer('operator', 'stuck@example.org', 'site_admin');
    const start = h.now();
    h.advance(8 * 86_400_000);
    await h.person('later-admin', [{ role: 'site_admin', at: 'a1' }]);
    await h.person('later-operator', [{ role: 'operator_admin', at: 'orgA' }]);
    const access = await h.call('GET', `/v1/operators/${IDS.orgA}/access`, {
      as: 'later-operator',
    });
    const listed = (access.json.invitations as { email: string }[]).some(
      (i) => i.email === 'stuck@example.org',
    );
    const res = await remove('stuck', await grantOf('stuck'), 'later-admin');
    h.setNow(start);
    // Not listed means the operator has no way to find it and cancel it either.
    expect({ status: res.status, listed }).toEqual({ status: 200, listed: false });
  });
  it('T7b a site administrator can leave while a renewal is waiting', async () => {
    await h.person('leaving-admin', [{ role: 'site_admin', at: 'a1' }]);
    await offer('operator', 'leaving-admin@example.org', 'site_admin');
    const res = await remove('leaving-admin', await grantOf('leaving-admin'), 'leaving-admin');
    expect([res.status, res.json.code]).toEqual([200, undefined]);
  });
  it('T7c cancelling the operator’s invitation from the site gives a clear refusal, not a fault', async () => {
    await offer('operator', 'shown@example.org', 'site_admin');
    const seen = (await openLinks()).find((i) => i.email === 'shown@example.org');
    if (!seen) return; // Not listing it at all would also be safe.
    const res = await h.call('DELETE', `${SITE}/invitations/${seen.id}`, { as: 'admin' });
    expect([res.status, res.json.code]).toEqual([403, 'role_not_yours']);
  });
  it('T7d links sent to an administrator end when the operator removes them', async () => {
    await h.person('removed', [{ role: 'site_admin', at: 'a1' }]);
    const link = await offer('admin', 'removed@example.org', 'timetable_approver');
    const gone = await h.call(
      'DELETE',
      `/v1/operators/${IDS.orgA}/grants/${await grantOf('removed')}`,
      { as: 'operator' },
    );
    expect(gone.status).toBe(200);
    expect(await accept('removed', link)).toBe(`${STAFF}/?invitation=invalid`);
  });
  it('T7e renewing an administrator does not silently break the links they already sent', async () => {
    await h.person('renewing', [{ role: 'site_admin', at: 'a1' }]);
    const sent = await offer('renewing', 'newcomer@example.org', 'coordinator');
    h.advance(60_000);
    const renewal = await offer('operator', 'renewing@example.org', 'site_admin');
    expect(await accept('renewing', renewal)).toBe(`${STAFF}/?invitation=accepted`);
    const listed = (await openLinks()).some((i) => i.email === 'newcomer@example.org');
    const result = await accept('newcomer', sent);
    // Either the link still works, or the list stops calling it open.
    expect(result.endsWith('accepted') || !listed, `${result}, still listed: ${listed}`).toBe(true);
  });
  it('T7f an operator write waits for a removal already under way, then stops', async () => {
    await h.person('old-operator', [{ role: 'operator_admin', at: 'orgA' }]);
    await h.person('target-admin', [{ role: 'site_admin', at: 'a1' }]);
    const target = await grantOf('target-admin');
    const other = await h.t.admin.connect();
    try {
      await other.query('begin');
      await other.query('update registry.role_grant set revoked_at = now() where person_id = $1', [
        h.personId('old-operator'),
      ]);
      const pending = h.call('DELETE', `/v1/operators/${IDS.orgA}/grants/${target}`, {
        as: 'old-operator',
      });
      await Promise.race([pending, new Promise((r) => setTimeout(r, 700))]);
      await other.query('commit');
      const res = await pending;
      expect([res.status, res.json.code]).toEqual([403, 'forbidden']);
    } finally {
      other.release();
    }
  });
  it('T7g an operator write waits for that operator’s suspension, then stops', async () => {
    await h.person('second-target', [{ role: 'site_admin', at: 'a1' }]);
    const target = await grantOf('second-target');
    const other = await h.t.admin.connect();
    try {
      await other.query('begin');
      await other.query(`update registry.organisation set status = 'suspended' where id = $1`, [
        IDS.orgA,
      ]);
      await other.query('select 1 from registry.mosque where org_id = $1 for update', [IDS.orgA]);
      const pending = h.call('DELETE', `/v1/operators/${IDS.orgA}/grants/${target}`, {
        as: 'operator',
      });
      await Promise.race([pending, new Promise((r) => setTimeout(r, 700))]);
      await other.query('commit');
      const res = await pending;
      expect([res.status, res.json.code]).toEqual([403, 'suspended']);
    } finally {
      await q(`update registry.organisation set status = 'verified' where id = $1`, [IDS.orgA]);
      other.release();
    }
  });
  it('T7h removing someone while they accept a renewal removes them', async () => {
    await h.person('slippery', [{ role: 'timetable_editor', at: 'a1' }]);
    const id = await grantOf('slippery');
    const finish = await ready(
      'slippery',
      await offer('admin', 'slippery@example.org', 'timetable_editor'),
    );
    const other = await h.t.admin.connect();
    let removal: Res;
    let signedIn: Res;
    try {
      // Hold the grant for a moment so that both requests are under way together.
      await other.query('begin');
      await other.query('select 1 from registry.role_grant where id = $1 for update', [id]);
      const removing = remove('slippery', id);
      await expect.poll(waiting).toBe(1);
      const accepting = finish();
      await expect.poll(waiting).toBe(2);
      await other.query('commit');
      [removal, signedIn] = await Promise.all([removing, accepting]);
    } finally {
      other.release();
    }
    const left = await count(
      'registry.role_grant',
      `person_id = '${h.personId('slippery')}' and revoked_at is null`,
    );
    expect(
      { removal: removal.status, signIn: signedIn.status, activeGrants: left },
      `${removal.text} ${String(signedIn.headers.location)}`,
    ).toEqual({ removal: 200, signIn: 302, activeGrants: 0 });
  });
  it('T7h2 the removal is not the one that fails when the two requests block each other', async () => {
    await h.person('slippery2', [{ role: 'timetable_editor', at: 'a1' }]);
    const id = await grantOf('slippery2');
    const link = await offer('admin', 'slippery2@example.org', 'timetable_editor');
    const finish = await ready('slippery2', link);
    // Pause the sign-in after it has locked its invitation and before it touches the grant,
    // so that the removal is the first of the two to wait.
    await q(
      `create function app.pause() returns trigger language plpgsql as $$ begin
         if app.scope() = 'login' then perform pg_advisory_xact_lock(4242); end if; return new; end $$`,
    );
    await q(
      'create trigger a_pause before update on registry.invitation for each row execute function app.pause()',
    );
    const other = await h.t.admin.connect();
    let removal: Res;
    let signedIn: Res;
    try {
      await other.query('select pg_advisory_lock(4242)');
      const accepting = finish();
      await expect.poll(waiting).toBe(1);
      const removing = remove('slippery2', id);
      await expect.poll(waiting).toBe(2);
      await other.query('select pg_advisory_unlock(4242)');
      [removal, signedIn] = await Promise.all([removing, accepting]);
    } finally {
      other.release();
      await q('drop trigger a_pause on registry.invitation');
      await q('drop function app.pause()');
    }
    const left = await count(
      'registry.role_grant',
      `person_id = '${h.personId('slippery2')}' and revoked_at is null`,
    );
    expect(
      { removal: removal.status, activeGrants: left },
      `${removal.text} ${String(signedIn.headers.location)}`,
    ).toEqual({ removal: 200, activeGrants: 0 });
  });
  it('T7i two clicks on "remove me" do not end in a fault', async () => {
    await h.person('double', [{ role: 'site_admin', at: 'a1' }]);
    const id = await grantOf('double');
    const other = await h.t.admin.connect();
    try {
      await other.query('begin');
      await other.query('select 1 from registry.role_grant where id = $1 for share', [id]);
      const both = [remove('double', id, 'double'), remove('double', id, 'double')];
      await expect.poll(waiting).toBe(2);
      await other.query('commit');
      const done = await Promise.all(both);
      expect(done.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
    } finally {
      other.release();
    }
  });
});
