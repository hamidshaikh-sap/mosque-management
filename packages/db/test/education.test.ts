import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database, WorkerDatabase, type SiteTx } from '../src/index.js';
import {
  attendance,
  child,
  course,
  enrolment,
  guardianLink,
  introduction,
  lesson,
  note,
  teaching,
} from '../src/schema/education.js';
import { person } from '../src/schema/registry.js';
import {
  atSite,
  createTestDatabase,
  enableModule,
  IDS,
  insertEducation,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertSession,
  siteOf,
  type TestDatabase,
} from '../src/testing.js';

let t: TestDatabase;
let db: Database;
let worker: WorkerDatabase;
/** The lesson of the example class runs from 17:00 to 18:00. */
const NOW = new Date('2027-07-05T17:10:00+01:00');
let now = NOW;
const id: Record<string, string> = {};
let made: Awaited<ReturnType<typeof insertEducation>>;
let central: Awaited<ReturnType<typeof insertEducation>>;
const STAFF = ['lead', 'other-lead', 'teacher', 'new-teacher', 'admin', 'coordinator'] as const;
const MEMBERS = ['mother', 'father', 'stranger'] as const;
type Who = (typeof STAFF)[number] | (typeof MEMBERS)[number];

/** What the database said no to: its own name for the rule. */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => 'allowed',
    (e: Error & { cause?: { constraint?: string; code?: string } }) =>
      e.cause?.constraint ?? e.cause?.code ?? e.message,
  );
const host = (who: Who) => ((MEMBERS as readonly string[]).includes(who) ? 'public' : 'staff');
const cred = (who: Who) => ({ token: `${who} ${now.getTime()}`, host: host(who) }) as const;
async function moveTo(time: Date) {
  now = time;
  for (const who of [...STAFF, ...MEMBERS])
    await insertSession(t.admin, id[who] ?? '', cred(who).token, { at: now, host: host(who) });
}
type Work<T> = (tx: SiteTx) => Promise<T>;
const lead = <T>(fn: Work<T>, site: string = IDS.a1) =>
  db.withSite(cred('lead'), site, 'education:safeguard', fn, 'education');
const teach = <T>(who: Who, fn: Work<T>, site: string = IDS.a1) =>
  db.withSite(cred(who), site, 'education:teach', fn, 'education');
const member = <T>(who: Who, fn: Work<T>) => db.withSelf(cred(who), IDS.a1, 'education', fn);
const here = (tx: SiteTx) => ({ orgId: tx.orgId, mosqueId: tx.mosqueId });

/** Everything about children that one person can read, as counts. */
const seen = async (tx: { db: SiteTx['db'] }) => {
  const count = async (table: typeof child | typeof enrolment | typeof attendance | typeof note) =>
    (await tx.db.select({ one: sql`1` }).from(table)).length;
  return {
    children: await count(child),
    places: await count(enrolment),
    marks: await count(attendance),
    notes: await count(note),
  };
};
const NOTHING = { children: 0, places: 0, marks: 0, notes: 0 };

const endLink = (link: string) =>
  lead((tx) =>
    tx.db
      .update(guardianLink)
      .set({ endedAt: now, endedBy: tx.actor.personId })
      .where(eq(guardianLink.id, link)),
  );
const link = (who: Who, childId: string, until: Date, verifiedBy?: string) =>
  lead(async (tx) => {
    const [row] = await tx.db
      .insert(guardianLink)
      .values({
        ...here(tx),
        childId,
        personId: id[who] ?? '',
        relation: 'parent',
        proof: 'birth_record',
        verifiedBy: verifiedBy ?? tx.actor.personId,
        verifiedAt: now,
        until,
      })
      .returning({ id: guardianLink.id });
    return row?.id ?? '';
  });
const move = (from: string, to: string) =>
  lead(async (tx) => {
    await tx.db
      .update(enrolment)
      .set({ endedAt: now, endedBy: tx.actor.personId })
      .where(eq(enrolment.id, from));
    await tx.db.insert(enrolment).values({
      ...here(tx),
      courseId: to,
      childId: made.child,
      joinedAt: now,
      addedBy: tx.actor.personId,
    });
  });

