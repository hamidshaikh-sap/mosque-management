/**
 * Written by an independent reviewer of the timetable tables. Each test states the safe
 * behaviour when the application's own database role is used directly, with one honest
 * site context and one honest actor. All names and times are invented.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { mustResolve, ordinaryInput } from '@mosque/domain/testing';
import {
  createTestDatabase,
  IDS,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertPublishedDay,
  siteOf,
  type TestDatabase,
  type TestRole,
} from '../src/testing.js';

let t: TestDatabase;
const people: Record<string, string> = {};
type Context = Partial<Record<'scope' | 'org_id' | 'mosque_id' | 'actor_id', string>>;
/** One transaction as a real login role. Returns the rows and count, or the error code. Rolls back. */
async function as(role: TestRole, context: Context, ...statements: string[]) {
  const client = new pg.Client({ connectionString: t.url(role) });
  await client.connect();
  try {
    await client.query('begin read write');
    for (const [k, v] of Object.entries(context))
      await client.query('select set_config($1,$2,true)', [`app.${k}`, v]);
    let result: pg.QueryResult<Record<string, unknown>> | undefined;
    for (const s of statements) result = await client.query<Record<string, unknown>>(s);
    return { rows: result?.rows ?? [], count: result?.rowCount ?? 0 };
  } catch (e) {
    return { rows: [], count: 0, error: (e as { code?: string }).code };
  } finally {
    await client.query('rollback').catch(() => undefined);
    await client.end();
  }
}
const DATE = '2027-07-10';
const FREE = '2027-07-11';
const SITE = `'${IDS.orgA}','${IDS.a1}'`;
const day = (date: string, sunrise = '04:52') =>
  `'${JSON.stringify(mustResolve({ ...ordinaryInput(date), sunrise: { time: sunrise } }))}'::jsonb`;
/** The honest actor: someone who may both write and approve at this site. */
const me = (): Context => ({
  scope: 'staff',
  org_id: IDS.orgA,
  mosque_id: IDS.a1,
  actor_id: people.me ?? '',
});
const draftBy = (author: string, id: string, date = FREE) =>
  `insert into worship.draft (id, org_id, mosque_id, local_date, action, author_id, base_revision, day, issues, source_reference, created_at)
   values ('${id}',${SITE},'${date}','publish','${author}',0,${day(date)},'[]','Fixture',now())`;
const revision = (
  id: string,
  author: string,
  approver: string,
  o: { date?: string; n?: number; sunrise?: string } = {},
) =>
  `insert into worship.day_revision (org_id, mosque_id, local_date, revision, action, draft_id, day, source_reference, author_id, approver_id, published_at)
   values (${SITE},'${o.date ?? FREE}',${o.n ?? 1},'publish','${id}',${day(o.date ?? FREE, o.sunrise)},'Fixture','${author}','${approver}',now())`;
const NEW = '00000000-0000-7000-8000-00000000d001';

beforeAll(async () => {
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  for (const [name, site] of [
    ['me', 'a1'],
    ['colleague', 'a1'],
    ['neighbour', 'a2'],
    ['stranger', 'b1'],
  ] as const) {
    people[name] = await insertPerson(t.admin, name, name);
    await insertGrant(t.admin, people[name], 'timetable_editor', siteOf(site));
    await insertGrant(t.admin, people[name], 'timetable_approver', siteOf(site));
  }
  const pair = { author: people.colleague ?? '', approver: people.me ?? '' };
  for (const site of ['a1', 'a2', 'b1'] as const)
    for (let i = 0; i < 2; i++) await insertPublishedDay(t.admin, site, ordinaryInput(DATE), pair);
});
afterAll(() => t.drop());

const TABLES = ['draft', 'day_head', 'day_revision', 'slot'].map((x) => `worship.${x}`);

