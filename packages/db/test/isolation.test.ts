import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { AccessError, Database, IdempotencyConflict, once, type SiteTx } from '../src/index.js';
import {
  createTestDatabase,
  IDS,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertSession,
  siteOf,
  type TestDatabase,
} from '../src/testing.js';
import { roleGrant } from '../src/schema/registry.js';
import { audit, outbox } from '../src/schema/ops.js';
import { site } from '../src/schema/pub.js';

let t: TestDatabase;
let db: Database;
let clock = new Date();
const staff = (token: string | null) => ({ token, host: 'staff' as const, requestId: 'req-1' });
const code = async (p: Promise<unknown>) =>
  p.then(
    () => 'allowed',
    (e: unknown) => (e instanceof AccessError ? e.code : `error: ${String(e)}`),
  );
const grants: Record<string, string> = {};

beforeAll(async () => {
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  const people = {
    'editor-a1': [['timetable_editor', 'a1']],
    'leaver-a1': [['timetable_editor', 'a1']],
    'admin-a1': [['site_admin', 'a1']],
    'editor-b1': [['timetable_editor', 'b1']],
    trustee: [['operator_admin', 'orgA']],
    network: [['network_admin', null]],
    'no-mfa': [['timetable_editor', 'a1']],
  } as const;
  for (const [name, list] of Object.entries(people)) {
    const id = await insertPerson(t.admin, name, name);
    for (const [role, where] of list) {
      const scope = where === null ? {} : where === 'orgA' ? { orgId: IDS.orgA } : siteOf(where);
      grants[name] = await insertGrant(t.admin, id, role, scope);
    }
    await insertSession(t.admin, id, name, { mfa: name !== 'no-mfa' });
  }
  db = new Database({
    url: t.url('mosque_api'),
    publicUrl: t.url('mosque_public'),
    now: () => clock,
    poolSize: 1,
  });
});
afterAll(async () => {
  await db.close();
  await t.drop();
});

describe('every table is protected', () => {
  it('forces row security and is not owned by an application role', async () => {
    const { rows } = await t.admin.query<{
      name: string;
      rls: boolean;
      forced: boolean;
      owner: string;
      policies: string;
    }>(`
      select n.nspname || '.' || c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
        pg_get_userbyid(c.relowner) as owner, (select count(*) from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema','app','jobs','pg_toast')`);
    expect(rows.length).toBeGreaterThan(10);
    expect(
      rows.filter(
        (r) => !r.rls || !r.forced || r.owner !== 'mosque_owner' || Number(r.policies) === 0,
      ),
    ).toEqual([]);
  });
  it('gives no application role superuser, bypass or role-creation rights', async () => {
    const { rows } = await t.admin.query(
      `select rolname from pg_roles where rolname like 'mosque_%' and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb)`,
    );
    expect(rows).toEqual([]);
  });
  it('keeps tenant columns tied together by composite keys', async () => {
    await expect(
      t.admin.query(
        `insert into registry.role_grant (person_id, level, org_id, mosque_id, role, reason, expires_at)
       select id, 'mosque', $1, $2, 'coordinator', 'mismatch', now() + interval '1 day' from identity.person limit 1`,
        [IDS.orgB, IDS.a1],
      ),
    ).rejects.toThrow(/role_grant_site/);
  });
});

describe('without a context the application role sees nothing', () => {
  it.each([
    'registry.organisation',
    'registry.mosque',
    'registry.role_grant',
    'identity.person',
    'identity.session',
    'ops.audit',
    'ops.outbox',
  ])('%s is empty', async (table) => {
    const client = new pg.Client({ connectionString: t.url('mosque_api') });
    await client.connect();
    const { rows } = await client.query(`select * from ${table}`);
    await client.end();
    expect(rows).toEqual([]);
  });
  it('the public role reads published sites and is refused everything else', async () => {
    const found = await db.publicRead((tx) => tx.select({ slug: site.slug }).from(site));
    expect(found).toHaveLength(3);
    for (const table of ['registry.mosque', 'identity.person', 'ops.audit']) {
      const refused = await db
        .publicRead((tx) => tx.execute(sql.raw(`select * from ${table}`)))
        .catch((e: { cause?: { code?: string } }) => e.cause?.code);
      expect(refused).toBe('42501');
    }
  });
});

