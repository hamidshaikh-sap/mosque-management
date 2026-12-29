/** The notice rules held by PostgreSQL itself, with the API code out of the way. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  createTestDatabase,
  IDS,
  insertNetwork,
  insertPerson,
  siteOf,
  type TestDatabase,
  type TestRole,
} from '../src/testing.js';

let t: TestDatabase;
let writer = '';
let checker = '';
const NOTICE = '00000000-0000-7000-8000-00000000c001';
const DRAFT = '00000000-0000-7000-8000-00000000c002';
const THEIRS = '00000000-0000-7000-8000-00000000c003';

/** One transaction as a login role with a staff context. Rolls back. */
async function as(role: TestRole, site: 'a1' | 'b1' | null, statement: string) {
  const client = new pg.Client({ connectionString: t.url(role) });
  await client.connect();
  try {
    await client.query('begin read write');
    if (site) {
      const { orgId, mosqueId } = siteOf(site);
      for (const [k, v] of [
        ['scope', 'staff'],
        ['org_id', orgId],
        ['mosque_id', mosqueId],
      ] as const)
        await client.query('select set_config($1,$2,true)', [`app.${k}`, v]);
    }
    const { rows, rowCount } = await client.query<Record<string, unknown>>(statement);
    return { rows, count: rowCount };
  } catch (e) {
    return { rows: [], count: null, error: (e as { code?: string }).code };
  } finally {
    await client.query('rollback').catch(() => undefined);
    await client.end();
  }
}

beforeAll(async () => {
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  writer = await insertPerson(t.admin, 'writer', 'writer');
  checker = await insertPerson(t.admin, 'checker', 'checker');
  for (const [id, site, approved] of [
    [NOTICE, 'a1', true],
    [DRAFT, 'a1', false],
    [THEIRS, 'b1', true],
  ] as const) {
    const { orgId, mosqueId } = siteOf(site);
    await t.admin.query(
      `insert into content.notice (id, org_id, mosque_id, urgent, valid_from, valid_until, owner, author_id, created_at)
       values ($1,$2,$3,false,now(),now() + interval '1 day','Office',$4,now())`,
      [id, orgId, mosqueId, writer],
    );
    await t.admin.query(
      `insert into content.notice_text (notice_id, org_id, mosque_id, language, version, title, body, author_id, writers, saved_at, status, approved_by, approved_at)
       values ($1,$2,$3,'en',1,'Title','Body',$4,array[$4]::uuid[],now(),$5,$6,$7)`,
      [
        id,
        orgId,
        mosqueId,
        writer,
        approved ? 'approved' : 'draft',
        approved ? checker : null,
        approved ? new Date() : null,
      ],
    );
    await t.admin.query(
      `insert into pub.notice (notice_id, language, mosque_id, org_id, title, body, urgent, valid_from, valid_until, published_at)
       values ($1,'en',$2,$3,'Title','Body',false,now(),now() + interval '1 day',now())`,
      [id, mosqueId, orgId],
    );
  }
});
afterAll(() => t.drop());

const approveAs = (person: string, extra = '') =>
  `update content.notice_text set status = 'approved', approved_by = '${person}', approved_at = now()${extra} where notice_id = '${DRAFT}'`;

describe('two people', () => {
  it('lets another person approve and refuses every writer', async () => {
    expect((await as('mosque_api', 'a1', approveAs(checker))).count).toBe(1);
    expect((await as('mosque_api', 'a1', approveAs(writer))).error).toBe('23514');
  });
  it('cannot be fooled by dropping a writer from the list or changing words on the way', async () => {
    expect(
      (
        await as(
          'mosque_api',
          'a1',
          `update content.notice_text set version = 2, author_id = '${checker}', writers = array['${checker}']::uuid[] where notice_id = '${DRAFT}'`,
        )
      ).error,
    ).toBe('23001');
    expect((await as('mosque_api', 'a1', approveAs(checker, `, title = 'Other'`))).error).toBe(
      '23001',
    );
    expect((await as('mosque_api', 'a1', approveAs(checker, `, writers = '{}'`))).error).toBe(
      '23001',
    );
  });
});

describe('approved words', () => {
  it.each([
    `update content.notice_text set body = 'x', version = 2 where notice_id = '${NOTICE}'`,
    `update content.notice_text set status = 'draft', approved_by = null, approved_at = null, version = 2 where notice_id = '${NOTICE}'`,
  ])('cannot change: %s', async (statement) => {
    expect((await as('mosque_api', 'a1', statement)).error).toBe('23001');
    expect((await as('mosque_owner', 'a1', statement)).error).toBe('23001');
  });
  it('can only be taken down once, with a name, and never deleted', async () => {
    const down = `update content.notice set withdrawn_at = now(), withdrawn_by = '${writer}' where id = '${NOTICE}'`;
    expect((await as('mosque_api', 'a1', down)).count).toBe(1);
    expect((await as('mosque_owner', 'a1', `${down}; ${down}`)).error).toBe('23001');
    expect(
      (
        await as(
          'mosque_api',
          'a1',
          `update content.notice set withdrawn_at = now() where id = '${NOTICE}'`,
        )
      ).error,
    ).toBe('23514');
    expect((await as('mosque_api', 'a1', `delete from content.notice`)).error).toBe('42501');
    expect((await as('mosque_owner', 'a1', `delete from content.notice_text`)).error).toBe('23001');
  });
});

describe('another mosque', () => {
  it.each(['content.notice', 'content.notice_text', 'pub.notice'])(
    'cannot see or change %s',
    async (table) => {
      const column = table === 'content.notice' ? 'id' : 'notice_id';
      const { rows } = await as('mosque_api', 'b1', `select ${column} as id from ${table}`);
      expect(rows).toEqual([{ id: THEIRS }]);
      expect((await as('mosque_api', null, `select 1 from ${table}`)).rows).toEqual([]);
    },
  );
  it('cannot put a public notice on our page or remove one', async () => {
    const insert = `insert into pub.notice (notice_id, language, mosque_id, org_id, title, body, urgent, valid_from, valid_until, published_at)
      values ('${THEIRS}','ar','${IDS.a1}','${IDS.orgA}','x','y',false,now(),now(),now())`;
    expect((await as('mosque_api', 'b1', insert)).error).toBe('42501');
    expect(
      (await as('mosque_api', 'b1', `delete from pub.notice where notice_id = '${NOTICE}'`)).count,
    ).toBe(0);
  });
});

describe('visitors', () => {
  it('read public copies of visible mosques and nothing behind them', async () => {
    const all = await as('mosque_public', null, 'select notice_id from pub.notice');
    expect(all.rows).toHaveLength(3);
    for (const table of ['content.notice', 'content.notice_text'])
      expect((await as('mosque_public', null, `select 1 from ${table}`)).error).toBe('42501');
    for (const write of [`delete from pub.notice`, `update pub.notice set title = 'x'`])
      expect((await as('mosque_public', null, write)).error).toBe('42501');
    await t.admin.query('update pub.site set visible = false where mosque_id = $1', [IDS.b1]);
    const { rows } = await as('mosque_public', null, 'select notice_id as id from pub.notice');
    expect(rows.map((r) => r.id)).not.toContain(THEIRS);
  });
});
