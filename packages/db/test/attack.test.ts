/**
 * Written by an independent reviewer of the database rules, then kept as regression tests.
 * What these rules cannot stop is recorded in docs/decisions/0006.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { fridayInput } from '@mosque/domain/testing';
import { AccessError, Database, sha256 } from '../src/index.js';
import {
  atSite,
  createTestDatabase,
  enableModule,
  IDS,
  insertEvent,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertPublishedDay,
  insertSession,
  insertCare,
  insertEducation,
  insertFacilities,
  insertFinance,
  insertShift,
  siteOf,
  type TestDatabase,
  type TestRole,
} from '../src/testing.js';

let t: TestDatabase;
let db: Database;
const people: Record<string, string> = {};
const staff = (token: string) => ({ token, host: 'staff' as const, requestId: 'req-1' });
const code = async (p: Promise<unknown>) =>
  p.then(
    () => 'allowed',
    (e: unknown) => (e instanceof AccessError ? e.code : `error: ${String(e)}`),
  );

type Context = Partial<
  Record<
    | 'scope'
    | 'org_id'
    | 'mosque_id'
    | 'actor_id'
    | 'credential'
    | 'invitation'
    | 'purpose'
    | 'time',
    string
  >
>;
const logins = new Map<TestRole, Promise<pg.Client>>();
const login = (role: TestRole) => {
  const open = async () => {
    const client = new pg.Client({ connectionString: t.url(role) });
    await client.connect();
    return client;
  };
  const client = logins.get(role) ?? open();
  logins.set(role, client);
  return client;
};
/** One transaction as a real login role. Returns rows, or the PostgreSQL error code. Rolls back. */
async function as(role: TestRole, context: Context, ...statements: string[]) {
  const client = await login(role);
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
    await client.query('rollback');
  }
}
const A1 = { scope: 'staff', org_id: IDS.orgA, mosque_id: IDS.a1 };

beforeAll(async () => {
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  for (const [name, role, site] of [
    ['editor-a1', 'timetable_editor', 'a1'],
    ['admin-a1', 'site_admin', 'a1'],
    ['admin-a2', 'site_admin', 'a2'],
    ['admin-b1', 'site_admin', 'b1'],
  ] as const) {
    people[name] = await insertPerson(t.admin, name, name);
    await insertGrant(t.admin, people[name], role, siteOf(site));
    await insertSession(t.admin, people[name], name);
  }
  // They hold no role, because a person can always read their own.
  for (const name of ['teacher', 'guardian'])
    people[name] = await insertPerson(t.admin, name, name);
  // One row of every scoped kind at each site.
  for (const key of ['a1', 'a2', 'b1'] as const) {
    const { orgId, mosqueId } = siteOf(key);
    await t.admin.query(
      `insert into ops.outbox (org_id, mosque_id, topic, payload, created_at) values ($1,$2,'seed','{"n":1}',now())`,
      [orgId, mosqueId],
    );
    await t.admin.query(
      `insert into ops.delivery (org_id, mosque_id, dedupe_key, channel, topic, status, updated_at) values ($1,$2,$3,'email','seed','sent',now())`,
      [orgId, mosqueId, `seed-${key}`],
    );
    await t.admin.query(
      `insert into ops.audit (org_id, mosque_id, action, subject, at) values ($1,$2,'seed','seed',now())`,
      [orgId, mosqueId],
    );
    await t.admin.query(
      `insert into ops.idempotency_key (org_id, mosque_id, actor_id, key, route, request_hash, created_at) values ($1,$2,$3,'seed','r','h',now())`,
      [orgId, mosqueId, people[`admin-${key}`]],
    );
    await t.admin.query(
      `insert into pub.site_logo (mosque_id, org_id, media_type, image, updated_at) values ($1,$2,'image/png','\\x89504e47',now())`,
      [mosqueId, orgId],
    );
    const writers = { author: people['editor-a1'] ?? '', approver: people['admin-a1'] ?? '' };
    await enableModule(t.admin, key, 'community', writers.approver);
    const [date] = await insertEvent(t.admin, key, { startDate: '2027-07-20' }, writers);
    const shift = await insertShift(
      t.admin,
      key,
      { startsAt: '2027-07-20T17:00:00Z', endsAt: '2027-07-20T19:00:00Z' },
      writers.approver,
    );
    await atSite(t.admin, key, async (c) => {
      await c.query(
        `insert into participation.registration (org_id, mosque_id, occurrence_id, guest_name, seats, status, joined_at, until)
         values ($1,$2,$3,'Example Guest',1,'booked',now(),now())`,
        [orgId, mosqueId, date],
      );
      await c.query(
        `insert into participation.helper (org_id, mosque_id, shift_id, person_id, during, status, asked_at)
         values ($1,$2,$3,$4,'empty','asked',now())`,
        [orgId, mosqueId, shift, people[`admin-${key}`]],
      );
    });
    await insertFacilities(t.admin, key, writers.approver);
    await insertEducation(t.admin, key, {
      lead: writers.approver,
      teacher: people.teacher ?? '',
      guardian: people.guardian ?? '',
    });
    await insertCare(t.admin, key, {
      lead: writers.approver,
      volunteer: people.teacher ?? '',
    });
    await insertFinance(t.admin, key, {
      treasurer: writers.author,
      reviewer: writers.approver,
    });
    await t.admin.query(
      `insert into registry.invitation (level, org_id, mosque_id, role, email, reason, token_hash, grant_expires_at, expires_at, created_by)
       values ('mosque',$1,$2,'teacher','t@example.org','seed',$3,now()+interval '9 days',now()+interval '7 days',$4)`,
      [orgId, mosqueId, `hash-${key}`, people[`admin-${key}`]],
    );
    await insertPublishedDay(t.admin, key, fridayInput(), {
      author: people['editor-a1'] ?? '',
      approver: people['admin-a1'] ?? '',
    });
  }
  db = new Database({ url: t.url('mosque_api'), publicUrl: t.url('mosque_public'), poolSize: 4 });
});
afterAll(async () => {
  for (const client of logins.values()) await (await client).end();
  await db.close();
  await t.drop();
});