describe('three sites, two operators', () => {
  it('opens only the granted site', async () => {
    expect(
      await code(db.withSite(staff('editor-a1'), IDS.a1, 'timetable:draft', async () => 1)),
    ).toBe('allowed');
    expect(
      await code(db.withSite(staff('editor-a1'), IDS.a2, 'timetable:draft', async () => 1)),
    ).toBe('forbidden');
    expect(
      await code(db.withSite(staff('editor-a1'), IDS.b1, 'timetable:draft', async () => 1)),
    ).toBe('forbidden');
  });
  it('refuses a permission outside the role', async () => {
    expect(
      await code(db.withSite(staff('editor-a1'), IDS.a1, 'timetable:approve', async () => 1)),
    ).toBe('forbidden');
    expect(await code(db.withSite(staff('admin-a1'), IDS.a1, 'care:work', async () => 1))).toBe(
      'forbidden',
    );
  });
  it('refuses operator and network administrators at a site', async () => {
    for (const who of ['trustee', 'network'])
      expect(await code(db.withSite(staff(who), IDS.a1, 'site:read', async () => 1))).toBe(
        'forbidden',
      );
  });
  it('gives the same answer for another site and one that does not exist', async () => {
    expect(
      await code(
        db.withSite(
          staff('editor-a1'),
          '00000000-0000-7000-8000-00000000ffff',
          'site:read',
          async () => 1,
        ),
      ),
    ).toBe('forbidden');
  });
  it('blocks reads and writes for another site even with a faulty query', async () => {
    const visible = await db.withSite(staff('admin-a1'), IDS.a1, 'site:grants', (tx) =>
      tx.db.select({ m: roleGrant.mosqueId }).from(roleGrant),
    );
    expect(new Set(visible.map((g) => g.m))).toEqual(new Set([IDS.a1]));
    const smuggled = db.withSite(staff('editor-a1'), IDS.a1, 'timetable:draft', (tx) =>
      tx.db
        .insert(outbox)
        .values({ orgId: IDS.orgB, mosqueId: IDS.b1, topic: 'x', payload: {}, createdAt: tx.now }),
    );
    await expect(smuggled).rejects.toMatchObject({ cause: { code: '42501' } });
  });
  it('lets the operator see its own site list but no other operator', async () => {
    const rows = await db.withOperator(staff('trustee'), IDS.orgA, 'operator:admins', (tx) =>
      tx.db.execute<{ id: string }>(sql`select id from registry.mosque order by id`),
    );
    expect(rows.rows.map((r) => r.id)).toEqual([IDS.a1, IDS.a2]);
    expect(
      await code(db.withOperator(staff('trustee'), IDS.orgB, 'operator:admins', async () => 1)),
    ).toBe('forbidden');
  });
});

