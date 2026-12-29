import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allRoutes } from '@mosque/contracts';
import { LARGEST_CLASS } from '@mosque/domain';
import { atSite, enableModule, insertEducation, insertSession } from '@mosque/db/testing';
import { IDS, startHarness, type Harness } from './harness.js';

let h: Harness;
let n = 0;
const key = () => ({ 'idempotency-key': `education-key-${String(++n).padStart(9, '0')}` });
type Json = Record<string, unknown>;
interface ClassView {
  id: string;
  name: string;
  children: number;
  lessonsLeft: number;
  teachers: { id: string; name: string; until: string }[];
}
interface ChildView {
  id: string;
  name: string;
  pickup: string;
  leftAt: string | null;
  places: { id: string; classId: string; className: string; endedAt: string | null }[];
  guardians: { id: string; name: string; open: boolean; until: string; endedAt: string | null }[];
}
interface LessonView {
  id: string;
  startsAt: string;
  cancelled: boolean;
}
interface RegisterView {
  open: boolean;
  children: { id: string; name: string; mark: string | null }[];
}
interface NoteView {
  id: string;
  body: string;
  audience: string;
  by: string;
  mine: boolean;
  withdrawnAt: string | null;
}
interface RecordView {
  name: string;
  until: string;
  site: { slug: string; name: string } | null;
  classes: { id: string; name: string; current: boolean; next: LessonView[] }[];
  marks: { className: string; mark: string }[];
}
const STAFF = [
  'lead',
  'second-lead',
  'teacher',
  'other-teacher',
  'admin',
  'coordinator',
  'central-lead',
] as const;
const MEMBERS = ['mother', 'father', 'stranger'] as const;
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
/** A Monday in term time. */
const START = '2027-09-06T09:00:00Z';

beforeAll(async () => {
  h = await startHarness({ at: new Date(START) });
  await h.person('admin', [{ role: 'site_admin', at: 'a1' }]);
  await h.person('coordinator', [{ role: 'coordinator', at: 'a1' }]);
  await h.person('lead', [{ role: 'safeguarding_lead', at: 'a1' }]);
  await h.person('second-lead', [{ role: 'safeguarding_lead', at: 'a1' }]);
  await h.person('teacher', [{ role: 'teacher', at: 'a1' }]);
  await h.person('other-teacher', [{ role: 'teacher', at: 'a1' }]);
  await h.person('central-lead', [{ role: 'safeguarding_lead', at: 'b1' }]);
  for (const name of MEMBERS) await h.person(name, [], { host: 'public' });
  for (const site of ['a1', 'b1'] as const)
    await enableModule(h.t.admin, site, 'education', h.personId('admin'));
});
afterAll(() => h.stop());

const staff = (method: string, path: string, as: string, body?: unknown, headers = {}) =>
  h.call(method, `/v1/mosques/${IDS.a1}${path}`, {
    as,
    headers,
    ...(body === undefined ? {} : { body }),
  });
const self = (method: string, path: string, as: string | null, body?: unknown) =>
  h.call(method, `/v1/me${path}`, {
    as,
    host: 'public',
    ...(body === undefined ? {} : { body }),
  });
const items = <T>(r: { json: Json }) => r.json.items as T[];
const view = <T>(r: { json: Json }) => r.json as unknown as T;
const issues = (r: { json: Json }) =>
  (r.json.issues as { path: string; message: string }[] | undefined) ?? [];

const plan = (over: Json = {}) => ({
  name: 'Example class',
  place: 'Room 1',
  firstDate: '2027-09-06',
  lastDate: '2027-12-13',
  weekdays: [1],
  time: '17:00',
  minutes: 90,
  except: [],
  ...over,
});
const newClass = async (name: string, over: Json = {}) =>
  view<ClassView>(await staff('POST', '/classes', 'lead', plan({ name, ...over }), key())).id;