const SITE_TABLES = [
  'ops.outbox',
  'ops.delivery',
  'ops.audit',
  'ops.idempotency_key',
  'registry.module_state',
  'registry.invitation',
  'registry.role_grant',
  'pub.site',
  'pub.day',
  'pub.occurrence',
  'pub.site_logo',
  'content.event',
  'content.occurrence',
  'participation.registration',
  'participation.shift',
  'participation.helper',
  'facilities.room',
  'facilities.closure',
  'facilities.reservation',
  'facilities.item',
  'facilities.loan',
  'facilities.issue',
  'facilities.slot',
  'facilities.appointment',
  'education.course',
  'education.lesson',
  'education.teaching',
  'education.child',
  'education.enrolment',
  'education.introduction',
  'education.guardian_link',
  'education.attendance',
  'education.note',
  'care.service',
  'care.request',
  'care.contact',
  'care.assignment',
  'care.entry',
  'care.decision',
  'care.review',
  'finance.recipient',
  'finance.fund',
  'finance.campaign',
  'finance.gift',
  'finance.declaration',
  'finance.event',
  'finance.journal',
  'finance.line',
  'finance.deposit',
  'finance.deposit_item',
  'finance.claim',
  'finance.claim_item',
  'finance.entry',
  'finance.entry_part',
  'finance.statement',
  'finance.statement_line',
  'finance.open_item',
];
const TIME = '2027-07-05T12:00:00Z';
/** The teacher at every site is the same account, and so is the guardian. */
const teacher = () => ({ time: TIME, actor_id: people.teacher ?? '' });
const guardian = () => ({ time: TIME, actor_id: people.guardian ?? '' });
/** Every way into a site for the two working roles. */
const waysIn = () =>
  [
    ['mosque_api', A1],
    ['mosque_api', { ...A1, purpose: 'participation:manage' }],
    ['mosque_api', { ...A1, purpose: 'shifts:manage' }],
    ['mosque_api', { ...A1, purpose: 'facilities:use' }],
    ['mosque_api', { ...A1, purpose: 'facilities:manage' }],
    ['mosque_api', { ...A1, purpose: 'appointments:manage' }],
    ['mosque_api', { ...A1, purpose: 'reports:read' }],
    ['mosque_api', { ...A1, purpose: 'education:safeguard', time: TIME }],
    ['mosque_api', { ...A1, purpose: 'education:teach', ...teacher() }],
    ['mosque_api', { ...A1, purpose: 'care:triage', time: TIME }],
    ['mosque_api', { ...A1, purpose: 'care:work', ...teacher() }],
    ['mosque_api', { ...A1, purpose: 'care:review', time: TIME }],
    ['mosque_api', { ...A1, purpose: 'finance:read', time: TIME }],
    ['mosque_api', { ...A1, purpose: 'finance:prepare', time: TIME }],
    ['mosque_api', { ...A1, purpose: 'finance:review', time: TIME }],
    ['mosque_worker', { ...A1, scope: 'money', time: TIME }],
    ['mosque_worker', { ...A1, scope: 'job' }],
  ] as const;