describe('sessions', () => {
  it('refuses missing, unknown, wrong-host and single-factor sessions', async () => {
    const run = (c: Parameters<Database['withSite']>[0]) =>
      code(db.withSite(c, IDS.a1, 'timetable:draft', async () => 1));
    expect(await run(staff(null))).toBe('unauthenticated');
    expect(await run(staff('made-up'))).toBe('unauthenticated');
    expect(await run({ ...staff('editor-a1'), host: 'public' })).toBe('unauthenticated');
    expect(await run(staff('no-mfa'))).toBe('mfa_required');
  });
  it('ends after 30 idle minutes and asks for step-up after 10', async () => {
    const start = clock;
    clock = new Date(start.getTime() + 11 * 60_000);
    expect(await code(db.withSite(staff('admin-a1'), IDS.a1, 'site:grants', async () => 1))).toBe(
      'step_up_required',
    );
    expect(await code(db.withSite(staff('admin-a1'), IDS.a1, 'site:profile', async () => 1))).toBe(
      'allowed',
    );
    clock = new Date(start.getTime() + 45 * 60_000);
    expect(await code(db.withSite(staff('admin-a1'), IDS.a1, 'site:profile', async () => 1))).toBe(
      'unauthenticated',
    );
    clock = start;
  });
  it('a reused connection keeps nothing from the previous person', async () => {
    // The pool holds one connection, so the raw query below lands on the same one.
    await db.withSite(staff('admin-a1'), IDS.a1, 'site:grants', async () => 1);
    const raw = (db as unknown as { pool: pg.Pool }).pool;
    const { rows } = await raw.query(
      `select ${['scope', 'org_id', 'mosque_id', 'actor_id', 'credential', 'invitation']
        .map((k) => `coalesce(current_setting('app.${k}', true), '') as ${k}`)
        .join(', ')}`,
    );
    expect(rows[0]).toEqual({
      scope: '',
      org_id: '',
      mosque_id: '',
      actor_id: '',
      credential: '',
      invitation: '',
    });
    const grantsSeen = await raw.query('select * from registry.role_grant');
    expect(grantsSeen.rows).toEqual([]);
  });
});

describe('revoked during an active session', () => {
  it('fails on the very next request', async () => {
    expect(
      await code(db.withSite(staff('editor-b1'), IDS.b1, 'timetable:draft', async () => 1)),
    ).toBe('allowed');
    await t.admin.query('update registry.role_grant set revoked_at = now() where id = $1', [
      grants['editor-b1'],
    ]);
    expect(
      await code(db.withSite(staff('editor-b1'), IDS.b1, 'timetable:draft', async () => 1)),
    ).toBe('forbidden');
  });
  it.each([
    [
      'revocation',
      'update registry.role_grant set revoked_at = now() where id = $1',
      () => grants['leaver-a1'],
    ],
    ['suspension', 'update registry.mosque set status = status where id = $1', () => IDS.a1],
  ])('a %s waits for a write in progress, so the two never overlap', async (name, change, id) => {
    const order: string[] = [];
    let later: Promise<unknown> | undefined;
    await db.withSite(
      staff(name === 'revocation' ? 'leaver-a1' : 'editor-a1'),
      IDS.a1,
      'timetable:draft',
      async () => {
        later = t.admin.query(change, [id()]).then(() => order.push('change'));
        await new Promise((done) => setTimeout(done, 200));
        order.push('write');
      },
    );
    await later;
    expect(order).toEqual(['write', 'change']);
  });
});

describe('suspension', () => {
  it('stops writes and keeps read-only access', async () => {
    await t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [IDS.a1]);
    expect(
      await code(db.withSite(staff('editor-a1'), IDS.a1, 'timetable:draft', async () => 1)),
    ).toBe('suspended');
    expect(
      await code(db.withSite(staff('editor-a1'), IDS.a1, 'timetable:read', async () => 1)),
    ).toBe('allowed');
    await t.admin.query(`update registry.mosque set status = 'listed' where id = $1`, [IDS.a1]);
  });
});

describe('modules', () => {
  it('are off by default and cannot be enabled without evidence', async () => {
    expect(
      await code(db.withSite(staff('admin-a1'), IDS.a1, 'site:read', async () => 1, 'finance')),
    ).toBe('module_disabled');
    await expect(
      t.admin.query(
        `insert into registry.module_state (org_id, mosque_id, module, enabled) values ($1,$2,'finance',true)`,
        [IDS.orgA, IDS.a1],
      ),
    ).rejects.toThrow(/module_state_evidence/);
  });
});

