import pg from 'pg';

/**
 * What a restore does with each table that belongs to a mosque.
 *   history  never changes: missing rows come back, altered rows are put right
 *   record   may change later: missing rows come back, a different live row stays
 *   rebuild  made again from approved records, never copied
 *   never    access, queued work and saved answers do not come back
 */
type Rule = 'history' | 'record' | 'rebuild' | 'never';
export const RESTORE_RULES: Readonly<Record<string, Rule>> = {
  // First, because the rest leaves out what this list names.
  'ops.erased': 'history',
  'registry.module_state': 'record',
  // Bringing access back could undo a removal. Invite the people again.
  'registry.role_grant': 'never',
  'registry.invitation': 'never',
  'worship.draft': 'record',
  'worship.day_revision': 'history',
  'worship.slot': 'history',
  'worship.day_head': 'rebuild',
  'content.notice': 'record',
  'content.notice_text': 'record',
  'content.event': 'record',
  'content.occurrence': 'record',
  'participation.registration': 'record',
  'participation.shift': 'record',
  'participation.helper': 'record',
  'facilities.room': 'record',
  'facilities.closure': 'record',
  'facilities.reservation': 'record',
  'facilities.item': 'record',
  'facilities.loan': 'record',
  'facilities.issue': 'record',
  'facilities.slot': 'record',
  'facilities.appointment': 'record',
  'education.course': 'record',
  'education.lesson': 'record',
  'education.child': 'record',
  'education.enrolment': 'record',
  'education.attendance': 'record',
  'education.note': 'record',
  // The same reason as for grants: a link that was ended must not open again.
  'education.teaching': 'never',
  'education.guardian_link': 'never',
  'education.introduction': 'never',
  'care.service': 'record',
  'care.request': 'record',
  'care.contact': 'record',
  'care.entry': 'record',
  'care.decision': 'record',
  'care.review': 'record',
  // Who had a case, because they may never review it. Each one comes back ended.
  'care.assignment': 'record',
  'finance.recipient': 'record',
  'finance.fund': 'record',
  'finance.campaign': 'record',
  'finance.gift': 'record',
  'finance.declaration': 'record',
  'finance.event': 'record',
  'finance.journal': 'history',
  'finance.line': 'history',
  'finance.deposit': 'record',
  'finance.deposit_item': 'record',
  'finance.claim': 'record',
  'finance.claim_item': 'record',
  'finance.entry': 'record',
  'finance.entry_part': 'record',
  'finance.statement': 'record',
  'finance.statement_line': 'record',
  'finance.open_item': 'record',
  'pub.site': 'record',
  'pub.day': 'rebuild',
  'pub.notice': 'rebuild',
  'pub.occurrence': 'rebuild',
  'ops.audit': 'history',
  // The record of messages already sent stops them from being sent again.
  'ops.delivery': 'record',
  // An old event would send its message a second time.
  'ops.outbox': 'never',
  'ops.idempotency_key': 'never',
};

export interface TableReport {
  table: string;
  rule: Rule;
  inBackup: number;
  /** Rows that came back. */
  restored: number;
  /** History that had been altered and was put right. */
  repaired: number;
  /** Different from the backup and left as they are. */
  changedSince: number;
  /** Left out because a newer record has taken their place. */
  replacedSince: number;
  /** Left out because they were erased on purpose. */
  keptErased: number;
}
export interface RestoreReport {
  site: string;
  applied: boolean;
  tables: TableReport[];
}

/** Erasing the record on the right erases these as well. */
const PART_OF: Readonly<Record<string, readonly [table: string, column: string]>> = {
  'education.enrolment': ['education.child', 'child_id'],
  'education.attendance': ['education.child', 'child_id'],
  'education.note': ['education.child', 'child_id'],
  'care.contact': ['care.request', 'request_id'],
  'care.assignment': ['care.request', 'request_id'],
  'care.entry': ['care.request', 'request_id'],
  'care.decision': ['care.request', 'request_id'],
  'care.review': ['care.request', 'request_id'],
};

