/**
 * The publication chain as PostgreSQL itself holds it. The honest path goes through as the
 * application's own role; each refusal changes one thing in it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { mustResolve, ordinaryInput } from '@mosque/domain/testing';
import {
  createTestDatabase,
  IDS,
  insertNetwork,
  insertPerson,
  type TestDatabase,
} from '../src/testing.js';

const DATE = '2027-07-10';
const DRAFT = '00000000-0000-7000-8000-00000000e001';
const KEY = `mosque_id = '${IDS.a1}' and local_date = '${DATE}'`;
let t: TestDatabase;
let author = '';
let approver = '';

/** The steps of one publication, by name, so a test can change, drop or repeat one. */
const steps = () => {
  const day = mustResolve(ordinaryInput(DATE));
  const slot = (kind: string) =>
    `insert into worship.slot (org_id, mosque_id, local_date, revision, kind, seq) values ('${IDS.orgA}','${IDS.a1}','${DATE}',1,'${kind}',1)`;
  return {
    head: `insert into worship.day_head (org_id, mosque_id, local_date, revision, status) values ('${IDS.orgA}','${IDS.a1}','${DATE}',0,'empty')`,
    draft: `insert into worship.draft (id, org_id, mosque_id, local_date, action, author_id, base_revision, day, issues, source_reference, created_at)
      values ('${DRAFT}','${IDS.orgA}','${IDS.a1}','${DATE}','publish','${author}',0,'${JSON.stringify(day)}','[]','Fixture',now())`,
    actor: `select set_config('app.actor_id','${approver}',true)`,
    revision: `insert into worship.day_revision (org_id, mosque_id, local_date, revision, action, draft_id, day, source_reference, author_id, approver_id, published_at)
      select org_id, mosque_id, local_date, 1, action, id, day, source_reference, author_id, '${approver}', now() from worship.draft where id = '${DRAFT}'`,
    slots: day.slots.map((s) => slot(s.kind)).join(';'),
    live: `update worship.day_head set revision = 1, status = 'live' where ${KEY}`,
    copy: `insert into pub.day (org_id, mosque_id, local_date, revision, day, published_at)
      select org_id, mosque_id, local_date, revision, day, published_at from worship.day_revision where ${KEY}`,
  };
};
type Steps = ReturnType<typeof steps>;

/** Runs the chain as one site's own editor and approver. Returns 'done' or where it stopped. */
async function publish(change: (s: Steps) => Partial<Steps> = () => ({}), after?: string) {
  const plan = { ...steps(), ...change(steps()) };
  const client = new pg.Client({ connectionString: t.url('mosque_api') });
  await client.connect();
  try {
    await client.query('begin');
    for (const [k, v] of [
      ['scope', 'staff'],
      ['org_id', IDS.orgA],
      ['mosque_id', IDS.a1],
      ['actor_id', author],
    ] as const)
      await client.query('select set_config($1,$2,true)', [`app.${k}`, v]);
    for (const [name, statement] of [...Object.entries(plan), ['after', after ?? '']] as const) {
      try {
        if (statement) await client.query(statement);
      } catch (e) {
        return `${name} ${(e as { code?: string }).code ?? String(e)}`;
      }
    }
    return 'done';
  } finally {
    await client.query('rollback').catch(() => undefined);
    await client.end();
  }
}
const swap = (text: string, from: string, to: string) => {
  expect(text).toContain(from);
  return text.replace(from, to);
};

beforeAll(async () => {
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  author = await insertPerson(t.admin, 'author', 'author');
  approver = await insertPerson(t.admin, 'approver', 'approver');
});
afterAll(() => t.drop());

describe('publication', () => {
  it('goes through step by step', async () => {
    expect(await publish()).toBe('done');
  });
  it.each<[string, (s: Steps) => Partial<Steps>, string]>([
    [
      'a head that starts above zero',
      (s) => ({ head: swap(s.head, "0,'empty'", "1,'live'") }),
      'head 23001',
    ],
    [
      'a draft that starts as decided',
      (s) => ({
        draft: swap(
          swap(s.draft, 'action, author_id', 'action, status, author_id'),
          "'publish',",
          "'publish','superseded',",
        ),
      }),
      'draft 23001',
    ],
    ['a draft in a colleague’s name', (s) => ({ draft: `${s.actor}; ${s.draft}` }), 'draft 23001'],
    ['an approval in a colleague’s name', () => ({ actor: '' }), 'revision 23001'],
    [
      'a skipped revision',
      (s) => ({ revision: swap(s.revision, 'local_date, 1,', 'local_date, 2,') }),
      'revision 23001',
    ],
    [
      'other times than the draft’s',
      (s) => ({
        revision: swap(
          s.revision,
          'action, id, day,',
          `action, id, jsonb_set(day,'{sunrise}','null'),`,
        ),
      }),
      'revision 23001',
    ],
    [
      'another source than the draft’s',
      (s) => ({
        revision: swap(
          s.revision,
          "day, source_reference, author_id, '",
          "day, 'Other', author_id, '",
        ),
      }),
      'revision 23001',
    ],
    [
      'a draft that was sent back',
      (s) => ({
        actor: `${s.actor}; update worship.draft set status = 'rejected', decided_by = '${approver}', decided_at = now()`,
      }),
      'revision 23001',
    ],
    ['a live day with no revision', () => ({ revision: '', slots: '' }), 'live 23001'],
    [
      'a live day with a time missing',
      (s) => ({ slots: s.slots.split(';').slice(1).join(';') }),
      'live 23001',
    ],
    [
      'a withdrawn day that has times',
      (s) => ({ live: swap(s.live, "'live'", "'withdrawn'") }),
      'live 23001',
    ],
    ['a public copy before the day is live', () => ({ live: '' }), 'copy 23001'],
    [
      'a public copy with other times',
      (s) => ({
        copy: swap(
          s.copy,
          'revision, day, published_at from',
          `revision, jsonb_set(day,'{sunrise}','null'), published_at from`,
        ),
      }),
      'copy 23001',
    ],
  ])('refuses %s', async (_, change, stopped) => {
    expect(await publish(change)).toBe(stopped);
  });
  it.each([
    [
      `insert into worship.slot (org_id, mosque_id, local_date, revision, kind, seq) values ('${IDS.orgA}','${IDS.a1}','${DATE}',1,'taraweeh',1)`,
      '23001',
    ],
    [`update pub.day set published_at = now()`, '23001'],
    [`delete from pub.day`, '42501'],
  ])('then stays closed to: %s', async (statement, code) => {
    expect(await publish(undefined, statement)).toBe(`after ${code}`);
  });
  it('keeps one waiting draft for each author and day', async () => {
    const again = swap(steps().draft, DRAFT, DRAFT.replace('e001', 'e002'));
    expect(await publish((s) => ({ draft: `${s.draft}; ${again}` }))).toBe('draft 23505');
  });
});