describe('history and retries', () => {
  const act = (tx: SiteTx) => async () => {
    await tx.audit('draft.submitted', 'thing');
    await tx.emit({ topic: 'test', payload: {} });
    return { status: 201, body: { made: true } };
  };
  const send = (body: unknown, key = 'k1') =>
    db.withSite(staff('editor-a1'), IDS.a1, 'timetable:draft', (tx) =>
      once(tx, { key, route: 'POST /x', body }, act(tx)),
    );
  const count = async () =>
    Number(
      (
        await t.admin.query<{ count: string }>(
          `select count(*) from ops.outbox where topic = 'test'`,
        )
      ).rows[0]?.count,
    );

  it('returns the first result for a repeated request and acts once', async () => {
    expect(await send({ a: 1 })).toMatchObject({ status: 201, replayed: false });
    expect(await send({ a: 1 })).toMatchObject({
      status: 201,
      body: { made: true },
      replayed: true,
    });
    expect(await count()).toBe(1);
  });
  it('refuses the same key with a changed payload', async () => {
    await expect(send({ a: 2 })).rejects.toBeInstanceOf(IdempotencyConflict);
  });
  it('acts once when identical requests arrive together', async () => {
    const wide = new Database({
      url: t.url('mosque_api'),
      publicUrl: t.url('mosque_public'),
      poolSize: 8,
    });
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        wide.withSite(staff('editor-a1'), IDS.a1, 'timetable:draft', (tx) =>
          once(tx, { key: 'race', route: 'POST /x', body: 1 }, act(tx)),
        ),
      ),
    );
    await wide.close();
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await count()).toBe(2);
  });
  it('audit rows cannot be edited or removed, even by the owner', async () => {
    const owner = new pg.Client({ connectionString: t.url('mosque_owner') });
    await owner.connect();
    await expect(t.admin.query(`update ops.audit set action = 'x'`)).rejects.toThrow(/append-only/);
    await expect(t.admin.query('delete from ops.audit')).rejects.toThrow(/append-only/);
    await expect(owner.query('truncate ops.audit')).rejects.toThrow(/append-only/);
    await owner.end();
  });
  it('audit cannot be written in another person’s name', async () => {
    const forged = db.withSite(staff('editor-a1'), IDS.a1, 'timetable:draft', (tx) =>
      tx.db.insert(audit).values({
        orgId: tx.orgId,
        mosqueId: tx.mosqueId,
        actorId: IDS.b1,
        action: 'draft.submitted',
        subject: 'x',
        at: tx.now,
      }),
    );
    await expect(forged).rejects.toMatchObject({ cause: { code: '42501' } });
  });
  it('a failed change leaves no audit, message or key behind', async () => {
    const before = await count();
    await expect(
      db.withSite(staff('editor-a1'), IDS.a1, 'timetable:draft', (tx) =>
        once(tx, { key: 'boom', route: 'r', body: 1 }, async () => {
          await act(tx)();
          throw new Error('stop');
        }),
      ),
    ).rejects.toThrow('stop');
    expect(await count()).toBe(before);
    expect(
      (await t.admin.query(`select from ops.idempotency_key where key = 'boom'`)).rowCount,
    ).toBe(0);
  });
});

describe('name search', () => {
  it.each([
    ['Al-Noor', 'al noor'],
    ['Masjid al-Mithāl', 'Masjid Al Mithal'],
    ['مدرسة', 'مدرسه'],
    ['مؤمن', 'مومن'],
    ['أحمد', 'احمد'],
    ['مُصَلَّى', 'مصلي'],
    ['ʿUmar', "'Umar"],
    ['ابوبکر', 'أبو بكر'],
  ])('treats %s and %s as one name', async (a, b) => {
    const { rows } = await t.admin.query<{ same: boolean }>(
      'select app.search_text($1) = app.search_text($2) as same',
      [a, b],
    );
    expect(rows[0]?.same).toBe(true);
  });
  it('keeps different names apart', async () => {
    const { rows } = await t.admin.query<{ same: boolean }>(
      "select app.search_text('نور') = app.search_text('بدر') as same",
    );
    expect(rows[0]?.same).toBe(false);
  });
});