/**
 * Access that comes back has ended, or a restore could undo its removal. For the same reason a
 * campaign comes back stopped, and a payment account needs its two people again.
 */
const ENDED: Readonly<Record<string, readonly [column: string, which: string]>> = {
  'care.assignment': ['ended_at', 'true'],
  'finance.recipient': ['ended_at', `result = 'approved'`],
  'finance.campaign': ['stopped_at', `result = 'approved'`],
};

const id = pg.escapeIdentifier;
const nameOf = (table: string) => table.split('.').map(id).join('.');
const BATCH = 1000;

/**
 * Bring one mosque's lost records back from an isolated copy of an older backup. Both addresses
 * need an administrator, because ordinary roles cannot write history. Everything happens in one
 * transaction: any doubt undoes all of it. Without `apply` it is undone at the end as well, so the
 * report shows exactly what would happen.
 */
export async function restoreSite(o: {
  copyUrl: string;
  liveUrl: string;
  slug: string;
  apply: boolean;
}): Promise<RestoreReport> {
  const copy = new pg.Client({ connectionString: o.copyUrl });
  const live = new pg.Client({ connectionString: o.liveUrl });
  await Promise.all([copy.connect(), live.connect()]);
  try {
    await requireTwoAlikeDatabases(copy, live);
    // The worker writes the book also while a mosque is suspended, so it has to wait. The lock comes
    // before the first look at the records, and ends with this connection.
    await live.query(
      `select pg_advisory_lock(hashtextextended('book:' || id, 0)) from registry.mosque where slug = $1`,
      [o.slug],
    );
    await copy.query('begin isolation level repeatable read read only');
    await live.query('begin isolation level repeatable read');
    const site = await holdSite(live, o.slug);
    await requireRuleForEveryTable(live);
    const before = await othersFingerprint(live, site);

    // History is protected by triggers that refuse any change. Only an administrator can pause
    // them, and only for this transaction. Links between tables are checked by hand below.
    await live.query("set local session_replication_role = 'replica'");
    const tables: TableReport[] = [];
    // A record from before a stricter rule comes back as it was. No other mosque can write to those
    // tables until this ends, so it happens only where the backup holds such a record.
    const stricter = await rulesWithExceptions(copy);
    for (const { at, name } of stricter)
      await live.query(`alter table ${at} drop constraint ${name}`);
    for (const [table, rule] of Object.entries(RESTORE_RULES))
      if (rule === 'history' || rule === 'record')
        tables.push(await bringBack(copy, live, site, table, rule));
    for (const { at, name, rule } of stricter)
      await live.query(`alter table ${at} add constraint ${name} ${rule}`);
    await requireRoom(live, site);
    tables.push(...(await rebuild(live, site)));
    await recount(live, site);
    await live.query("set local session_replication_role = 'origin'");

    await requireSoundLinks(live, site);
    await requireSoundBook(live, site);
    if ((await othersFingerprint(live, site)) !== before)
      throw new Error('Another mosque would have changed. Nothing was restored.');
    await live.query(
      `insert into ops.audit (org_id, mosque_id, action, subject, detail, at)
       select org_id, id, 'site.restored', id::text, $2, now() from registry.mosque where id = $1`,
      [site, { restored: sum(tables, 'restored'), repaired: sum(tables, 'repaired') }],
    );
    await live.query(o.apply ? 'commit' : 'rollback');
    return { site, applied: o.apply, tables };
  } finally {
    // Ending a connection undoes whatever was not committed.
    await Promise.all([copy.end(), live.end()]);
  }
}

/** Checks that hold for new records only, because an older one breaks them. */
const rulesWithExceptions = async (db: pg.Client) =>
  (
    await db.query<{ at: string; name: string; rule: string }>(
      `select conrelid::regclass::text as at, quote_ident(conname) as name, pg_get_constraintdef(oid) as rule
         from pg_constraint where contype = 'c' and conrelid <> 0 and not convalidated`,
    )
  ).rows;