const assign = (classId: string, who: string, until = '2028-01-31') =>
  staff('POST', `/classes/${classId}/teachers`, 'lead', { personId: h.personId(who), until });
const newChild = async (classId: string, name: string) =>
  view<ChildView>(
    await staff(
      'POST',
      `/classes/${classId}/children`,
      'lead',
      { name, pickup: 'Example Parent or Example Aunt' },
      key(),
    ),
  );
const codeOf = async (who: string) =>
  (await self('POST', '/mosques/example-north/introduction', who)).json.code as string;
const link = async (childId: string, who: string, over: Json = {}, as = 'lead') =>
  staff('POST', `/children/${childId}/guardians`, as, {
    code: await codeOf(who),
    relation: 'parent',
    proof: 'birth_record',
    phone: '01632 960001',
    until: '2028-08-31',
    ...over,
  });
const lessons = async (classId: string, who = 'teacher', query = '') =>
  items<LessonView>(
    await staff(
      'GET',
      who === 'lead'
        ? `/classes/${classId}/lessons${query}`
        : `/teaching/classes/${classId}/lessons${query}`,
      who,
    ),
  );
const write = (classId: string, childId: string, audience: string, body: string, as = 'teacher') =>
  staff(
    'POST',
    `/teaching/classes/${classId}/children/${childId}/notes`,
    as,
    { audience, body },
    key(),
  );
/** A class with one teacher and one child whose mother is linked. */
async function school(name: string) {
  const classId = await newClass(name);
  await assign(classId, 'teacher');
  const made = await newChild(classId, `Child of ${name}`);
  await link(made.id, 'mother');
  return { classId, childId: made.id, place: made.places[0]?.id ?? '' };
}
const openLink = async (childId: string) =>
  view<ChildView>(await staff('GET', `/children/${childId}`, 'lead')).guardians.find((g) => g.open)
    ?.id ?? '';

