import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fridayInput, ordinaryInput } from '@mosque/domain/testing';
import {
  RESTORE_RULES,
  restoreSite,
  settleAfterRestore,
  type RestoreReport,
} from '../src/restore.js';
import {
  atSite,
  createTestDatabase,
  enableModule,
  IDS,
  insertCare,
  insertEducation,
  insertEvent,
  insertFacilities,
  insertFinance,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertPublishedDay,
  insertSession,
  insertShift,
  siteOf,
  type TestDatabase,
} from '../src/testing.js';

const FRIDAY = '2027-07-09';
let live: TestDatabase;
let copy: TestDatabase | undefined;
let people: { author: string; approver: string };
let north: Awaited<ReturnType<typeof insertEducation>>;

beforeEach(async () => {
  live = await createTestDatabase();
  copy = undefined;
  await insertNetwork(live.admin);
  people = {
    author: await insertPerson(live.admin, 'author', 'Ada Author'),
    approver: await insertPerson(live.admin, 'approver', 'Ali Approver'),
  };
  for (const site of ['a1', 'a2', 'b1'] as const) {
    await insertPublishedDay(live.admin, site, fridayInput(), people);
    await insertPublishedDay(live.admin, site, ordinaryInput('2027-07-10'), people);
    await insertNotice(site, `Notice of ${site}`);
    await enableModule(live.admin, site, 'community', people.approver);
    const [date = ''] = await insertEvent(
      live.admin,
      site,
      { startDate: '2027-07-20', title: `Class of ${site}`, capacity: 2 },
      people,
    );
    dates[site] = date;
    await insertFacilities(live.admin, site, people.approver);
    const school = await insertEducation(live.admin, site, {
      lead: people.approver,
      teacher: people.author,
      guardian: await insertPerson(live.admin, `guardian-${site}`, 'Example Guardian'),
    });
    if (site === 'a1') north = school;
    await insertCare(live.admin, site, { lead: people.approver, volunteer: people.author });
    await insertFinance(live.admin, site, { treasurer: people.author, reviewer: people.approver });
    for (const name of ['First Guest', 'Second Guest', 'Third Guest']) await book(site, name);
    const shift = await insertShift(
      live.admin,
      site,
      { startsAt: '2027-07-20T17:00:00Z', endsAt: '2027-07-20T19:00:00Z' },
      people.author,
    );
    await atSite(live.admin, site, async (c) => {
      const { orgId, mosqueId } = siteOf(site);
      const helper = await insertPerson(live.admin, `helper-${site}`, 'Hana Helper');
      await c.query(
        `insert into participation.helper (org_id, mosque_id, shift_id, person_id, during, status, asked_at)
         values ($1,$2,$3,$4,'empty','asked',now())`,
        [orgId, mosqueId, shift, helper],
      );
      await c.query(
        `update participation.helper set status = 'confirmed', decided_at = now(), decided_by = $2 where shift_id = $1`,
        [shift, people.approver],
      );
    });
  }
});
const dates: Record<string, string> = {};
const book = (site: 'a1' | 'a2' | 'b1', name: string) =>
  atSite(live.admin, site, async (c) => {
    const { orgId, mosqueId } = siteOf(site);
    const { rows } = await c.query<{ id: string }>(
      `insert into participation.registration (org_id, mosque_id, occurrence_id, guest_name, seats, status, joined_at, until, helped_by)
       values ($1,$2,$3,$4,1,'booked',now(),now(),$5) returning id`,
      [orgId, mosqueId, dates[site], name, people.author],
    );
    return rows[0]?.id ?? '';
  });
afterEach(async () => {
  await copy?.drop();
  await live.drop();
});

async function insertNotice(site: 'a1' | 'a2' | 'b1', title: string): Promise<string> {
  const { orgId, mosqueId } = siteOf(site);
  const { rows } = await live.admin.query<{ id: string }>(
    `insert into content.notice (org_id, mosque_id, urgent, valid_from, valid_until, owner, author_id, created_at)
     values ($1,$2,false,now(),now() + interval '7 days','Office',$3,now()) returning id`,
    [orgId, mosqueId, people.author],
  );
  const id = rows[0]?.id ?? '';
  await live.admin.query(
    `insert into content.notice_text (notice_id, org_id, mosque_id, language, version, title, body, status, author_id, writers, saved_at)
     values ($1,$2,$3,'en',1,$4,'Body','draft',$5,array[$5]::uuid[],now())`,
    [id, orgId, mosqueId, title, people.author],
  );
  await live.admin.query(
    `update content.notice_text set status = 'approved', approved_by = $2, approved_at = now() where notice_id = $1`,
    [id, people.approver],
  );
  await live.admin.query(
    `insert into pub.notice (notice_id, language, mosque_id, org_id, title, body, urgent, valid_from, valid_until, published_at)
     select n.id, t.language, n.mosque_id, n.org_id, t.title, t.body, n.urgent, n.valid_from, n.valid_until, t.approved_at
       from content.notice n join content.notice_text t on t.notice_id = n.id where n.id = $1`,
    [id],
  );
  return id;
}