describe('U1. nobody publishes alone, even with the application role', () => {
  it('U1a a public time needs an approved revision behind it', async () => {
    const add = await as(
      'mosque_api',
      me(),
      `insert into pub.day (org_id, mosque_id, local_date, revision, day, published_at) values (${SITE},'${FREE}',1,${day(FREE)},now())`,
    );
    const change = await as(
      'mosque_api',
      me(),
      `update pub.day set day = ${day(DATE, '04:59')} where local_date = '${DATE}'`,
    );
    expect({ add: add.count, change: change.count }).toEqual({ add: 0, change: 0 });
  });
  it('U1b a revision names the draft’s real author, so I cannot approve my own', async () => {
    const res = await as(
      'mosque_api',
      me(),
      draftBy(people.me ?? '', NEW),
      revision(NEW, people.colleague ?? '', people.me ?? ''),
    );
    expect(res.count, res.error).toBe(0);
  });
  it('U1c a draft and an approval carry the name of the person in this session', async () => {
    const written = await as('mosque_api', me(), draftBy(people.colleague ?? '', NEW));
    const approved = await as(
      'mosque_api',
      me(),
      draftBy(people.me ?? '', NEW),
      revision(NEW, people.me ?? '', people.colleague ?? ''),
    );
    expect({ written: written.count, approved: approved.count }).toEqual({
      written: 0,
      approved: 0,
    });
  });
  it('U1d the row check still refuses one name twice', async () => {
    const res = await as(
      'mosque_api',
      me(),
      draftBy(people.me ?? '', NEW),
      revision(NEW, people.me ?? '', people.me ?? ''),
    );
    expect(res.error).toBe('23514');
  });
});

describe('U2. what was submitted is what is published', () => {
  const theirs = '00000000-0000-7000-8000-00000000d002';
  beforeAll(() => t.admin.query(draftBy(people.colleague ?? '', theirs)));
  it('U2a a revision holds exactly its draft’s day', async () => {
    const res = await as(
      'mosque_api',
      me(),
      revision(theirs, people.colleague ?? '', people.me ?? '', { sunrise: '04:59' }),
    );
    expect(res.count).toBe(0);
  });
  it('U2b a rejected draft can never become a revision', async () => {
    const res = await as(
      'mosque_api',
      me(),
      `update worship.draft set status = 'rejected', decided_by = '${people.me}', decided_at = now() where id = '${theirs}'`,
      revision(theirs, people.colleague ?? '', people.me ?? ''),
    );
    expect(res.count).toBe(0);
  });
  it.each([
    `update worship.draft set day = null`,
    `update worship.draft set note = 'x'`,
    `update worship.draft set author_id = '${IDS.a1}'`,
    `update worship.draft set base_revision = 2`,
    `delete from worship.draft`,
    `truncate worship.draft cascade`,
  ])('U2c the application role cannot run: %s', async (statement) => {
    expect((await as('mosque_api', me(), statement)).error).toBe('42501');
  });
});

describe('U3. history stays as it was', () => {
  it('U3a no time can be added to a revision that is already published', async () => {
    const res = await as(
      'mosque_api',
      me(),
      `insert into worship.slot (org_id, mosque_id, local_date, revision, kind, seq, congregation_at)
       values (${SITE},'${DATE}',1,'taraweeh',1,'2027-07-10T22:30:00Z')`,
    );
    expect(res.count).toBe(0);
  });
  it('U3b revision numbers follow the head and are not skipped', async () => {
    const skipped = await as(
      'mosque_api',
      me(),
      draftBy(people.colleague ?? '', NEW, DATE),
      revision(NEW, people.colleague ?? '', people.me ?? '', { date: DATE, n: 9 }),
    );
    const started = await as(
      'mosque_api',
      me(),
      `insert into worship.day_head (org_id, mosque_id, local_date, revision, status) values (${SITE},'${FREE}',7,'live')`,
    );
    expect({ skipped: skipped.count, started: started.count }).toEqual({ skipped: 0, started: 0 });
  });
  it('U3c the public revision never goes back and is never removed', async () => {
    const back = await as(
      'mosque_api',
      me(),
      `update pub.day set revision = 1 where local_date = '${DATE}'`,
    );
    const gone = await as('mosque_api', me(), `delete from pub.day where local_date = '${DATE}'`);
    expect({ back: back.count, gone: gone.count }).toEqual({ back: 0, gone: 0 });
  });
  it.each([
    ...['worship.day_revision', 'worship.slot', 'ops.audit'].flatMap((x) => [
      `update ${x} set org_id = org_id`,
      `delete from ${x}`,
      `truncate ${x} cascade`,
    ]),
    `delete from worship.day_head`,
    `insert into worship.day_revision select * from worship.day_revision`,
  ])('U3d the application role cannot run: %s', async (statement) => {
    const res = await as('mosque_api', me(), statement);
    expect(['42501', '23505'], res.error).toContain(res.error);
  });
  it('U3e the head moves one step forward only', async () => {
    for (const to of ['revision - 1', 'revision', 'revision + 2'])
      expect(
        (await as('mosque_api', me(), `update worship.day_head set revision = ${to}`)).error,
      ).toBe('23001');
  });
});