describe('a class', () => {
  it('gets a lesson on every chosen day at the same clock time, without its holidays', async () => {
    const body = plan({ name: 'Two days', weekdays: [3, 1, 1], except: ['2027-10-27'] });
    const headers = key();
    const first = await staff('POST', '/classes', 'lead', body, headers);
    expect(first.status).toBe(201);
    const again = await staff('POST', '/classes', 'lead', body, headers);
    expect(again.json.id).toBe(first.json.id);
    const made = view<ClassView & { weekdays: number[] }>(first);
    expect(made.weekdays).toEqual([1, 3]);
    // Fifteen Mondays and fourteen Wednesdays, less one holiday.
    expect(made.lessonsLeft).toBe(28);
    const all = await lessons(made.id, 'lead', '?limit=100');
    expect(all).toHaveLength(28);
    const at = (date: string) => all.find((l) => l.startsAt.startsWith(date))?.startsAt;
    expect(at('2027-10-25')).toBe('2027-10-25T16:00:00.000Z');
    expect(at('2027-10-27')).toBeUndefined();
    expect(at('2027-11-01')).toBe('2027-11-01T17:00:00.000Z');
  });

  it('says which part of a plan is wrong', async () => {
    for (const [over, path] of [
      [{ lastDate: '2027-09-05' }, 'lastDate'],
      [{ lastDate: '2029-01-01' }, 'lastDate'],
      [{ firstDate: '2027-08-02', lastDate: '2027-08-30' }, 'lastDate'],
      [{ except: ['2027-09-07'] }, 'except'],
      [{ weekdays: [7], lastDate: '2027-09-07' }, 'weekdays'],
      [{ weekdays: [7], time: '01:30' }, 'time'],
    ] as const) {
      const res = await staff('POST', '/classes', 'lead', plan(over), key());
      expect([res.status, issues(res)[0]?.path], JSON.stringify(over)).toEqual([422, path]);
    }
    expect((await staff('POST', '/classes', 'lead', plan({ weekdays: [] }), key())).status).toBe(
      400,
    );
  });

  it('is given only to somebody who holds the teacher role now, for a year at most', async () => {
    const classId = await newClass('For a teacher');
    const names = items<{ id: string; name: string }>(await staff('GET', '/teachers', 'lead'));
    expect(names.map((p) => p.id).sort()).toEqual(
      [h.personId('teacher'), h.personId('other-teacher')].sort(),
    );
    for (const who of ['admin', 'mother', 'central-lead'])
      expect((await assign(classId, who)).status, who).toBe(404);
    expect(issues(await assign(classId, 'teacher', '2027-09-05'))[0]?.path).toBe('until');
    expect(issues(await assign(classId, 'teacher', '2028-09-07'))[0]?.path).toBe('until');
    const given = await assign(classId, 'teacher', '2028-09-05');
    expect(given.status).toBe(201);
    expect((await assign(classId, 'teacher')).json.code).toBe('already_assigned');
  });

  it('can be renamed, and a lesson can be cancelled once and for all', async () => {
    const classId = await newClass('Old name');
    const renamed = await staff('PUT', `/classes/${classId}`, 'lead', {
      name: 'New name',
      place: 'Room 2',
    });
    expect(renamed.json).toMatchObject({ name: 'New name', place: 'Room 2' });
    const [first] = await lessons(classId, 'lead');
    for (let i = 0; i < 2; i += 1) {
      const res = await staff('POST', `/lessons/${first?.id}/cancellation`, 'lead');
      expect([res.status, res.json.cancelled]).toEqual([200, true]);
    }
    expect(view<ClassView>(await staff('GET', `/classes/${classId}`, 'lead')).lessonsLeft).toBe(14);
  });

  it('takes no child after its last day', async () => {
    const classId = await newClass('Over', { lastDate: '2027-09-20' });
    const add = () =>
      staff(
        'POST',
        `/classes/${classId}/children`,
        'lead',
        { name: 'Late Child', pickup: 'Parent' },
        key(),
      );
    await goTo('2027-09-20T22:59:59Z');
    expect((await add()).status).toBe(201);
    await goTo('2027-09-20T23:00:00Z');
    expect((await add()).json.code).toBe('class_over');
    await goTo(START);
  });

  it('holds sixty children, even when eight are added at the same moment', async () => {
    const classId = await newClass('A full class');
    await atSite(
      h.t.admin,
      'a1',
      (c) =>
        c.query(
          `with made as (
             insert into education.child (org_id, mosque_id, name, pickup, added_by, added_at)
             select $1, $2, 'Child ' || n, 'Parent', $4, now() from generate_series(1, $5::int) n returning id)
           insert into education.enrolment (org_id, mosque_id, course_id, child_id, joined_at, added_by)
           select $1, $2, $3, id, now(), $4 from made`,
          [IDS.orgA, IDS.a1, classId, h.personId('lead'), LARGEST_CLASS - 1],
        ),
      'education:safeguard',
    );
    const add = (name: string) =>
      staff('POST', `/classes/${classId}/children`, 'lead', { name, pickup: 'Parent' }, key());
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => add(`Child ${i}`)));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect(all.filter((r) => r.json.code === 'class_full')).toHaveLength(7);
  });
});