/** An entry of the book is gone, and so is all that pointed at it. */
const without = (kind: string) =>
  `with j as (select id from finance.journal where mosque_id = $1 and kind = '${kind}'),
        a as (delete from finance.line where journal_id in (select id from j)),
        b as (update finance.deposit_item set journal_id = null where journal_id in (select id from j)),
        c as (update finance.statement_line set journal_id = null where journal_id in (select id from j))
   delete from finance.journal where id in (select id from j)`;
/** Damage that the ordinary protections would refuse, as a fault or a wrong script could do. */
async function damage(text: string, values: unknown[] = []) {
  const db = await live.admin.connect();
  try {
    await db.query("set session_replication_role = 'replica'");
    await db.query(text, values);
  } finally {
    await db.query("set session_replication_role = 'origin'");
    db.release();
  }
}
const loseNorth = async () => {
  for (const table of Object.keys(RESTORE_RULES))
    if (!['registry.role_grant', 'registry.invitation', 'pub.site'].includes(table))
      await damage(`delete from ${table} where mosque_id = $1`, [IDS.a1]);
};
const snapshot = async (db: TestDatabase, table: string, site: string) =>
  (
    await db.admin.query<{ row: string }>(
      `select t::text as row from ${table} t where mosque_id = $1 order by 1`,
      [site],
    )
  ).rows.map((r) => r.row);
const everything = async (db: TestDatabase, site: string) =>
  Object.fromEntries(
    await Promise.all(
      Object.keys(RESTORE_RULES).map(async (t) => [t, await snapshot(db, t, site)] as const),
    ),
  );
const backUp = async () => (copy = await live.copy());
const restore = (apply = true, slug = 'example-north') =>
  restoreSite({ copyUrl: copy?.adminUrl ?? '', liveUrl: live.adminUrl, slug, apply });
const row = (report: RestoreReport, table: string) => report.tables.find((t) => t.table === table);