describe('U4. isolation of the timetable tables', () => {
  it.each(TABLES)('U4a %s shows only the site in context', async (table) => {
    const mine = await as('mosque_api', me(), `select mosque_id from ${table}`);
    expect(new Set(mine.rows.map((r) => r.mosque_id))).toEqual(new Set([IDS.a1]));
    for (const context of [
      {},
      { ...me(), org_id: IDS.orgB },
      { ...me(), mosque_id: IDS.b1 },
      ...['operator', 'network', 'self', 'enter', 'login', 'session'].map((scope) => ({
        ...me(),
        scope,
      })),
    ])
      expect(
        (await as('mosque_api', context, `select 1 from ${table}`)).count,
        JSON.stringify(context),
      ).toBe(0);
    expect((await as('mosque_public', me(), `select 1 from ${table}`)).error).toBe('42501');
    // The worker may see that a draft waits, so that it can tell a second person. Nothing more.
    if (table === 'worship.draft') {
      for (const column of ['day', 'note', 'rejection', 'issues', 'source_reference', '*'])
        expect(
          (await as('mosque_worker', me(), `select ${column} from ${table}`)).error,
          column,
        ).toBe('42501');
      const seen = await as('mosque_worker', me(), `select mosque_id from ${table}`);
      expect(new Set(seen.rows.map((r) => r.mosque_id))).toEqual(new Set([IDS.a1]));
      expect((await as('mosque_worker', {}, `select mosque_id from ${table}`)).count).toBe(0);
    } else expect((await as('mosque_worker', me(), `select 1 from ${table}`)).error).toBe('42501');
  });
  it('U4b a row for another site is refused in every table', async () => {
    for (const site of [
      `'${IDS.orgA}','${IDS.a2}'`,
      `'${IDS.orgB}','${IDS.b1}'`,
      `'${IDS.orgA}','${IDS.b1}'`,
    ])
      for (const statement of [
        draftBy(people.colleague ?? '', NEW).replace(SITE, site),
        revision(NEW, people.colleague ?? '', people.me ?? '').replace(SITE, site),
        `insert into worship.day_head (org_id, mosque_id, local_date, revision, status) values (${site},'${FREE}',0,'empty')`,
        `insert into worship.slot (org_id, mosque_id, local_date, revision, kind, seq) values (${site},'${DATE}',1,'taraweeh',1)`,
        `insert into pub.day (org_id, mosque_id, local_date, revision, published_at) values (${site},'${FREE}',1,now())`,
      ])
        expect((await as('mosque_api', me(), statement)).error, statement).toBe('42501');
  });
  it('U4c my site cannot publish a neighbour’s draft', async () => {
    const { rows } = await t.admin.query<{ id: string }>(
      `select id from worship.draft where mosque_id = $1 limit 1`,
      [IDS.a2],
    );
    const res = await as(
      'mosque_api',
      me(),
      revision(rows[0]?.id ?? '', people.colleague ?? '', people.me ?? '', { date: DATE, n: 3 }),
    );
    expect(res.error).toMatch(/^23(503|505)$/);
  });
});