describe('E. one honest context never reaches another site', () => {
  it.each(SITE_TABLES)('E1 %s shows only the site in context', async (table) => {
    let own = 0;
    for (const [role, context] of [
      ...waysIn(),
      ['mosque_api', { ...A1, scope: 'self', actor_id: people['admin-a1'] ?? '' }],
      ['mosque_api', { ...A1, scope: 'self', ...guardian() }],
      ['mosque_api', { ...A1, scope: 'enter' }],
      ['mosque_api', { ...A1, scope: 'help', credential: 'open a1', time: TIME }],
      ['mosque_api', { ...A1, scope: 'gift', credential: sha256('gift a1'), time: TIME }],
      ['mosque_api', { ...A1, scope: 'provider', credential: 'acct_Examplea1', time: TIME }],
    ] as const) {
      const res = await as(role, context, `select mosque_id from ${table}`);
      const others = res.rows.filter((r) => r.mosque_id !== IDS.a1);
      expect(others, `${role} ${context.scope}`).toEqual([]);
      own += res.rows.length;
    }
    // Seeing nothing anywhere would prove nothing.
    expect(own).toBeGreaterThan(0);
  });
  it.each(SITE_TABLES)('E2 %s refuses updates and deletes at another site', async (table) => {
    for (const verb of [
      `update ${table} set org_id = org_id where mosque_id = '${IDS.b1}'`,
      `update ${table} set org_id = org_id where mosque_id = '${IDS.a2}'`,
      `delete from ${table} where mosque_id = '${IDS.b1}'`,
    ]) {
      for (const [role, context] of waysIn())
        expect((await as(role, context, verb)).count, verb).toBe(0);
    }
  });
  it.each(SITE_TABLES.filter((x) => x !== 'pub.day'))(
    'E3 a mixed context (my operator, their mosque) opens nothing in %s',
    async (table) => {
      for (const [role, context] of waysIn()) {
        const res = await as(role, { ...context, mosque_id: IDS.b1 }, `select 1 from ${table}`);
        expect(res.count, table).toBe(0);
      }
    },
  );
  it('E4 operator scope sees no site records and no other operator', async () => {
    const scope = { scope: 'operator', org_id: IDS.orgA };
    for (const table of [
      'ops.outbox',
      'ops.delivery',
      'ops.idempotency_key',
      'ops.audit',
      'pub.day',
      'pub.occurrence',
      'participation.registration',
      'participation.helper',
      'facilities.reservation',
      'facilities.loan',
      'facilities.appointment',
      'education.child',
      'education.guardian_link',
      'education.note',
      'care.request',
      'care.contact',
      'care.entry',
      'care.decision',
      'care.review',
      'finance.recipient',
      'finance.fund',
      'finance.campaign',
      'finance.gift',
      'finance.declaration',
      'finance.event',
      'finance.journal',
      'finance.line',
      'finance.deposit',
      'finance.deposit_item',
      'finance.claim',
      'finance.claim_item',
      'finance.entry',
      'finance.entry_part',
      'finance.statement',
      'finance.statement_line',
      'finance.open_item',
      'registry.consent',
    ])
      expect((await as('mosque_api', scope, `select 1 from ${table}`)).count, table).toBe(0);
    const grants = await as('mosque_api', scope, 'select org_id, role from registry.role_grant');
    expect(new Set(grants.rows.map((r) => `${String(r.org_id)} ${String(r.role)}`))).toEqual(
      new Set([`${IDS.orgA} site_admin`]),
    );
  });
  it('E5 the public role cannot write, even with its own settings changed', async () => {
    for (const s of [
      `insert into pub.day (mosque_id, org_id, local_date, revision, published_at) values ('${IDS.a1}','${IDS.orgA}','2027-07-10',1,now())`,
      `update pub.site set phone = 'x'`,
      `delete from pub.day`,
    ])
      expect((await as('mosque_public', A1, s)).error, s).toBe('42501');
  });
});

