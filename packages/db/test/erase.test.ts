import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eraseRecord } from '../src/erase.js';
import { restoreSite } from '../src/restore.js';
import {
  atSite,
  createTestDatabase,
  IDS,
  insertCare,
  insertEducation,
  insertEvent,
  insertFinance,
  insertNetwork,
  insertPerson,
  siteOf,
  type TestDatabase,
} from '../src/testing.js';

let t: TestDatabase;
let copy: TestDatabase | undefined;
let staff: string;
let school: Awaited<ReturnType<typeof insertEducation>>;
const PARTS = ['guardian_link', 'enrolment', 'attendance', 'note', 'child'];

beforeEach(async () => {
  copy = undefined;
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  staff = await insertPerson(t.admin, 'staff', 'Sana Staff');
  const guardian = await insertPerson(t.admin, 'guardian', 'Example Guardian');
  school = await insertEducation(t.admin, 'a1', { lead: staff, teacher: staff, guardian });
  await insertEducation(t.admin, 'a2', { lead: staff, teacher: staff, guardian });
});
afterEach(async () => {
  await copy?.drop();
  await t.drop();
});

const erase = (record: string, apply = true, slug = 'example-north') =>
  eraseRecord({ liveUrl: t.adminUrl, slug, record, apply });
const leave = () =>
  atSite(
    t.admin,
    'a1',
    (c) =>
      c.query('update education.enrolment set ended_at = now(), ended_by = $2 where id = $1', [
        school.enrolment,
        staff,
      ]),
    'education:safeguard',
  );
const left = async (site: string) => {
  const counts: number[] = [];
  for (const part of PARTS) {
    const { rows } = await t.admin.query<{ n: number }>(
      `select count(*)::int as n from education.${part} where mosque_id = $1`,
      [site],
    );
    counts.push(rows[0]?.n ?? -1);
  }
  return counts;
};
const listed = async () =>
  (await t.admin.query<{ record: string }>('select record from ops.erased')).rows.map(
    (r) => r.record,
  );