const sum = (tables: TableReport[], key: 'restored' | 'repaired') =>
  tables.reduce((n, t) => n + t[key], 0);

async function requireTwoAlikeDatabases(copy: pg.Client, live: pg.Client) {
  const about = async (db: pg.Client) => {
    const { rows } = await db.query<{ here: string; version: string; free: boolean }>(
      // A copy made from a disk snapshot has the same identity as its source, so compare the moment
      // each server started instead.
      `select pg_postmaster_start_time()::text || '/' ||
              (select oid from pg_database where datname = current_database()) as here,
              (select string_agg(hash, ',' order by id) from app.__drizzle_migrations) as version,
              (select rolsuper or rolbypassrls from pg_roles where rolname = current_user) as free`,
    );
    return rows[0];
  };
  const [a, b] = [await about(copy), await about(live)];
  if (!a?.free || !b?.free) throw new Error('Use the administrator address for both databases.');
  if (a.here === b.here) throw new Error('The copy and the live database are the same one.');
  if (a.version !== b.version)
    throw new Error('The copy has a different schema version. Run the migrations on it first.');
}

/** Hold the mosque, so its staff cannot write until this ends. Other mosques carry on. */
async function holdSite(live: pg.Client, slug: string): Promise<string> {
  const { rows } = await live.query<{ id: string }>(
    'select id from registry.mosque where slug = $1 for update',
    [slug],
  );
  if (!rows[0]) throw new Error(`The live database has no mosque called "${slug}".`);
  return rows[0].id;
}

async function siteTables(db: pg.Client): Promise<string[]> {
  const { rows } = await db.query<{ name: string }>(
    `select c.table_schema || '.' || c.table_name as name
       from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
      where c.column_name = 'mosque_id' and t.table_type = 'BASE TABLE' and c.table_schema <> 'jobs'
      order by 1`,
  );
  return rows.map((r) => r.name);
}
async function requireRuleForEveryTable(live: pg.Client) {
  const missing = (await siteTables(live)).filter((t) => !(t in RESTORE_RULES));
  if (missing.length) throw new Error(`No restore rule for: ${missing.join(', ')}.`);
}

/** One value that changes if any row of any other mosque changes. */
async function othersFingerprint(live: pg.Client, site: string): Promise<string> {
  const parts: string[] = [];
  for (const table of await siteTables(live)) {
    const { rows } = await live.query<{ print: string }>(
      `select count(*) || ':' || coalesce(md5(string_agg(md5(t::text), '' order by md5(t::text))), '') as print
         from ${nameOf(table)} t where mosque_id is distinct from $1`,
      [site],
    );
    parts.push(`${table}=${rows[0]?.print ?? ''}`);
  }
  return parts.join('\n');
}

async function keyOf(db: pg.Client, table: string): Promise<string[]> {
  const { rows } = await db.query<{ name: string }>(
    `select a.attname as name from pg_index i
       join lateral unnest(i.indkey) with ordinality k(n, place) on true
       join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.n
      where i.indrelid = $1::regclass and i.indisprimary order by k.place`,
    [table],
  );
  return rows.map((r) => r.name);
}

/** The columns that hold what was written. The database works the generated ones out again. */
async function writtenColumns(db: pg.Client, table: string): Promise<string> {
  const { rows } = await db.query<{ name: string }>(
    `select attname as name from pg_attribute
      where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''
      order by attnum`,
    [table],
  );
  return rows.map((r) => id(r.name)).join(', ');
}