describe('one mosque', () => {
  it('comes back complete, and the others are untouched', async () => {
    await backUp();
    const before = await everything(live, IDS.a1);
    const west = await everything(live, IDS.a2);
    const central = await everything(live, IDS.b1);
    await loseNorth();
    expect(await snapshot(live, 'pub.day', IDS.a1)).toEqual([]);

    const report = await restore();
    expect(row(report, 'worship.day_revision')).toMatchObject({ inBackup: 2, restored: 2 });
    expect(row(report, 'pub.day')).toMatchObject({ restored: 2 });
    expect(row(report, 'participation.registration')).toMatchObject({ restored: 3 });
    expect(row(report, 'facilities.appointment')).toMatchObject({ restored: 1 });

    const after = await everything(live, IDS.a1);
    // The only addition is the record of the restore itself. Access to children's records has to
    // be given again, because it may have been ended since the backup.
    expect(after['ops.audit']).toHaveLength((before['ops.audit']?.length ?? 0) + 1);
    const access = ['education.teaching', 'education.guardian_link', 'education.introduction'];
    for (const table of access) expect(before[table]?.length, table).toBeGreaterThan(0);
    const apart: Record<string, string[]> = Object.fromEntries(
      ['ops.audit', ...access].map((table) => [table, []]),
    );
    // The case that a volunteer had waits for the lead again, and nobody has talked for the next one.
    const cases = before['care.request']?.map((r) =>
      r.includes(',working,')
        ? r.replace(',working,', ',waiting,').replace(/"[^"]+",\)$/, ',)')
        : r,
    );
    expect(cases).not.toEqual(before['care.request']);
    apart['care.request'] = cases ?? [];
    // Who had a case comes back, because they may never review it. Nobody has it any more.
    const had = after['care.assignment'] ?? [];
    expect(had).toHaveLength(before['care.assignment']?.length ?? 0);
    const { rows: open } = await live.admin.query(
      'select 1 from care.assignment where ended_at is null and mosque_id = $1',
      [IDS.a1],
    );
    expect(open).toEqual([]);
    apart['care.assignment'] = had;
    // The account may have changed and a campaign may have been stopped, so two people look again.
    for (const table of ['finance.recipient', 'finance.campaign']) {
      expect(after[table], table).toHaveLength(before[table]?.length ?? 0);
      expect(after[table], table).not.toEqual(before[table]);
      apart[table] = after[table] ?? [];
    }
    const { rows: giving } = await live.admin.query(
      `select ended_at as at from finance.recipient where mosque_id = $1 and ended_at is null
       union all select stopped_at from finance.campaign where mosque_id = $1 and stopped_at is null`,
      [IDS.a1],
    );
    expect(giving).toEqual([]);
    expect({ ...after, 'ops.audit': [] }).toEqual({ ...before, ...apart });
    expect(await everything(live, IDS.a2)).toEqual(west);
    expect(await everything(live, IDS.b1)).toEqual(central);
  });

  it('shows what would happen and changes nothing until told to', async () => {
    await backUp();
    await loseNorth();
    const damaged = await everything(live, IDS.a1);
    const preview = await restore(false);
    expect(preview.applied).toBe(false);
    expect(row(preview, 'worship.day_revision')).toMatchObject({ restored: 2 });
    expect(await everything(live, IDS.a1)).toEqual(damaged);
    expect((await restore(true)).tables).toEqual(preview.tables);
  });

  it.each([
    ['a declaration', 'declaration_plain', `update finance.declaration set house = '"1'`],
    [
      'an explained line',
      'statement_line_says',
      `update finance.statement_line set journal_id = null, explanation = 'Interest'`,
    ],
  ])('brings back %s from before a rule became stricter', async (_what, name, text) => {
    // As the migration leaves it: the rule holds from now on, and the old record stays.
    const at = `finance.${name.replace(/_(plain|says)$/, '')}`;
    const { rows } = await live.admin.query<{ rule: string }>(
      'select pg_get_constraintdef(oid) as rule from pg_constraint where conname = $1',
      [name],
    );
    await live.admin.query(`alter table ${at} drop constraint ${name}`);
    await damage(`${text} where mosque_id = $1`, [IDS.a1]);
    await live.admin.query(
      `alter table ${at} add constraint ${name} ${rows[0]?.rule ?? ''} not valid`,
    );
    const [mine, others] = [await everything(live, IDS.a1), await everything(live, IDS.b1)];
    await backUp();
    await loseNorth();
    expect(row(await restore(), at)?.restored).toBeGreaterThan(0);
    expect(await snapshot(live, at, IDS.a1)).toEqual(mine[at]);
    expect(await everything(live, IDS.b1)).toEqual(others);
    // The rule is there again for whatever comes next.
    const again = await live.admin.query(
      'select pg_get_constraintdef(oid) as rule from pg_constraint where conname = $1',
      [name],
    );
    expect(again.rows).toEqual([{ rule: `${rows[0]?.rule ?? ''} NOT VALID` }]);
  });
  it('finds nothing to do in a healthy database, however often it runs', async () => {
    await backUp();
    for (let i = 0; i < 2; i++)
      for (const t of (await restore()).tables)
        expect(t).toMatchObject({ restored: 0, repaired: 0, changedSince: 0, replacedSince: 0 });
  });

  it('offers an appointment time again only when nobody has it', async () => {
    await backUp();
    // Someone cancelled after the backup, and the record of the time was then lost.
    await damage(`delete from facilities.slot where mosque_id = $1`, [IDS.a1]);
    await damage(
      `update facilities.appointment set status = 'cancelled', closed_at = now() where mosque_id = $1`,
      [IDS.a1],
    );
    await restore();
    const { rows } = await live.admin.query(
      `select s.taken, a.status from facilities.slot s join facilities.appointment a on a.slot_id = s.id
        where s.mosque_id = $1`,
      [IDS.a1],
    );
    expect(rows).toEqual([{ taken: false, status: 'cancelled' }]);
  });

  it('keeps work that is newer than the backup', async () => {
    await backUp();
    await insertPublishedDay(live.admin, 'a1', { withdraw: FRIDAY }, people);
    await insertPublishedDay(live.admin, 'a1', ordinaryInput('2027-07-11'), people);
    // Lose an old revision while newer ones stay.
    await damage('delete from worship.slot where mosque_id = $1 and local_date = $2', [
      IDS.a1,
      '2027-07-10',
    ]);
    const report = await restore();
    expect(row(report, 'worship.slot')?.restored).toBeGreaterThan(0);
    const { rows } = await live.admin.query(
      `select local_date::text as date, revision, day is null as withdrawn from pub.day where mosque_id = $1 order by 1`,
      [IDS.a1],
    );
    expect(rows).toEqual([
      { date: FRIDAY, revision: 2, withdrawn: true },
      { date: '2027-07-10', revision: 1, withdrawn: false },
      { date: '2027-07-11', revision: 1, withdrawn: false },
    ]);
  });

  it('puts altered history right, and the public copy with it', async () => {
    await backUp();
    for (const table of ['worship.day_revision', 'pub.day'])
      await damage(
        `update ${table} set day = jsonb_set(day, '{sunrise}', 'null') where mosque_id = $1 and local_date = $2`,
        [IDS.a1, FRIDAY],
      );
    const report = await restore();
    expect(row(report, 'worship.day_revision')).toMatchObject({ repaired: 1, restored: 0 });
    expect(row(report, 'pub.day')).toMatchObject({ repaired: 1 });
    expect(await snapshot(live, 'pub.day', IDS.a1)).toEqual(
      await snapshot(copy as TestDatabase, 'pub.day', IDS.a1),
    );
  });

  it('leaves a notice down that was taken down after the backup', async () => {
    await backUp();
    await damage(
      'update content.notice set withdrawn_at = now(), withdrawn_by = $2 where mosque_id = $1',
      [IDS.a1, people.approver],
    );
    await live.admin.query('delete from pub.notice where mosque_id = $1', [IDS.a1]);
    const report = await restore();
    expect(row(report, 'content.notice')).toMatchObject({ changedSince: 1, restored: 0 });
    expect(await snapshot(live, 'pub.notice', IDS.a1)).toEqual([]);
  });

  it('does not bring back what was erased on purpose', async () => {
    const notice = await insertNotice('a1', 'Names a person who asked to be removed');
    await backUp();
    await damage('delete from pub.notice where notice_id = $1', [notice]);
    await damage('delete from content.notice_text where notice_id = $1', [notice]);
    await damage('delete from content.notice where id = $1', [notice]);
    for (const record of [`content.notice/${notice}`, `content.notice_text/${notice}/en`])
      await live.admin.query(
        `insert into ops.erased (org_id, mosque_id, record, reason, erased_at) values ($1,$2,$3,'privacy_request',now())`,
        [IDS.orgA, IDS.a1, record],
      );
    const report = await restore();
    expect(row(report, 'content.notice')).toMatchObject({ keptErased: 1, restored: 0 });
    expect(row(report, 'content.notice_text')).toMatchObject({ keptErased: 1, restored: 0 });
    expect((await everything(live, IDS.a1))['pub.notice']?.join()).not.toContain('Names a person');
  });

  it('does not bring back a child who was erased, nor anything written about them', async () => {
    await backUp();
    await live.admin.query('delete from education.child where id = $1', [north.child]);
    await live.admin.query(
      `insert into ops.erased (org_id, mosque_id, record, reason, erased_at) values ($1,$2,$3,'privacy_request',now())`,
      [IDS.orgA, IDS.a1, `education.child/${north.child}`],
    );
    const report = await restore();
    for (const [table, keptErased] of [
      ['education.child', 1],
      ['education.enrolment', 1],
      ['education.attendance', 1],
      ['education.note', 2],
    ] as const) {
      expect(row(report, table), table).toMatchObject({ keptErased, restored: 0 });
      expect(await snapshot(live, table, IDS.a1), table).toEqual([]);
      expect(await snapshot(live, table, IDS.a2), table).toHaveLength(keptErased);
    }
  });

  it('does not bring back access, queued messages or saved answers', async () => {
    const grant = await insertGrant(live.admin, people.author, 'timetable_editor', siteOf('a1'));
    await live.admin.query(
      `insert into ops.outbox (org_id, mosque_id, topic, payload, created_at) values ($1,$2,'draft.submitted','{}',now())`,
      [IDS.orgA, IDS.a1],
    );
    await backUp();
    await damage('delete from registry.role_grant where id = $1', [grant]);
    await loseNorth();
    await restore();
    const after = await everything(live, IDS.a1);
    expect(after['registry.role_grant']).toEqual([]);
    expect(after['ops.outbox']).toEqual([]);
  });

  it('waits for the worker to finish with the book, and holds it off after that', async () => {
    await backUp();
    const lock = `hashtextextended('book:' || '${IDS.a1}', 0)`;
    await live.admin.query('begin');
    await live.admin.query(`select pg_advisory_xact_lock(${lock})`);
    let done = false;
    const running = restore().then(() => {
      done = true;
    });
    const blocked = `select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`;
    await vi.waitFor(async () => {
      expect((await live.admin.query<{ n: number }>(blocked)).rows[0]?.n).toBe(1);
    });
    expect(done).toBe(false);
    await live.admin.query('commit');
    await running;
    const { rows } = await live.admin.query<{ free: boolean }>(
      `select pg_try_advisory_xact_lock(${lock}) as free`,
    );
    expect(rows[0]?.free).toBe(true);
  });
  it('counts again what went back from a gift after the backup', async () => {
    await backUp();
    await atSite(
      live.admin,
      'a1',
      async (c) => {
        await c.query(`select set_config('app.time', '2027-07-06T09:00:00Z', true)`);
        const { rows } = await c.query<{ id: string }>(
          `insert into finance.journal (org_id, mosque_id, kind, source, gift_id, booked_on, posted_at)
           select org_id, mosque_id, 'refund', 'refund:re_1', id, '2027-07-06', app.time() from finance.gift where mosque_id = $1 returning id`,
          [IDS.a1],
        );
        await c.query(
          `insert into finance.line (org_id, mosque_id, journal_id, fund_id, account, pence)
           select org_id, mosque_id, $1, fund_id, a, p from finance.gift, (values ('provider', -4000), ('refunds', 4000)) v(a, p) where mosque_id = $2`,
          [rows[0]?.id, IDS.a1],
        );
      },
      'finance:prepare',
    );
    const returned = async () =>
      (
        await live.admin.query<{ n: number }>(
          'select returned_pence as n from finance.gift where mosque_id = $1',
          [IDS.a1],
        )
      ).rows;
    expect(await returned()).toEqual([{ n: 4000 }]);
    await damage('delete from finance.gift where mosque_id = $1', [IDS.a1]);
    await restore();
    expect(await returned()).toEqual([{ n: 4000 }]);
  });

  it('lets a newer draft keep its place', async () => {
    const draft = (at: string) =>
      live.admin.query(
        `insert into worship.draft (org_id, mosque_id, local_date, action, author_id, base_revision, issues, source_reference, note, created_at)
         values ($1,$2,$3,'withdraw',$4,1,'[]',null,'Closed',$5)`,
        [IDS.orgA, IDS.a1, FRIDAY, people.author, at],
      );
    await draft('2027-07-01T10:00:00Z');
    await backUp();
    await damage(`delete from worship.draft where mosque_id = $1 and status = 'submitted'`, [
      IDS.a1,
    ]);
    await draft('2027-07-02T10:00:00Z');
    expect(row(await restore(), 'worship.draft')).toMatchObject({ replacedSince: 1, restored: 0 });
  });
});