describe('erasing a record on request', () => {
  it('waits until the child has left, and says what to do first', async () => {
    await expect(erase(`education.child/${school.child}`)).rejects.toThrow(
      'Let the child leave every class first. Nothing was erased.',
    );
    expect(await left(IDS.a1)).toEqual([1, 1, 1, 2, 1]);
    expect(await listed()).toEqual([]);
  });

  it('shows what would go without erasing it', async () => {
    await leave();
    const report = await erase(`education.child/${school.child}`, false);
    expect(report.applied).toBe(false);
    expect(report.erased).toEqual({
      'education.child': 1,
      'education.guardian_link': 1,
      'education.enrolment': 1,
      'education.attendance': 1,
      'education.note': 2,
    });
    expect(await left(IDS.a1)).toEqual([1, 1, 1, 2, 1]);
    expect(await listed()).toEqual([]);
  });

  it('removes one child with everything about them, and no restore brings them back', async () => {
    await leave();
    copy = await t.copy();
    const record = `education.child/${school.child}`;
    await erase(record);
    expect(await left(IDS.a1)).toEqual([0, 0, 0, 0, 0]);
    expect(await left(IDS.a2)).toEqual([1, 1, 1, 2, 1]);
    expect(await listed()).toEqual([record]);
    const { rows } = await t.admin.query(
      `select subject, detail from ops.audit where action = 'record.erased'`,
    );
    expect(rows).toEqual([{ subject: record, detail: {} }]);

    await restoreSite({
      copyUrl: copy.adminUrl,
      liveUrl: t.adminUrl,
      slug: 'example-north',
      apply: true,
    });
    expect(await left(IDS.a1)).toEqual([0, 0, 0, 0, 0]);
  });

  it('refuses another mosque, an unknown record and anything it does not know', async () => {
    await leave();
    for (const [record, slug] of [
      [`education.child/${school.child}`, 'example-west'],
      [`education.child/${school.course}`, 'example-north'],
    ] as const)
      await expect(erase(record, true, slug), record).rejects.toThrow('has no such record');
    for (const record of [
      `ops.audit/${school.child}`,
      `constructor/${school.child}`,
      'education.child/1',
      `education.child/${school.child}/x`,
      `education.child;drop/${school.child}`,
      '',
    ])
      await expect(erase(record), record).rejects.toThrow('Name one record');
    expect(await left(IDS.a1)).toEqual([1, 1, 1, 2, 1]);
  });

  it('erases a finished case with every number, note and answer in it', async () => {
    const cases = await insertCare(t.admin, 'a1', {
      lead: staff,
      volunteer: await insertPerson(t.admin, 'volunteer', 'Vera Volunteer'),
    });
    for (const open of [cases.open, cases.waiting])
      await expect(erase(`care.request/${open}`)).rejects.toThrow('Finish the case');
    copy = await t.copy();
    // A reviewer finishes the one case, and the person takes the other back.
    await atSite(
      t.admin,
      'a1',
      async (c) => {
        await c.query('update care.review set taken_by = $1, taken_at = now() where id = $2', [
          staff,
          cases.review,
        ]);
        await c.query(
          `update care.review set result = 'stands', told = true, reason = 'Secret end',
                  decided_at = now() where id = $1`,
          [cases.review],
        );
        await c.query('update care.request set withdrawn_at = now() where id = $1', [cases.open]);
      },
      'care:triage',
    );
    expect((await erase(`care.request/${cases.waiting}`)).erased).toEqual({
      'care.request': 1,
      'care.contact': 1,
      'care.assignment': 1,
      'care.entry': 1,
      'care.decision': 1,
      'care.review': 1,
    });
    // Taking it back had erased the rest already.
    expect((await erase(`care.request/${cases.open}`)).erased).toEqual({
      'care.request': 1,
      'care.contact': 0,
      'care.assignment': 2,
      'care.entry': 0,
      'care.decision': 0,
      'care.review': 0,
    });
    await restoreSite({
      copyUrl: copy.adminUrl,
      liveUrl: t.adminUrl,
      slug: 'example-north',
      apply: true,
    });
    for (const part of ['request', 'contact', 'entry', 'decision', 'review', 'assignment'])
      expect((await t.admin.query(`select 1 from care.${part}`)).rowCount, part).toBe(0);
  });

  it('erases a Gift Aid declaration, but not while a claim rests on it', async () => {
    const reviewer = await insertPerson(t.admin, 'reviewer', 'Rita Reviewer');
    const { gift, claim } = await insertFinance(t.admin, 'a1', { treasurer: staff, reviewer });
    await expect(erase(`finance.declaration/${gift}`)).rejects.toThrow('HMRC can ask for it');
    await expect(erase(`finance.gift/${gift}`)).rejects.toThrow('Name one record');
    copy = await t.copy();
    // As if the claim had been refused.
    const db = await t.admin.connect();
    await db.query("set session_replication_role = 'replica'");
    await db.query('update finance.claim_item set released_at = now() where claim_id = $1', [
      claim,
    ]);
    await db.query("set session_replication_role = 'origin'");
    db.release();
    expect((await erase(`finance.declaration/${gift}`)).erased).toEqual({
      'finance.declaration': 1,
    });
    // The gift stays in the book and names nobody.
    expect((await t.admin.query('select 1 from finance.gift')).rowCount).toBe(1);
    await restoreSite({
      copyUrl: copy.adminUrl,
      liveUrl: t.adminUrl,
      slug: 'example-north',
      apply: true,
    });
    expect((await t.admin.query('select 1 from finance.declaration')).rowCount).toBe(0);
  });

  it('erases a booking only after it was cancelled, so the count stays right', async () => {
    const [date] = await insertEvent(
      t.admin,
      'a1',
      { startDate: '2099-07-20', title: 'Example lecture', capacity: 2 },
      { author: staff, approver: await insertPerson(t.admin, 'second', 'Second Person') },
    );
    const { orgId, mosqueId } = siteOf('a1');
    const id = await atSite(t.admin, 'a1', async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `insert into participation.registration
           (org_id, mosque_id, occurrence_id, guest_name, seats, status, joined_at, until, helped_by)
         values ($1,$2,$3,'Gina Guest',1,'booked',now(),now(),$4) returning id`,
        [orgId, mosqueId, date, staff],
      );
      return rows[0]?.id ?? '';
    });
    await expect(erase(`participation.registration/${id}`)).rejects.toThrow('Cancel the booking');
    await atSite(t.admin, 'a1', (c) =>
      c.query(
        `update participation.registration set status = 'cancelled', closed_at = now() where id = $1`,
        [id],
      ),
    );
    expect((await erase(`participation.registration/${id}`)).erased).toEqual({
      'participation.registration': 1,
    });
  });
});
