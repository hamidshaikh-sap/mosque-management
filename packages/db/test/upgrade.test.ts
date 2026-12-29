import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

/** A rule can become stricter. Records that the older rule allowed must not stop the release. */
describe('the migrations of the money service, on a database where its first version was tried', () => {
  const folder = fileURLToPath(new URL('../migrations', import.meta.url));
  const [someone, other] = [1, 2].map((n) => `10000000-0000-7000-8000-00000000000${String(n)}`);
  let t: TestDatabase;
  let owner: pg.Client;
  let admin: pg.Client;
  let before: string;

  beforeEach(async () => {
    t = await createTestDatabase();
    await t.admin.query(`create database ${t.name}_old owner mosque_owner`);
    const connect = async (user?: string) => {
      const url = new URL(t.adminUrl);
      url.pathname = `/${t.name}_old`;
      if (user) url.username = user;
      const client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      return client;
    };
    [admin, owner] = [await connect(), await connect('mosque_owner')];
    before = mkdtempSync(join(tmpdir(), 'migrations-'));
    cpSync(folder, before, { recursive: true });
    const journal = join(before, 'meta/_journal.json');
    const list = JSON.parse(readFileSync(journal, 'utf8')) as { entries: { idx: number }[] };
    list.entries = list.entries.filter((e) => e.idx <= 26);
    writeFileSync(journal, JSON.stringify(list));
    await migrate(drizzle(owner), { migrationsFolder: before, migrationsSchema: 'app' });
    // Only the records matter here, and not how they came.
    await admin.query(`set session_replication_role = replica`);
  });
  afterEach(async () => {
    await owner.end();
    await admin.end();
    await t.admin.query(`drop database ${t.name}_old with (force)`);
    await t.drop();
    rmSync(before, { recursive: true });
  });

  it('keep what is there, and hold every new record to the new rules', async () => {
    const correction = (more = '') =>
      `insert into finance.entry (org_id, mosque_id, kind, pence, purpose, corrects, prepared_by, prepared_at, reviewed_by, reviewed_at, result${more && ', independent'})
       values ('${someone ?? ''}','${someone ?? ''}','correction',100,'Entered twice',uuidv7(),'${someone ?? ''}',now(),'${other ?? ''}',now(),'approved'${more})`;
    const explained = (words: string) =>
      `insert into finance.statement_line (org_id, mosque_id, statement_id, on_day, text, pence, explanation)
       values ('${someone ?? ''}','${someone ?? ''}','${someone ?? ''}','2027-07-05','EXAMPLE',100,'${words}')`;
    await admin.query(correction());
    await admin.query(explained('Interest'));
    const declared = (id: string, house: string) =>
      `insert into finance.declaration (id, org_id, mosque_id, first_name, last_name, house, postcode, wording, given_at)
       values ('${id}','${someone ?? ''}','${someone ?? ''}','Ann','Example','${house}','ZZ1 1ZZ','Example',now())`;
    await admin.query(declared(someone ?? '', '"1'));

    await migrate(drizzle(owner), { migrationsFolder: folder, migrationsSchema: 'app' });

    const { rows } = await admin.query(
      `select (select count(*)::int from finance.entry) as entries, (select count(*)::int from finance.statement_line) as lines`,
    );
    expect(rows).toEqual([{ entries: 1, lines: 1 }]);
    await expect(admin.query(correction())).rejects.toThrow('entry_independent');
    await expect(admin.query(explained('Interest'))).rejects.toThrow('statement_line_says');
    await admin.query(correction(', true'));
    await admin.query(explained('Interest from the bank'));
    await expect(admin.query(declared(other ?? '', '"1'))).rejects.toThrow('declaration_plain');
    // Rules that no older record breaks hold for every record.
    const { rows: open } = await admin.query<{ name: string }>(
      `select conname as name from pg_constraint where contype = 'c' and not convalidated order by 1`,
    );
    expect(open.map((c) => c.name)).toEqual([
      'declaration_plain',
      'entry_independent',
      'statement_line_says',
    ]);
    // Whoever gave it can still take it back.
    const withdrawn = await admin.query(
      `update finance.declaration set cancelled_at = now(), cancelled_by = '${someone ?? ''}'`,
    );
    expect(withdrawn.rowCount).toBe(1);
  });
});