async function bringBack(
  copy: pg.Client,
  live: pg.Client,
  site: string,
  table: string,
  rule: 'history' | 'record',
): Promise<TableReport> {
  const name = nameOf(table);
  const key = (await keyOf(live, table)).map(id);
  const same = key.map((k) => `t.${k} = b.${k}`).join(' and ');
  await live.query(`create temp table backup on commit drop as select * from ${name} limit 0`);
  let after: string | null = null;
  for (;;) {
    // Read in steps, in the order of the row's own address, so a large table stays manageable.
    const { rows }: pg.QueryResult<{ place: string; row: unknown }> = await copy.query(
      `select ctid::text as place, to_jsonb(t) as row from ${name} t
        where mosque_id = $1 and ctid > coalesce($2::tid, '(0,0)'::tid) order by ctid limit ${BATCH}`,
      [site, after],
    );
    if (!rows.length) break;
    after = rows.at(-1)?.place ?? null;
    await live.query(
      `insert into backup select * from jsonb_populate_recordset(null::${name}, $1::jsonb)`,
      [JSON.stringify(rows.map((r) => r.row))],
    );
  }
  const one = async (text: string, values: unknown[] = []) =>
    Number((await live.query<{ n: string }>(text, values)).rows[0]?.n ?? 0);
  const whole = PART_OF[table];
  const withWhole = whole ? `e.record = '${whole[0]}/' || b.${whole[1]} or` : '';
  const wasErased = `exists (select from ops.erased e where e.mosque_id = $1
    and (${withWhole} e.record = ${pg.escapeLiteral(`${table}/`)} || concat_ws('/', ${key
      .filter((k) => key.length === 1 || k !== '"mosque_id"')
      .map((k) => `b.${k}`)
      .join(', ')})))`;

  const inBackup = await one('select count(*) as n from backup');
  const keptErased = await one(
    `with gone as (delete from backup b where ${wasErased} returning 1) select count(*) as n from gone`,
    [site],
  );
  const changed = await one(
    `select count(*) as n from backup b join ${name} t on ${same} where to_jsonb(t) <> to_jsonb(b)`,
  );
  if (rule === 'history' && changed)
    await live.query(
      `delete from ${name} t using backup b where ${same} and to_jsonb(t) <> to_jsonb(b)`,
    );
  const end = ENDED[table];
  if (end)
    await live.query(
      `update backup set ${id(end[0])} = now() where ${id(end[0])} is null and ${end[1]}`,
    );
  const written = await writtenColumns(live, table);
  const added = await one(
    `with back as (insert into ${name} (${written}) select ${written} from backup
                   on conflict do nothing returning 1)
     select count(*) as n from back`,
  );
  const absent = await one(
    `select count(*) as n from backup b where not exists (select from ${name} t where ${same})`,
  );
  if (rule === 'history' && absent)
    throw new Error(
      `${table}: ${absent} rows of history could not come back. Nothing was restored.`,
    );
  await live.query('drop table backup');
  const repaired = rule === 'history' ? changed : 0;
  return {
    table,
    rule,
    inBackup,
    keptErased,
    restored: added - repaired,
    repaired,
    changedSince: rule === 'record' ? changed : 0,
    replacedSince: absent,
  };
}