beforeAll(async () => {
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  const FAR = new Date('2029-09-01');
  for (const [who, role] of [
    ['lead', 'safeguarding_lead'],
    ['other-lead', 'safeguarding_lead'],
    ['teacher', 'teacher'],
    ['new-teacher', 'teacher'],
    ['admin', 'site_admin'],
    ['coordinator', 'coordinator'],
  ] as const) {
    id[who] = await insertPerson(t.admin, who, `Person ${who}`);
    await insertGrant(t.admin, id[who], role, siteOf('a1'), FAR, NOW);
  }
  for (const who of ['teacher', 'lead'] as const)
    await insertGrant(
      t.admin,
      id[who] ?? '',
      who === 'lead' ? 'safeguarding_lead' : who,
      siteOf('b1'),
      FAR,
      NOW,
    );
  for (const who of MEMBERS) id[who] = await insertPerson(t.admin, who, `Person ${who}`);
  for (const site of ['a1', 'b1'] as const)
    await enableModule(t.admin, site, 'education', id.admin ?? '');
  central = await insertEducation(t.admin, 'b1', {
    lead: id['other-lead'] ?? '',
    teacher: id['new-teacher'] ?? '',
    guardian: id.father ?? '',
  });
  db = new Database({
    url: t.url('mosque_api'),
    publicUrl: t.url('mosque_public'),
    now: () => now,
    poolSize: 6,
  });
  worker = new WorkerDatabase({ url: t.url('mosque_worker'), now: () => now });
});
beforeEach(async () => {
  await t.admin.query(
    `delete from education.child where mosque_id = $1`, // Links, places, marks and notes go with it.
    [IDS.a1],
  );
  for (const table of ['teaching', 'lesson', 'introduction', 'course'])
    await t.admin.query(`delete from education.${table} where mosque_id = $1`, [IDS.a1]);
  await t.admin.query('delete from identity.session');
  made = await insertEducation(t.admin, 'a1', {
    lead: id.lead ?? '',
    teacher: id.teacher ?? '',
    guardian: id.mother ?? '',
  });
  await moveTo(NOW);
});
afterAll(async () => {
  await db.close();
  await worker.close();
  await t.drop();
});