describe('refuses', () => {
  it('more bookings than places, and names the date', async () => {
    await book('a1', 'Fourth Guest');
    await backUp();
    // Two people lose their booking in the fault. One place then goes to someone new.
    await damage(`delete from participation.registration where mosque_id = $1`, [IDS.a1]);
    await damage(`update pub.occurrence set taken = 0, waiting = 0 where mosque_id = $1`, [IDS.a1]);
    const newer = await book('a1', 'New Guest');
    await expect(restore()).rejects.toThrow(/More people than places: Class of a1 on 2027-07-20/);
    expect(await snapshot(live, 'participation.registration', IDS.a1)).toHaveLength(1);
    await atSite(live.admin, 'a1', (c) =>
      c.query(
        `update participation.registration set status = 'cancelled', closed_at = now() where id = $1`,
        [newer],
      ),
    );
    await restore();
    const { rows } = await live.admin.query(
      `select taken, waiting from pub.occurrence where mosque_id = $1`,
      [IDS.a1],
    );
    expect(rows).toEqual([{ taken: 2, waiting: 2 }]);
  });
  it('an unknown mosque', async () => {
    await backUp();
    await expect(restore(true, 'example-nowhere')).rejects.toThrow(/no mosque called/);
  });
  it('the live database as its own copy', async () => {
    await expect(
      restoreSite({
        copyUrl: live.adminUrl,
        liveUrl: live.adminUrl,
        slug: 'example-north',
        apply: true,
      }),
    ).rejects.toThrow(/the same one/);
  });
  it('a copy with an older schema', async () => {
    await (
      await backUp()
    ).admin.query(
      'delete from app.__drizzle_migrations where id = (select max(id) from app.__drizzle_migrations)',
    );
    await expect(restore()).rejects.toThrow(/different schema version/);
  });
  it('an ordinary role', async () => {
    await backUp();
    await expect(
      restoreSite({
        copyUrl: copy?.adminUrl ?? '',
        liveUrl: live.url('mosque_owner'),
        slug: 'example-north',
        apply: true,
      }),
    ).rejects.toThrow(/administrator/);
  });
  it('a table that nobody has decided about', async () => {
    await backUp();
    await live.admin.query('create table content.surprise (id int, mosque_id uuid)');
    await expect(restore()).rejects.toThrow(/No restore rule for: content.surprise/);
  });
  it('a change that would reach another mosque', async () => {
    await backUp();
    await loseNorth();
    // Something unforeseen that runs even while the protections are paused.
    await live.admin.query(`create function public.spill() returns trigger language plpgsql as $$
      begin update pub.site set name = 'Changed' where slug = 'example-central'; return new; end $$`);
    await live.admin.query(
      'create trigger spill after insert on worship.day_revision for each row execute function public.spill()',
    );
    await live.admin.query('alter table worship.day_revision enable always trigger spill');
    const central = await everything(live, IDS.b1);
    await expect(restore()).rejects.toThrow(/Another mosque would have changed/);
    expect(await everything(live, IDS.b1)).toEqual(central);
    expect(await snapshot(live, 'worship.day_revision', IDS.a1)).toEqual([]);
  });
  it.each([
    [`delete from finance.line where mosque_id = $1 and account = 'donations'`, 'do not balance'],
    [`delete from finance.gift where mosque_id = $1`, 'missing row of finance.gift'],
    [
      `update finance.gift set status = 'started', payment_ref = null, paid_at = null, receipt_no = null where mosque_id = $1`,
      'not in their own record',
    ],
    [without('gift'), 'paid gifts that are not in the book'],
    [without('deposit'), 'deposits that are posted and not in the book'],
    [`update finance.deposit set status = 'open' where mosque_id = $1`, 'still open'],
  ])('a book that does not add up: %s', async (fault, says) => {
    await damage(fault, [IDS.a1]);
    await backUp();
    await loseNorth();
    await expect(restore()).rejects.toThrow(says);
    expect(await snapshot(live, 'finance.journal', IDS.a1)).toEqual([]);
  });
  it('records whose writer no longer exists', async () => {
    await backUp();
    await loseNorth();
    await damage('delete from identity.person where id = $1', [people.approver]);
    const damaged = await everything(live, IDS.a1);
    await expect(restore()).rejects.toThrow(/points at a missing row of identity.person/);
    expect(await everything(live, IDS.a1)).toEqual(damaged);
  });
});