describe('E01 a verified guardian', () => {
  it('is found by a code, sees one child, and loses everything the moment the link ends', async () => {
    const classId = await newClass('Linking');
    await assign(classId, 'teacher');
    const { id: childId } = await newChild(classId, 'Linked Child');
    const other = await newChild(classId, 'Another Child');
    expect(items(await self('GET', '/children', 'mother'))).toEqual([]);

    const code = await codeOf('mother');
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(await codeOf('mother')).toBe(code);
    // Having a code opens nothing.
    expect((await self('GET', `/children/${childId}`, 'mother')).status).toBe(404);
    const search = await staff('POST', '/introductions/search', 'lead', {
      code: ` ${code.toLowerCase()} `,
    });
    expect(search.json).toEqual({ name: 'Person mother' });

    const linked = await link(childId, 'mother');
    expect(linked.status).toBe(201);
    expect((await link(childId, 'mother')).json.code).toBe('already_linked');
    const mine = items<{ id: string; name: string; site: Json }>(
      await self('GET', '/children', 'mother'),
    );
    expect(mine.map((c) => [c.name, c.site.slug])).toEqual([['Linked Child', 'example-north']]);
    const record = view<RecordView>(await self('GET', `/children/${childId}`, 'mother'));
    expect(record.classes.map((c) => [c.name, c.current, c.next.length])).toEqual([
      ['Linking', true, 4],
    ]);
    for (const [who, id] of [
      ['mother', other.id],
      ['father', childId],
      ['stranger', childId],
    ] as const)
      for (const path of [`/children/${id}`, `/children/${id}/notes`])
        expect((await self('GET', path, who)).status, `${who} ${path}`).toBe(404);
    expect((await self('GET', '/children', null)).status).toBe(401);

    const linkId = await openLink(childId);
    const ended = await staff('POST', `/children/${childId}/guardians/${linkId}/end`, 'lead');
    expect(view<ChildView>(ended).guardians[0]).toMatchObject({ open: false });
    // The same signed-in session, on its very next request.
    expect(items(await self('GET', '/children', 'mother'))).toEqual([]);
    for (const path of [`/children/${childId}`, `/children/${childId}/notes`])
      expect((await self('GET', path, 'mother')).status).toBe(404);
    const renew = await staff('POST', `/children/${childId}/guardians/${linkId}/renewal`, 'lead', {
      proof: 'birth_record',
      phone: null,
      until: '2028-01-01',
    });
    expect(renew.json.code).toBe('link_ended');
  });

  it('is never told who may collect the child or who else is linked', async () => {
    const { childId } = await school('Separate parents');
    await link(childId, 'father', { phone: '01632 960777' });
    for (const who of ['mother', 'father']) {
      const text = JSON.stringify((await self('GET', `/children/${childId}`, who)).json);
      for (const secret of ['Example Aunt', '960777', '960001', 'pickup'])
        expect(text, `${who} ${secret}`).not.toContain(secret);
    }
  });

  it('stays in view, and can be ended, when nobody can name who checked the papers', async () => {
    await h.person('aunt', [], { host: 'public' });
    await h.person('unknown-checker', [], { host: 'public' });
    const { child, link } = await insertEducation(h.t.admin, 'a1', {
      lead: h.personId('unknown-checker'),
      teacher: h.personId('teacher'),
      guardian: h.personId('aunt'),
    });
    expect((await self('GET', `/children/${child}`, 'aunt')).status).toBe(200);
    const seen = view<ChildView>(await staff('GET', `/children/${child}`, 'lead'));
    expect(seen.guardians).toMatchObject([
      { id: link, name: 'Person aunt', open: true, verifiedBy: 'Former colleague' },
    ]);
    await staff('POST', `/children/${child}/guardians/${link}/end`, 'lead');
    expect((await self('GET', `/children/${child}`, 'aunt')).status).toBe(404);
  });
  it('is renewed only by a new check, and ends by itself on its last day', async () => {
    const { classId, childId } = await school('Renewing');
    const linked = async () =>
      items<Json>(await staff('GET', `/classes/${classId}/children`, 'lead')).map((c) => [
        c.guardians,
        c.nextEnd,
      ]);
    const linkId = await openLink(childId);
    const body = { proof: 'council_letter', phone: null, until: '2027-10-01' };
    const renewed = view<ChildView>(
      await staff('POST', `/children/${childId}/guardians/${linkId}/renewal`, 'second-lead', body),
    );
    expect(renewed.guardians.map((g) => g.open)).toEqual([true, false]);
    expect(renewed.guardians[0]).toMatchObject({
      verifiedBy: 'Person second-lead',
      until: '2027-10-01T23:00:00.000Z',
    });
    await goTo('2027-10-01T22:59:59Z');
    expect((await self('GET', `/children/${childId}`, 'mother')).status).toBe(200);
    expect(await linked()).toEqual([[1, '2027-10-01T23:00:00.000Z']]);
    await goTo('2027-10-01T23:00:00Z');
    expect((await self('GET', `/children/${childId}`, 'mother')).status).toBe(404);
    expect(await linked()).toEqual([[0, null]]);
    // The link that ran out makes room for a new one.
    expect((await link(childId, 'mother')).status).toBe(201);
    expect((await self('GET', `/children/${childId}`, 'mother')).status).toBe(200);
    await goTo(START);
  });

  it('cannot check their own papers', async () => {
    const { childId } = await school('Own child');
    const id = h.personId('second-lead');
    await insertSession(h.t.admin, id, 'second-lead-at-home', { at: h.now(), host: 'public' });
    const code = await codeOf('second-lead-at-home');
    const body = { relation: 'parent', proof: 'other', phone: null, until: '2028-01-01', code };
    const path = `/children/${childId}/guardians`;
    expect((await staff('POST', path, 'second-lead', body)).json.code).toBe('own_papers');
    expect((await staff('POST', path, 'lead', body)).status).toBe(201);
  });

  it('is found only at the mosque where they asked, and only for a day', async () => {
    const code = await codeOf('stranger');
    const search = (as: string, site: string) =>
      h.call('POST', `/v1/mosques/${site}/introductions/search`, { as, body: { code } });
    expect((await search('lead', IDS.a1)).status).toBe(200);
    expect((await search('central-lead', IDS.b1)).json.code).toBe('code_unknown');
    await goTo('2027-09-07T09:00:00Z');
    expect((await search('lead', IDS.a1)).json.code).toBe('code_unknown');
    expect(await codeOf('stranger')).not.toBe(code);
    await goTo(START);
  });

  it('sees nothing of a mosque that switched classes off, and the rest still works', async () => {
    const { childId } = await school('Switched off');
    const set = (body: Json) => staff('PUT', '/modules/education', 'admin', body);
    expect((await set({ enabled: false })).status).toBe(200);
    const list = await self('GET', '/children', 'mother');
    expect([list.status, list.json.items]).toEqual([200, []]);
    expect((await self('GET', `/children/${childId}`, 'mother')).json.code).toBe('module_disabled');
    expect((await staff('GET', '/classes', 'lead')).json.code).toBe('module_disabled');
    await set({
      enabled: true,
      approvedByName: 'Example Trustee',
      approvedByRole: 'Chair',
      evidence: 'Fictional decision for testing',
      reviewDue: '2028-01-01T00:00:00Z',
    });
    expect((await self('GET', `/children/${childId}`, 'mother')).status).toBe(200);
  });
});