describe('E01 a verified guardian link', () => {
  it('opens one child, and ending it closes everything at once', async () => {
    const all = { children: 1, places: 1, marks: 1, notes: 1 };
    expect(await member('mother', seen)).toEqual(all);
    expect(await db.withPerson(cred('mother'), seen)).toEqual(all);
    for (const who of ['father', 'stranger'] as const)
      expect(await member(who, seen), who).toEqual(NOTHING);
    await endLink(made.link);
    expect(await member('mother', seen)).toEqual(NOTHING);
    expect(await db.withPerson(cred('mother'), seen)).toEqual(NOTHING);
    expect(await member('mother', (tx) => tx.db.select().from(course))).toEqual([]);
  });

  it('closes by itself on its last day, without anybody doing anything', async () => {
    const until = new Date('2027-07-05T18:00:00+01:00');
    await endLink(made.link);
    await link('mother', made.child, until);
    await moveTo(new Date(until.getTime() - 1));
    expect((await member('mother', seen)).children).toBe(1);
    await moveTo(until);
    expect(await member('mother', seen)).toEqual(NOTHING);
    // The teacher no longer sees the number either.
    expect(await teach('teacher', (tx) => tx.db.select().from(guardianLink))).toEqual([]);
  });

  it('is never opened again. A new check makes a new link', async () => {
    await endLink(made.link);
    const reopen = lead((tx) =>
      tx.db
        .update(guardianLink)
        .set({ endedAt: null, endedBy: null })
        .where(eq(guardianLink.id, made.link)),
    );
    expect(await refusal(reopen)).toBe('23001');
    const again = lead((tx) =>
      tx.db
        .update(guardianLink)
        .set({ endedAt: now, endedBy: tx.actor.personId })
        .where(eq(guardianLink.id, made.link)),
    );
    expect(await refusal(again)).toBe('23001');
    await link('mother', made.child, new Date('2028-07-04'));
    expect((await member('mother', seen)).children).toBe(1);
    expect(await refusal(link('mother', made.child, new Date('2028-07-04')))).toBe(
      'guardian_link_once',
    );
  });

  it('needs a safeguarding lead who checks somebody else, for a year at most', async () => {
    expect(await refusal(link('lead', made.child, new Date('2028-01-01')))).toBe(
      'guardian_link_other_person',
    );
    expect(await refusal(link('father', made.child, new Date('2028-01-01'), id.teacher))).toBe(
      '42501',
    );
    expect(await refusal(link('father', made.child, new Date('2028-07-08')))).toBe(
      'guardian_link_length',
    );
    // A child of another mosque is not found, whoever asks.
    expect(await refusal(link('stranger', central.child, new Date('2028-01-01')))).toBe(
      'guardian_link_of',
    );
    for (const work of [
      (fn: Work<unknown>) => teach('teacher', fn),
      (fn: Work<unknown>) => member('father', fn),
    ])
      expect(
        await refusal(
          work((tx) =>
            tx.db.insert(guardianLink).values({
              ...here(tx),
              childId: made.child,
              personId: id.father ?? '',
              relation: 'parent',
              proof: 'other',
              verifiedBy: tx.actor.personId === id.father ? (id.lead ?? '') : tx.actor.personId,
              verifiedAt: now,
              until: new Date('2028-01-01'),
            }),
          ),
        ),
      ).toBe('42501');
  });

  it('shows a guardian their own link only', async () => {
    await link('father', made.child, new Date('2028-01-01'));
    for (const who of ['mother', 'father'] as const) {
      const rows = await member(who, (tx) => tx.db.select().from(guardianLink));
      expect(rows.map((r) => r.personId)).toEqual([id[who]]);
    }
  });

  it('starts from a code that opens nothing and lasts a day', async () => {
    const ask = (who: Who, personId: string, code: string, hours = 24) =>
      member(who, (tx) =>
        tx.db.insert(introduction).values({
          ...here(tx),
          personId,
          code,
          expiresAt: new Date(now.getTime() + hours * 3_600_000),
        }),
      );
    await ask('father', id.father ?? '', 'AB2CD3');
    expect(await refusal(ask('stranger', id.father ?? '', 'AB2CD4'))).toBe('42501');
    expect(await refusal(ask('stranger', id.stranger ?? '', 'AB2CD5', 25))).toBe('42501');
    expect(await refusal(ask('stranger', id.stranger ?? '', 'AB2CD3'))).toBe('introduction_code');
    expect(await member('father', seen)).toEqual(NOTHING);
    const named = (tx: SiteTx) =>
      tx.db
        .select({ name: person.displayName })
        .from(introduction)
        .innerJoin(person, eq(person.id, introduction.personId))
        .where(eq(introduction.code, 'AB2CD3'));
    expect(await lead(named)).toEqual([{ name: 'Person father' }]);
    expect(await teach('teacher', named)).toEqual([]);
    expect(await member('stranger', named)).toEqual([]);
    await moveTo(new Date(NOW.getTime() + 24 * 3_600_000));
    expect(await lead(named)).toEqual([]);
  });
});

describe('E02 no list of children', () => {
  it('is open to people whose role is not about children', async () => {
    for (const [who, permission] of [
      ['admin', 'site:read'],
      ['admin', 'reports:read'],
      ['coordinator', 'participation:manage'],
      ['coordinator', 'shifts:manage'],
    ] as const)
      expect(await db.withSite(cred(who), IDS.a1, permission, seen), permission).toEqual(NOTHING);
    expect(await refusal(db.withSite(cred('admin'), IDS.a1, 'education:teach', seen))).toContain(
      'do not have access',
    );
  });

  it('is open to a teacher without a class, to the public role or to the worker', async () => {
    expect(await teach('new-teacher', seen)).toEqual(NOTHING);
    expect(await refusal(db.publicRead((tx) => tx.select().from(child)))).toBe('42501');
    const site = { orgId: IDS.orgA, mosqueId: IDS.a1 };
    expect(await refusal(worker.withRound(site, (tx) => tx.db.select().from(child)))).toBe('42501');
    expect(
      await worker.withRound(site, (tx) => tx.db.select({ id: child.id }).from(child)),
    ).toEqual([]);
  });

  it('closes when the moment of the request is unknown', async () => {
    const rows = await atSite(
      t.admin,
      'a1',
      async (c) => {
        await c.query(`select set_config('app.actor_id', $1, true)`, [id.teacher]);
        await c.query('set local role mosque_api');
        return (await c.query('select 1 from education.child')).rowCount;
      },
      'education:teach',
    );
    expect(rows).toBe(0);
  });
});