it('settles a whole database that came back from a backup', async () => {
  await insertGrant(live.admin, people.author, 'timetable_editor', siteOf('a1'));
  await insertSession(live.admin, people.author, 'old-session');
  await live.admin.query(
    `insert into ops.outbox (org_id, mosque_id, topic, payload, created_at) values ($1,$2,'draft.submitted','{}',now())`,
    [IDS.orgA, IDS.a1],
  );
  await live.admin.query(`insert into jobs.job (name, data) values ('site-event', '{}')`);
  await damage(
    `update finance.campaign set opens_at = now(), closes_at = now() + interval '1 day'`,
  );
  expect(await settleAfterRestore(live.adminUrl)).toEqual({
    sessionsEnded: 1,
    eventsHeld: [{ site: 'example-north', topic: 'draft.submitted', events: 1 }],
    jobsRemoved: 1,
    accessToCheck: [{ place: 'example-north', people: 1 }],
    campaignsStopped: [
      { site: 'example-central', campaigns: 1 },
      { site: 'example-north', campaigns: 1 },
      { site: 'example-west', campaigns: 1 },
    ],
  });
  const { rows } = await live.admin.query(
    `select (select count(*) from identity.session where revoked_at is null)::int as open,
            (select count(*) from ops.outbox where dispatched_at is null)::int as waiting,
            (select count(*) from finance.campaign where stopped_at is null)::int as campaigns,
            (select count(*) from finance.recipient where ended_at is null)::int as accounts`,
  );
  expect(rows).toEqual([{ open: 0, waiting: 0, campaigns: 0, accounts: 0 }]);
});