describe('E02 no list of children', () => {
  it('exists in the contract: each one is reached through a class, a lesson or a child', () => {
    const about = allRoutes.filter(
      (r) => r.access === 'staff' && ['Classes', 'Children', 'Teaching'].includes(r.tag),
    );
    expect(about).toHaveLength(28);
    const open = about.filter(
      (r) => !/\{(classId|lessonId|childId|noteId|assignmentId)\}/.test(r.path),
    );
    expect(open.map((r) => `${r.method} ${r.path}`).sort()).toEqual([
      'get /v1/mosques/{mosqueId}/classes',
      'get /v1/mosques/{mosqueId}/teachers',
      'get /v1/mosques/{mosqueId}/teaching/classes',
      'post /v1/mosques/{mosqueId}/classes',
      'post /v1/mosques/{mosqueId}/introductions/search',
    ]);
  });

  it('is closed to every other role, and a lead cannot do the work of a teacher', async () => {
    const { classId, childId } = await school('Closed');
    for (const who of ['admin', 'coordinator', 'central-lead', 'teacher'])
      for (const path of [
        '/classes',
        `/classes/${classId}/children`,
        `/children/${childId}`,
        `/children/${childId}/notes`,
      ])
        expect((await staff('GET', path, who)).json.code, `${who} ${path}`).toBe('forbidden');
    for (const who of ['admin', 'coordinator', 'lead'])
      expect((await staff('GET', '/teaching/classes', who)).json.code, who).toBe('forbidden');
  });

  it('shows the lead who left a class, but not somebody who came back', async () => {
    const { classId, childId, place } = await school('Leaving');
    const placed = (body: Json) => staff('POST', `/children/${childId}/placement`, 'lead', body);
    const left = view<ChildView>(await placed({ from: place, to: null }));
    expect(left.leftAt).toBe(h.now().toISOString());
    const list = async (query: string) =>
      items<{ id: string; leftClassAt: string | null }>(
        await staff('GET', `/classes/${classId}/children${query}`, 'lead'),
      );
    expect(await list('')).toEqual([]);
    expect((await list('?past=true')).map((c) => c.id)).toEqual([childId]);
    expect((await placed({ from: place, to: null })).json.code).toBe('place_ended');
    expect((await placed({ from: null, to: null })).status).toBe(400);
    const back = view<ChildView>(await placed({ from: null, to: classId }));
    expect(back.leftAt).toBeNull();
    expect((await placed({ from: null, to: classId })).json.code).toBe('already_in_class');
    expect(await list('?past=true')).toEqual([]);
    expect(await list('')).toMatchObject([
      { id: childId, guardians: 1, nextEnd: '2028-08-31T23:00:00.000Z' },
    ]);
  });
});