describe('E03 a class and its teachers', () => {
  const mark = (who: Who, to: 'absent' | 'late' = 'absent') =>
    teach(who, async (tx) => {
      const { rowCount } = await tx.db
        .update(attendance)
        .set({ mark: to, markedBy: tx.actor.personId, markedAt: now })
        .where(eq(attendance.childId, made.child));
      return rowCount;
    });
  const assign = (who: Who, courseId: string, until = new Date('2028-01-01')) =>
    lead((tx) =>
      tx.db.insert(teaching).values({
        ...here(tx),
        courseId,
        personId: id[who] ?? '',
        until,
        assignedBy: tx.actor.personId,
        assignedAt: now,
      }),
    );
  const secondClass = () =>
    lead(async (tx) => {
      const [row] = await tx.db
        .insert(course)
        .values({
          ...here(tx),
          name: 'Second class',
          place: 'Room 2',
          firstDate: '2027-07-06',
          lastDate: '2027-07-06',
          weekdays: [2],
          clock: '17:00',
          minutes: 60,
          createdBy: tx.actor.personId,
          createdAt: now,
        })
        .returning({ id: course.id });
      return row?.id ?? '';
    });

  it('gives attendance to the teacher of that class and to nobody else', async () => {
    expect(await teach('teacher', seen)).toEqual({ children: 1, places: 1, marks: 1, notes: 2 });
    expect(await mark('teacher')).toBe(1);
    expect(await mark('new-teacher')).toBe(0);
    // The lead arranges classes and does not see the register.
    expect((await lead(seen)).marks).toBe(0);
    const [row] = await member('mother', (tx) => tx.db.select().from(attendance));
    expect(row?.mark).toBe('absent');
    expect(
      await refusal(member('mother', (tx) => tx.db.update(attendance).set({ mark: 'present' }))),
    ).toBe('allowed'); // No row is reachable, so nothing changes.
    const [same] = await member('mother', (tx) => tx.db.select().from(attendance));
    expect(same?.mark).toBe('absent');
  });

  it('ends with the assignment, on its date or at once', async () => {
    await lead((tx) =>
      tx.db
        .update(teaching)
        .set({ endedAt: now, endedBy: tx.actor.personId })
        .where(eq(teaching.id, made.teaching)),
    );
    expect(await teach('teacher', seen)).toEqual(NOTHING);
    expect(await mark('teacher')).toBe(0);
    await assign('teacher', made.course, new Date(now.getTime() + 60_000));
    expect((await teach('teacher', seen)).children).toBe(1);
    await moveTo(new Date(now.getTime() + 60_000));
    expect(await teach('teacher', seen)).toEqual(NOTHING);
    expect(await refusal(assign('teacher', made.course, new Date('2028-07-08')))).toBe(
      'teaching_length',
    );
  });

  it('moves with the child: the old teacher loses access and the new one starts fresh', async () => {
    const next = await secondClass();
    await assign('new-teacher', next);
    await move(made.enrolment, next);
    expect(await teach('teacher', seen)).toEqual(NOTHING);
    expect(await mark('teacher')).toBe(0);
    // The register and the notes of the first class do not follow the child.
    expect(await teach('new-teacher', seen)).toEqual({ ...NOTHING, children: 1, places: 1 });
    expect(await member('mother', seen)).toEqual({ children: 1, places: 2, marks: 1, notes: 1 });
    expect((await member('mother', (tx) => tx.db.select().from(course))).length).toBe(2);
  });

  it('keeps each class to its own teacher, even with the same child in both', async () => {
    const next = await secondClass();
    await assign('new-teacher', next);
    await lead((tx) =>
      tx.db.insert(enrolment).values({
        ...here(tx),
        courseId: next,
        childId: made.child,
        joinedAt: now,
        addedBy: tx.actor.personId,
      }),
    );
    expect(await teach('new-teacher', seen)).toEqual({ ...NOTHING, children: 1, places: 1 });
    expect(
      await refusal(
        teach('new-teacher', (tx) =>
          tx.db.insert(note).values({
            ...here(tx),
            courseId: made.course,
            childId: made.child,
            audience: 'teachers',
            body: 'Another class',
            writtenBy: tx.actor.personId,
            writtenAt: now,
          }),
        ),
      ),
    ).toBe('42501');
  });

  it('marks real lessons only: begun, not cancelled, and under the own name', async () => {
    const addLesson = (day: string) =>
      lead(async (tx) => {
        const [row] = await tx.db
          .insert(lesson)
          .values({
            ...here(tx),
            courseId: made.course,
            localDate: day,
            startsAt: new Date(`${day}T16:00:00Z`),
            endsAt: new Date(`${day}T17:00:00Z`),
          })
          .returning({ id: lesson.id });
        return row?.id ?? '';
      });
    const markAt = (lessonId: string, markedBy = id.teacher ?? '') =>
      teach('teacher', (tx) =>
        tx.db.insert(attendance).values({
          ...here(tx),
          courseId: made.course,
          lessonId,
          childId: made.child,
          mark: 'present',
          markedBy,
          markedAt: now,
        }),
      );
    const coming = await addLesson('2027-07-12');
    expect(await refusal(markAt(coming))).toBe('lesson_not_begun');
    await moveTo(new Date('2027-07-12T14:59:59Z'));
    expect(await refusal(markAt(coming))).toBe('lesson_not_begun');
    await moveTo(new Date('2027-07-12T15:00:00Z'));
    expect(await refusal(markAt(coming, id.lead))).toBe('42501');
    const cancel = lead((tx) =>
      tx.db
        .update(lesson)
        .set({ cancelledAt: now, cancelledBy: tx.actor.personId })
        .where(eq(lesson.id, coming)),
    );
    expect(await refusal(cancel)).toBe('allowed');
    expect(await refusal(markAt(coming))).toBe('lesson_was_cancelled');
    const back = lead((tx) => tx.db.update(lesson).set({ cancelledAt: null, cancelledBy: null }));
    expect(await refusal(back)).toBe('23001');
  });

  it('refuses a teacher who tries to change a class, a place or an assignment', async () => {
    const tries: Work<unknown>[] = [
      (tx) => tx.db.update(course).set({ name: 'Mine' }),
      (tx) => tx.db.update(child).set({ pickup: 'Anyone' }),
      (tx) => tx.db.update(enrolment).set({ endedAt: now, endedBy: tx.actor.personId }),
      (tx) => tx.db.update(guardianLink).set({ endedAt: now, endedBy: tx.actor.personId }),
    ];
    for (const work of tries)
      expect(
        await teach('teacher', async (tx) => ((await work(tx)) as { rowCount: number }).rowCount),
      ).toBe(0);
    const longer = teach('teacher', (tx) =>
      tx.db.update(teaching).set({ endedAt: now, endedBy: tx.actor.personId }),
    );
    expect(await refusal(longer)).toBe('42501');
  });
});