/** Public copies and the "live revision" pointer always follow from the approved records. */
async function rebuild(live: pg.Client, site: string): Promise<TableReport[]> {
  const steps: [table: string, truth: string][] = [
    [
      'worship.day_head',
      `select distinct on (local_date) org_id, mosque_id, local_date, revision,
              case action when 'withdraw' then 'withdrawn' else 'live' end as status
         from worship.day_revision where mosque_id = $1 order by local_date, revision desc`,
    ],
    [
      'pub.day',
      `select r.org_id, r.mosque_id, r.local_date, r.revision, r.day, r.source_expires_at, r.published_at
         from worship.day_revision r join worship.day_head h using (mosque_id, local_date, revision)
        where r.mosque_id = $1`,
    ],
    [
      'pub.notice',
      `select t.org_id, t.mosque_id, n.id as notice_id, t.language, t.title, t.body, n.urgent,
              n.valid_from, n.valid_until, t.approved_at as published_at
         from content.notice n join content.notice_text t on t.notice_id = n.id
        where n.mosque_id = $1 and n.withdrawn_at is null and t.status = 'approved'`,
    ],
    [
      'pub.occurrence',
      // Bookings are removed after 90 days. From then on the total is all there is.
      `select o.org_id, o.mosque_id, o.id as occurrence_id, e.id as event_id, e.kind, e.audience, e.words,
              e.venue, e.access, o.local_date, o.starts_at, o.ends_at, o.cancelled_at is not null as cancelled,
              e.capacity, e.max_seats, e.offer_minutes,
              coalesce(r.taken, case when o.ends_at < now() - interval '90 days' then p.taken end, 0)::int as taken,
              coalesce(r.waiting, case when o.ends_at < now() - interval '90 days' then p.waiting end, 0)::int as waiting
         from content.occurrence o join content.event e on e.id = o.event_id
         left join pub.occurrence p on p.occurrence_id = o.id
         left join lateral (
           select sum(seats) filter (where status in ('offered','booked')) as taken,
                  sum(seats) filter (where status = 'waiting') as waiting
             from participation.registration where occurrence_id = o.id) r on true
        where o.mosque_id = $1`,
    ],
  ];
  const reports: TableReport[] = [];
  for (const [table, truth] of steps) {
    const name = nameOf(table);
    const key = (await keyOf(live, table)).map(id);
    const same = key.map((k) => `t.${k} = b.${k}`).join(' and ');
    await live.query(`create temp table truth on commit drop as ${truth}`, [site]);
    const { rows: columns } = await live.query<{ name: string }>(
      `select attname as name from pg_attribute where attrelid = 'pg_temp.truth'::regclass and attnum > 0`,
    );
    const list = columns.map((c) => id(c.name)).join(', ');
    const count = async (text: string, values: unknown[] = []) =>
      (await live.query(text, values)).rowCount ?? 0;
    const wrong = await count(
      `delete from ${name} t using truth b where ${same}
          and row(${columns.map((c) => `t.${id(c.name)}`).join(', ')})
              is distinct from row(${columns.map((c) => `b.${id(c.name)}`).join(', ')})`,
    );
    // An empty day head only means that staff opened the day once. It is not a public copy.
    const surplus = await count(
      `delete from ${name} t where mosque_id = $1 ${table === 'worship.day_head' ? "and status <> 'empty'" : ''}
          and not exists (select from truth b where ${same})`,
      [site],
    );
    const added = await count(
      `insert into ${name} (${list}) select ${list} from truth on conflict do nothing`,
    );
    await live.query('drop table truth');
    reports.push({
      table,
      rule: 'rebuild',
      inBackup: 0,
      keptErased: 0,
      restored: added - wrong,
      repaired: wrong + surplus,
      changedSince: 0,
      replacedSince: 0,
    });
  }
  return reports;
}

/**
 * A place that was free after the loss may have gone to someone else. Only a person can decide who
 * keeps it, so name the date and stop.
 */
async function requireRoom(live: pg.Client, site: string) {
  const { rows } = await live.query<{ what: string }>(
    `select e.words->'en'->>'title' || ' on ' || o.local_date as what
       from content.occurrence o join content.event e on e.id = o.event_id
       join participation.registration r on r.occurrence_id = o.id and r.status in ('offered','booked')
      where o.mosque_id = $1 group by o.id, e.id having sum(r.seats) > e.capacity
     union all
     select s.role || ' at ' || s.starts_at
       from participation.shift s join participation.helper h on h.shift_id = s.id and h.status = 'confirmed'
      where s.mosque_id = $1 group by s.id having count(*) > s.people
     order by 1`,
    [site],
  );
  if (rows.length)
    throw new Error(
      `More people than places: ${rows.map((r) => r.what).join('; ')}. Agree with the mosque which newer booking to cancel, then run this again. Nothing was restored.`,
    );
}