describe('F. rights the roles hold but do not need', () => {
  it('F1 the public role cannot see a suspended mosque', async () => {
    await t.admin.query('update pub.site set visible = false where mosque_id = $1', [IDS.b1]);
    const none = await as('mosque_public', {}, `select slug from pub.site where not visible`);
    const forged = await as(
      'mosque_public',
      { scope: 'network' },
      `select slug from pub.site where not visible`,
    );
    const days = await as(
      'mosque_public',
      { scope: 'staff', org_id: IDS.orgB, mosque_id: IDS.b1 },
      `select 1 from pub.day where mosque_id = '${IDS.b1}'`,
    );
    await t.admin.query('update pub.site set visible = true');
    expect(none.rows).toEqual([]);
    expect([forged.rows, days.count]).toEqual([[], 0]);
  });
  it('F1b a mosque’s logo hides with the mosque, and only an image of a safe kind is kept', async () => {
    const put = (type: string, hex: string) =>
      t.admin.query(
        `insert into pub.site_logo (mosque_id, org_id, media_type, image, updated_at)
           values ($1, $2, $3, decode($4, 'hex'), now())
           on conflict (mosque_id) do update set media_type = excluded.media_type, image = excluded.image`,
        [IDS.b1, IDS.orgB, type, hex],
      );
    await put('image/png', '89504e470d0a1a0a');
    const read = `select 1 from pub.site_logo where mosque_id = '${IDS.b1}'`;
    const shown = await as('mosque_public', {}, read);
    await t.admin.query('update pub.site set visible = false where mosque_id = $1', [IDS.b1]);
    const hidden = await as('mosque_public', {}, read);
    await t.admin.query('update pub.site set visible = true');
    const written = await as('mosque_public', {}, `delete from pub.site_logo`);
    const svg = await put('image/svg+xml', '3c737667').catch((e: { code?: string }) => e);
    const big = await put('image/png', 'ff'.repeat(200 * 1024 + 1)).catch(
      (e: { code?: string }) => e,
    );
    await t.admin.query('delete from pub.site_logo where mosque_id = $1', [IDS.b1]);
    expect([shown.count, hidden.count, written.error]).toEqual([1, 0, '42501']);
    expect([(svg as { code?: string }).code, (big as { code?: string }).code]).toEqual([
      '23514',
      '23514',
    ]);
  });
  it('F2 the relay may mark work as sent, not create or redirect it', async () => {
    const relay = { scope: 'relay' };
    const made = await as(
      'mosque_worker',
      relay,
      `insert into ops.outbox (org_id, mosque_id, topic, payload, created_at) values ('${IDS.orgB}','${IDS.b1}','forged','{}',now())`,
    );
    const moved = await as(
      'mosque_worker',
      relay,
      `update ops.outbox set org_id = '${IDS.orgB}', mosque_id = '${IDS.b1}', payload = '{"n":2}' where mosque_id = '${IDS.a1}'`,
    );
    const redirected = await as(
      'mosque_worker',
      relay,
      `update ops.outbox set dispatched_at = now(), payload = '{"n":2}' where mosque_id = '${IDS.a1}'`,
    );
    const marked = await as(
      'mosque_worker',
      relay,
      `update ops.outbox set dispatched_at = now() where mosque_id = '${IDS.a1}'`,
    );
    expect([made.error, moved.error, redirected.error]).toEqual(['42501', '42501', '42501']);
    expect(marked.count).toBe(1);
  });
  it('F4 sign-in scope can add only a grant somebody else offered', async () => {
    const me = people['editor-a1'] ?? '';
    const res = await as(
      'mosque_api',
      { scope: 'login', actor_id: me, invitation: 'made-up' },
      `insert into registry.invitation (level, role, email, reason, token_hash, grant_expires_at, expires_at, created_by, accepted_by, accepted_at)
       values ('network','network_admin','x','x','made-up','2030-01-01','2030-01-01','${people['admin-a1']}','${me}',now())`,
      `insert into registry.role_grant (person_id, level, role, reason, granted_by, expires_at)
       values ('${me}','network','network_admin','x','${people['admin-a1']}','2030-01-01') returning role`,
    );
    expect(res.rows).toEqual([]);
  });
  it('F5 a site editor’s context cannot appoint an administrator or lift a suspension', async () => {
    const context = { ...A1, actor_id: people['editor-a1'] ?? '' };
    const appoint = await as(
      'mosque_api',
      context,
      `insert into registry.role_grant (person_id, level, org_id, mosque_id, role, reason, expires_at)
       values ('${people['editor-a1']}','mosque','${IDS.orgA}','${IDS.a1}','site_admin','x',now()+interval '1 year')`,
    );
    await t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [IDS.a1]);
    const lift = await as('mosque_api', context, `update registry.mosque set status = 'listed'`);
    await t.admin.query(`update registry.mosque set status = 'listed' where id = $1`, [IDS.a1]);
    expect({ appoint: appoint.count, lift: lift.count }).toEqual({ appoint: 0, lift: 0 });
  });
  it('F6 a site’s context cannot end another administrator’s grant, only its own', async () => {
    const colleague = await insertPerson(t.admin, 'colleague', 'colleague');
    await insertGrant(t.admin, colleague, 'site_admin', siteOf('a1'));
    const context = { ...A1, actor_id: people['admin-a1'] ?? '' };
    const end = (who: string) =>
      as(
        'mosque_api',
        context,
        `update registry.role_grant set revoked_at = now() where person_id = '${who}'`,
      );
    expect((await end(colleague)).count).toBe(0);
    expect((await end(people['admin-a1'] ?? '')).count).toBe(1);
    expect((await end(people['editor-a1'] ?? '')).count).toBe(1);
  });
  it('F6b an ended grant stays ended, even for the owner', async () => {
    const leaver = await insertPerson(t.admin, 'leaver', 'leaver');
    const id = await insertGrant(t.admin, leaver, 'teacher', siteOf('a1'));
    await t.admin.query('update registry.role_grant set revoked_at = now() where id = $1', [id]);
    for (const change of ['revoked_at = null', `revoked_at = now() + interval '1 day'`])
      await expect(
        t.admin.query(`update registry.role_grant set ${change} where id = $1`, [id]),
      ).rejects.toThrow(/ends once/);
  });
  it('F7 one site’s message key does not block another site’s message', async () => {
    const res = await as(
      'mosque_worker',
      { ...A1, scope: 'job' },
      `insert into ops.delivery (org_id, mosque_id, dedupe_key, channel, topic, status, updated_at)
       values ('${IDS.orgA}','${IDS.a1}','seed-b1','email','x','sending',now())`,
    );
    expect(res.error).toBeUndefined();
  });
});

describe('G. suspension', () => {
  it('G4 a read permission at a suspended mosque cannot write', async () => {
    await t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [IDS.a1]);
    const result = await code(
      db.withSite(staff('editor-a1'), IDS.a1, 'site:read', (tx) =>
        tx.db.execute(sql`update registry.mosque set phone = 'changed'`),
      ),
    );
    await t.admin.query(`update registry.mosque set status = 'listed' where id = $1`, [IDS.a1]);
    expect(result).not.toBe('allowed');
  });
});