describe('E04 notes', () => {
  it('keep a private note from every guardian and show it to the lead', async () => {
    const words = async (tx: { db: SiteTx['db'] }) =>
      (await tx.db.select({ body: note.body }).from(note)).map((n) => n.body).sort();
    expect(await member('mother', words)).toEqual(['Reads well']);
    expect(await db.withPerson(cred('mother'), words)).toEqual(['Reads well']);
    expect(await teach('teacher', words)).toEqual(['Private words', 'Reads well']);
    expect(await lead(words)).toEqual(['Private words', 'Reads well']);
  });

  it('stay private when either of the two rules that hide them is lost', async () => {
    const bodies = () =>
      member('mother', async (tx) =>
        (await tx.db.select({ audience: note.audience }).from(note)).map((n) => n.audience),
      );
    const rules = await t.admin.query<{ policyname: string; qual: string }>(
      `select policyname, qual from pg_policies
       where schemaname = 'education' and tablename = 'note'
         and policyname in ('guardian', 'never_private')`,
    );
    const set = (name: string, rule: string) =>
      t.admin.query(`alter policy ${name} on education.note using (${rule})`);
    expect(rules.rows).toHaveLength(2);
    for (const { policyname, qual } of rules.rows)
      try {
        await set(policyname, policyname === 'guardian' ? 'app.guards(child_id)' : 'true');
        expect(await bodies(), policyname).toEqual(['guardians']);
      } finally {
        await set(policyname, qual);
      }
  });

  it('never change their words or their readers, and a withdrawn note is gone for guardians', async () => {
    for (const change of [{ audience: 'guardians' as const }, { body: 'Other words' }])
      expect(
        await refusal(
          teach('teacher', (tx) => tx.db.update(note).set(change).where(eq(note.id, made.secret))),
        ),
      ).toBe('42501');
    const withdraw = (who: 'teacher' | 'new-teacher', noteId: string) =>
      teach(who, async (tx) => {
        const { rowCount } = await tx.db
          .update(note)
          .set({ withdrawnAt: now, withdrawnBy: tx.actor.personId })
          .where(eq(note.id, noteId));
        return rowCount;
      });
    expect(await withdraw('new-teacher', made.shared)).toBe(0);
    expect(await withdraw('teacher', made.shared)).toBe(1);
    expect((await member('mother', seen)).notes).toBe(0);
    expect(await refusal(withdraw('teacher', made.shared))).toBe('23001');
  });

  it('can be withdrawn by the lead, but a colleague of the class cannot do it', async () => {
    await lead((tx) =>
      tx.db.insert(teaching).values({
        ...here(tx),
        courseId: made.course,
        personId: id['new-teacher'] ?? '',
        until: new Date('2028-01-01'),
        assignedBy: tx.actor.personId,
        assignedAt: now,
      }),
    );
    const withdraw = async (tx: SiteTx) =>
      (
        await tx.db
          .update(note)
          .set({ withdrawnAt: now, withdrawnBy: tx.actor.personId })
          .where(eq(note.id, made.shared))
      ).rowCount;
    expect((await teach('new-teacher', seen)).notes).toBe(2);
    expect(await teach('new-teacher', withdraw)).toBe(0);
    expect(await lead(withdraw)).toBe(1);
  });
});