/** Totals and switches that triggers normally keep. */
async function recount(live: pg.Client, site: string) {
  await live.query(
    `update participation.shift s set confirmed = n.confirmed
       from (select x.id, count(h.id)::int as confirmed from participation.shift x
               left join participation.helper h on h.shift_id = x.id and h.status = 'confirmed'
              where x.mosque_id = $1 and x.ends_at > now() - interval '90 days' group by x.id) n
      where s.id = n.id and s.confirmed <> n.confirmed`,
    [site],
  );
  await live.query(
    `update facilities.slot s set taken = not s.taken
      where s.mosque_id = $1 and s.ends_at > now() - interval '90 days' and s.taken <> exists (
        select from facilities.appointment a where a.slot_id = s.id and a.status = 'booked')`,
    [site],
  );
  // Nobody has a case that came back until the lead gives it to somebody.
  await live.query(
    `update care.request r set stage = 'waiting', spoke_at = null where r.mosque_id = $1 and r.stage = 'working'
        and not exists (select from care.assignment a where a.request_id = r.id and a.ended_at is null)`,
    [site],
  );
  // How much of each gift went back, from the book itself.
  await live.query(
    `update finance.gift g set returned_pence = n.back
       from (select x.id, greatest(0, least(x.pence, -coalesce(sum(l.pence) filter (
                      where j.kind <> 'gift' and l.account = 'provider'), 0)))::int as back
               from finance.gift x left join finance.journal j on j.gift_id = x.id
               left join finance.line l on l.journal_id = j.id
              where x.mosque_id = $1 and x.status = 'paid' group by x.id) n
      where g.id = n.id and g.returned_pence <> n.back`,
    [site],
  );
  await live.query(
    `update pub.site set services = array(
       select module from registry.module_state where mosque_id = $1 and enabled order by 1)
      where mosque_id = $1`,
    [site],
  );
}

/** Links were not checked while the protections were paused, so check each one now. */
async function requireSoundLinks(live: pg.Client, site: string) {
  const { rows } = await live.query<{ child: string; parent: string; on: string; set: string }>(
    `select format('%I.%I', cn.nspname, c.relname) as child, format('%I.%I', pn.nspname, p.relname) as parent,
            string_agg(format('c.%I = p.%I', ca.attname, pa.attname), ' and ' order by k.place) as on,
            string_agg(format('c.%I is not null', ca.attname), ' and ' order by k.place) as set
       from pg_constraint f
       join pg_class c on c.oid = f.conrelid join pg_namespace cn on cn.oid = c.relnamespace
       join pg_class p on p.oid = f.confrelid join pg_namespace pn on pn.oid = p.relnamespace
       join lateral unnest(f.conkey, f.confkey) with ordinality k(cc, pc, place) on true
       join pg_attribute ca on ca.attrelid = c.oid and ca.attnum = k.cc
       join pg_attribute pa on pa.attrelid = p.oid and pa.attnum = k.pc
      where f.contype = 'f' and cn.nspname || '.' || c.relname = any($1)
      group by f.oid, 1, 2`,
    [Object.keys(RESTORE_RULES)],
  );
  for (const link of rows) {
    const { rowCount } = await live.query(
      `select from ${link.child} c where c.mosque_id = $1 and ${link.set}
          and not exists (select from ${link.parent} p where ${link.on}) limit 1`,
      [site],
    );
    if (rowCount)
      throw new Error(
        `A row of ${link.child} points at a missing row of ${link.parent}. Nothing was restored.`,
      );
  }
}