describe('E03 a teacher', () => {
  it('sees only the classes they were given, until the day that ends', async () => {
    const { classId, childId } = await school('Given');
    const paths = [
      `/teaching/classes/${classId}/lessons`,
      `/teaching/classes/${classId}/children/${childId}`,
      `/teaching/classes/${classId}/children/${childId}/notes`,
    ];
    for (const path of paths) {
      expect((await staff('GET', path, 'teacher')).status, path).toBe(200);
      expect((await staff('GET', path, 'other-teacher')).status, path).toBe(404);
    }
    const mine = async () =>
      items<{ id: string }>(await staff('GET', '/teaching/classes?limit=100', 'teacher')).map(
        (c) => c.id,
      );
    expect(await mine()).toContain(classId);
    const { teachers } = view<ClassView>(await staff('GET', `/classes/${classId}`, 'lead'));
    const end = `/classes/${classId}/teachers/${teachers[0]?.id}/end`;
    expect(view<ClassView>(await staff('POST', end, 'lead')).teachers).toEqual([]);
    expect(await mine()).not.toContain(classId);
    for (const path of paths) expect((await staff('GET', path, 'teacher')).status).toBe(404);
    expect((await write(classId, childId, 'teachers', 'Too late')).status).toBe(404);
  });

  it('knows who may collect a child and who to call', async () => {
    const { classId, childId } = await school('Collecting');
    await link(childId, 'father', { relation: 'legal_guardian', phone: null });
    const res = await staff('GET', `/teaching/classes/${classId}/children/${childId}`, 'teacher');
    expect(res.json).toMatchObject({
      pickup: 'Example Parent or Example Aunt',
      guardians: [
        { name: 'Person mother', relation: 'parent', phone: '01632 960001' },
        { name: 'Person father', relation: 'legal_guardian', phone: null },
      ],
    });
    // What was checked is for the lead.
    expect(JSON.stringify(res.json)).not.toContain('birth_record');
  });

  it('marks the register from an hour before, and corrects it afterwards', async () => {
    const { classId, childId } = await school('Register');
    const second = await newChild(classId, 'Another Child');
    const [lesson] = await lessons(classId);
    const path = `/teaching/lessons/${lesson?.id}/register`;
    const save = (marks: Json[], as = 'teacher') => staff('PUT', path, as, { marks });
    await goTo('2027-09-06T14:59:59Z');
    expect(view<RegisterView>(await staff('GET', path, 'teacher')).open).toBe(false);
    expect((await save([{ childId, mark: 'present' }])).json.code).toBe('lesson_not_begun');
    await goTo('2027-09-06T15:00:00Z');
    const saved = view<RegisterView>(await save([{ childId, mark: 'present' }]));
    expect(saved.open).toBe(true);
    expect(saved.children.map((c) => [c.name, c.mark])).toEqual([
      ['Another Child', null],
      ['Child of Register', 'present'],
    ]);
    await goTo('2027-09-08T09:00:00Z');
    await save([
      { childId, mark: 'late' },
      { childId: second.id, mark: 'excused' },
    ]);
    const record = view<RecordView>(await self('GET', `/children/${childId}`, 'mother'));
    expect(record.marks).toMatchObject([{ className: 'Register', mark: 'late' }]);

    expect((await save([{ childId, mark: 'late' }], 'other-teacher')).status).toBe(404);
    expect((await save([{ childId, mark: 'late' }], 'lead')).json.code).toBe('forbidden');
    for (const marks of [
      [],
      [{ childId, mark: 'asleep' }],
      [
        { childId, mark: 'late' },
        { childId, mark: 'absent' },
      ],
    ])
      expect((await save(marks)).status).toBe(400);
    const stranger = await newChild(await newClass('Elsewhere'), 'Not in this class');
    const wrong = await save([{ childId: stranger.id, mark: 'present' }]);
    expect([wrong.json.code, issues(wrong)[0]?.path]).toEqual(['class_changed', 'marks.0.childId']);
    await goTo(START);
  });

  it('cannot mark a cancelled lesson, and guardians see that it is cancelled', async () => {
    const { classId, childId } = await school('Cancelled');
    const [lesson] = await lessons(classId);
    await staff('POST', `/lessons/${lesson?.id}/cancellation`, 'lead');
    const record = view<RecordView>(await self('GET', `/children/${childId}`, 'mother'));
    expect(record.classes[0]?.next.map((l) => l.cancelled)).toEqual([true, false, false, false]);
    await goTo('2027-09-06T16:30:00Z');
    const path = `/teaching/lessons/${lesson?.id}/register`;
    expect(view<RegisterView>(await staff('GET', path, 'teacher')).open).toBe(false);
    const res = await staff('PUT', path, 'teacher', { marks: [{ childId, mark: 'present' }] });
    expect(res.json.code).toBe('lesson_cancelled');
    await goTo(START);
  });

  it('loses a child who moves, and the next teacher starts without the old notes', async () => {
    const { classId, childId, place } = await school('First class');
    await write(classId, childId, 'teachers', 'Words of the first teacher');
    const next = await newClass('Next class');
    await assign(next, 'other-teacher');
    const moved = view<ChildView>(
      await staff('POST', `/children/${childId}/placement`, 'lead', { from: place, to: next }),
    );
    expect(moved.leftAt).toBeNull();
    expect(moved.places.map((p) => [p.className, p.endedAt !== null])).toEqual([
      ['Next class', false],
      ['First class', true],
    ]);
    const child = `/children/${childId}`;
    expect((await staff('GET', `/teaching/classes/${classId}${child}`, 'teacher')).status).toBe(
      404,
    );
    expect((await staff('GET', `/teaching/classes/${next}${child}`, 'other-teacher')).status).toBe(
      200,
    );
    const notes = await staff('GET', `/teaching/classes/${next}${child}/notes`, 'other-teacher');
    expect(notes.json.items).toEqual([]);
    // A guardian still sees the class that ended, without its coming lessons.
    const record = view<RecordView>(await self('GET', `/children/${childId}`, 'mother'));
    expect(record.classes.map((c) => [c.name, c.current, c.next.length])).toEqual([
      ['Next class', true, 4],
      ['First class', false, 0],
    ]);
    // The lead still has the whole history.
    expect(items<NoteView>(await staff('GET', `${child}/notes`, 'lead'))).toHaveLength(1);
  });
});