describe('leaving', () => {
  const leave = () =>
    lead((tx) =>
      tx.db
        .update(enrolment)
        .set({ endedAt: now, endedBy: tx.actor.personId })
        .where(eq(enrolment.id, made.enrolment)),
    );
  const leftAt = async () => (await lead((tx) => tx.db.select().from(child)))[0]?.leftAt;

  it('is noted when the last class ends, and forgotten when the child comes back', async () => {
    expect(await leftAt()).toBeNull();
    await leave();
    expect(await leftAt()).toEqual(now);
    // The guardian can still read what was written until the link ends.
    expect((await member('mother', seen)).notes).toBe(1);
    await lead((tx) =>
      tx.db.insert(enrolment).values({
        ...here(tx),
        courseId: made.course,
        childId: made.child,
        joinedAt: now,
        addedBy: tx.actor.personId,
      }),
    );
    expect(await leftAt()).toBeNull();
  });

  it('erases the child and everything about them a year later', async () => {
    const rows = async (table: string) =>
      Number(
        (
          await t.admin.query<{ n: string }>(
            `select count(*) as n from education.${table} where mosque_id = $1`,
            [IDS.a1],
          )
        ).rows[0]?.n,
      );
    await leave();
    const left = (days: number) =>
      t.admin.query(
        `update education.child set left_at = now() - make_interval(days => $2) where id = $1`,
        [made.child, days],
      );
    const keep = now;
    now = new Date();
    await left(364);
    expect((await worker.cleanUp()).children).toBe(0);
    // The database keeps the record by itself, whatever the worker asks for.
    const c = await t.admin.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.scope', 'cleanup', true)`);
      await c.query('set local role mosque_worker');
      expect((await c.query('delete from education.child')).rowCount).toBe(0);
    } finally {
      await c.query('rollback');
      c.release();
    }
    await left(366);
    expect((await worker.cleanUp()).children).toBe(1);
    now = keep;
    for (const table of ['child', 'enrolment', 'guardian_link', 'attendance', 'note'])
      expect(await rows(table), table).toBe(0);
    expect(await rows('course')).toBe(1);
  });
});