/** The rules of the book were paused as well, so ask each question again. */
async function requireSoundBook(live: pg.Client, site: string) {
  const { rows } = await live.query<{ problem: string; n: number }>(
    `select problem, count(*)::int as n from (
       select 'entries that do not balance' as problem from finance.journal j
         left join lateral (select l.fund_id, sum(l.pence) as pence, count(*) as lines
           from finance.line l where l.journal_id = j.id group by 1) f on true
        where j.mosque_id = $1 group by j.id
       having coalesce(sum(f.lines), 0) < 2 or bool_or(f.pence <> 0)
       union all
       select 'gifts that are paid in the book and not in their own record' from finance.journal j
         join finance.gift g on g.id = j.gift_id
        where j.mosque_id = $1 and (g.status <> 'paid' or (j.kind = 'gift' and j.source <> 'payment:' || g.payment_ref))
       union all
       select 'paid gifts that are not in the book' from finance.gift g
        where g.mosque_id = $1 and g.status = 'paid' and not exists (
          select from finance.journal j where j.gift_id = g.id and j.kind = 'gift')
       union all
       select 'deposits that are posted and not in the book' from finance.deposit d
        where d.mosque_id = $1 and d.status = 'posted' and not exists (
          select from finance.journal j where j.mosque_id = $1 and j.source = 'deposit:' || d.id)
       union all
       select 'deposits that are in the book and still open' from finance.journal j
        where j.mosque_id = $1 and j.kind = 'deposit' and not exists (
          select from finance.deposit d where 'deposit:' || d.id = j.source and d.status <> 'open')
     ) found group by 1 order by 1`,
    [site],
  );
  if (rows.length)
    throw new Error(
      `The book would be wrong: ${rows.map((r) => `${String(r.n)} ${r.problem}`).join('; ')}. Nothing was restored.`,
    );
}

/**
 * Run once after a whole database came back from a backup, before the worker starts. The backup is
 * older than the failure, so it can hold access that was removed since, and work that was done.
 */
export async function settleAfterRestore(adminUrl: string) {
  const db = new pg.Client({ connectionString: adminUrl });
  await db.connect();
  try {
    await db.query('begin');
    const count = async (text: string) => (await db.query(text)).rowCount ?? 0;
    const sessionsEnded = await count(
      'update identity.session set revoked_at = now(), id_token = null where revoked_at is null',
    );
    await db.query('delete from identity.login_attempt');
    const { rows: eventsHeld } = await db.query<{ site: string; topic: string; events: number }>(
      `with held as (update ops.outbox set dispatched_at = now() where dispatched_at is null returning *)
       select m.slug as site, h.topic, count(*)::int as events
         from held h join registry.mosque m on m.id = h.mosque_id group by 1, 2 order by 1, 2`,
    );
    const jobsRemoved = await count(
      `delete from jobs.job where name = 'site-event' and state < 'completed'`,
    );
    const { rows: accessToCheck } = await db.query<{ place: string; people: number }>(
      `select coalesce(m.slug, o.name, 'the network') as place, count(distinct g.person_id)::int as people
         from registry.role_grant g left join registry.mosque m on m.id = g.mosque_id
         left join registry.organisation o on o.id = g.org_id
        where g.revoked_at is null and g.expires_at > now() group by 1 order by 1`,
    );
    // A stop or a new payment account from the lost minutes is lost too. Nobody gives until two
    // people have looked again. The rules let only staff end them, so this pauses the rules.
    await db.query("set local session_replication_role = 'replica'");
    await db.query(
      `update finance.recipient set ended_at = now() where result = 'approved' and ended_at is null`,
    );
    const { rows: campaignsStopped } = await db.query<{ site: string; campaigns: number }>(
      `with stopped as (update finance.campaign set stopped_at = now()
                         where result = 'approved' and stopped_at is null and closes_at > now()
                     returning mosque_id)
       select m.slug as site, count(*)::int as campaigns
         from stopped join registry.mosque m on m.id = stopped.mosque_id group by 1 order by 1`,
    );
    await db.query("set local session_replication_role = 'origin'");
    await db.query('commit');
    return {
      sessionsEnded,
      /** Not sent. Staff find the waiting drafts themselves when they sign in. */
      eventsHeld,
      jobsRemoved,
      /** Each place compares its list of people: a removal after the backup is lost with it. */
      accessToCheck,
      /** Each mosque checks its payment account and its campaigns again, with two people. */
      campaignsStopped,
    };
  } finally {
    await db.end();
  }
}