describe('E04 a note', () => {
  it('for teachers never reaches a guardian, on any page', async () => {
    const { classId, childId } = await school('Private note');
    await write(classId, childId, 'teachers', 'SECRET words for the lead');
    const shared = await write(classId, childId, 'guardians', 'Reads with care');
    expect(shared.json).toMatchObject({
      by: 'Person teacher',
      mine: true,
      className: 'Private note',
    });
    const pages = await Promise.all([
      self('GET', '/children', 'mother'),
      self('GET', `/children/${childId}`, 'mother'),
      self('GET', `/children/${childId}/notes`, 'mother'),
    ]);
    expect(JSON.stringify(pages.map((p) => p.json))).not.toContain('SECRET');
    expect(items<NoteView>(pages[2] ?? { json: {} })).toMatchObject([{ body: 'Reads with care' }]);
    const all = items<NoteView>(await staff('GET', `/children/${childId}/notes`, 'lead'));
    expect(all.map((x) => [x.audience, x.mine])).toEqual([
      ['guardians', false],
      ['teachers', false],
    ]);
    // Neither the words nor the kind of note goes into the record that administrators read.
    const { rows } = await h.t.admin.query(
      `select action, detail::text from ops.audit where action = 'note.written'`,
    );
    expect(JSON.stringify(rows)).not.toMatch(/SECRET|teachers|guardians/);
  });

  it('is shown with the class it was written in, also to a teacher of both', async () => {
    const { classId, childId } = await school('Morning');
    const evening = await newClass('Evening');
    await assign(evening, 'teacher');
    await staff('POST', `/children/${childId}/placement`, 'lead', { from: null, to: evening });
    await write(classId, childId, 'teachers', 'Words of the morning');
    const notes = async (id: string) =>
      items<NoteView>(
        await staff('GET', `/teaching/classes/${id}/children/${childId}/notes`, 'teacher'),
      );
    expect(await notes(classId)).toHaveLength(1);
    expect(await notes(evening)).toEqual([]);
  });

  it('is written once for each decision, and can be taken back by its writer or the lead', async () => {
    const { classId, childId } = await school('Taking back');
    const path = `/teaching/classes/${classId}/children/${childId}/notes`;
    const headers = key();
    const body = { audience: 'guardians', body: 'Example words' };
    const first = await staff('POST', path, 'teacher', body, headers);
    const again = await staff('POST', path, 'teacher', body, headers);
    expect([first.status, again.json.id]).toEqual([201, first.json.id]);
    await assign(classId, 'other-teacher');
    const noteId = first.json.id as string;
    const back = (as: string) => staff('POST', `/teaching/notes/${noteId}/withdrawal`, as);
    expect((await back('other-teacher')).json.code).toBe('not_your_note');
    expect(items(await self('GET', `/children/${childId}/notes`, 'mother'))).toHaveLength(1);
    expect((await back('teacher')).json.withdrawnAt).toBe(h.now().toISOString());
    expect((await back('teacher')).status).toBe(200);
    expect(items(await self('GET', `/children/${childId}/notes`, 'mother'))).toEqual([]);
    const second = await write(classId, childId, 'guardians', 'Other words');
    const byLead = await staff('POST', `/notes/${second.json.id as string}/withdrawal`, 'lead');
    expect(byLead.json.withdrawnAt).toBe(h.now().toISOString());
    expect(items(await self('GET', `/children/${childId}/notes`, 'mother'))).toEqual([]);
  });

  it('leaves no name, code or word of a child in the logs', () => {
    const logs = h.logs.join('\n');
    expect(logs.length).toBeGreaterThan(0);
    for (const word of ['SECRET', 'Reads with care', 'Linked Child', 'Example Aunt', '960001'])
      expect(logs, word).not.toContain(word);
  });
});
