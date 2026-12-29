import pg from 'pg';

/**
 * What can be erased when somebody asks for it. Each record must have come to its end first:
 * erasing a place that is still held would leave a wrong count, and nobody would be told.
 */
const ERASABLE: Readonly<Record<string, { ended: string; first: string; parts?: string[] }>> = {
  'education.child': {
    ended: 'left_at is not null',
    first: 'Let the child leave every class first.',
    parts: [
      'education.guardian_link',
      'education.enrolment',
      'education.attendance',
      'education.note',
    ],
  },
  'facilities.appointment': {
    ended: 'closed_at is not null or until < now()',
    first: 'Cancel the appointment first.',
  },
  'facilities.loan': {
    ended: 'returned_at is not null',
    first: 'Take the item back first.',
  },
  'participation.helper': {
    ended: `status not in ('asked','confirmed') or upper(during) < now()`,
    first: 'Take the person off the shift first.',
  },
  'participation.registration': {
    ended: 'closed_at is not null or until < now()',
    first: 'Cancel the booking first.',
  },
};

export interface EraseReport {
  record: string;
  applied: boolean;
  /** How many rows went, by table. */
  erased: Record<string, number>;
}

/**
 * Erase one record because a person asked for it, and remember its number so that a restore leaves
 * it out. It needs an administrator, because no ordinary role can delete a record early. Without
 * `apply` everything is undone, so the report shows exactly what would happen.
 */
export async function eraseRecord(o: {
  liveUrl: string;
  slug: string;
  /** Such as "education.child/<number>". */
  record: string;
  apply: boolean;
}): Promise<EraseReport> {
  const [table = '', id = ''] = o.record.split('/');
  const rule = Object.hasOwn(ERASABLE, table) ? ERASABLE[table] : undefined;
  if (!rule || !/^[0-9a-f-]{36}$/.test(id) || o.record !== `${table}/${id}`)
    throw new Error(`Name one record, as <table>/<number>. Tables: ${tables()}.`);
  const db = new pg.Client({ connectionString: o.liveUrl });
  await db.connect();
  try {
    await db.query('begin');
    const { rows } = await db.query<{ org: string; site: string; ended: boolean }>(
      `select r.org_id as org, r.mosque_id as site, (${rule.ended}) as ended
         from ${table} r join registry.mosque m on m.id = r.mosque_id
        where r.id = $1 and m.slug = $2 for update of r`,
      [id, o.slug],
    );
    const found = rows[0];
    if (!found) throw new Error(`"${o.slug}" has no such record. Nothing was erased.`);
    if (!found.ended) throw new Error(`${rule.first} Nothing was erased.`);

    const erased: Record<string, number> = {};
    for (const part of rule.parts ?? []) {
      const { rows: n } = await db.query<{ n: number }>(
        `select count(*)::int as n from ${part} where child_id = $1`,
        [id],
      );
      erased[part] = n[0]?.n ?? 0;
    }
    // What belongs to the record goes with it.
    const gone = await db.query(`delete from ${table} where id = $1`, [id]);
    erased[table] = gone.rowCount ?? 0;
    await db.query(
      `insert into ops.erased (org_id, mosque_id, record, reason, erased_at)
       values ($1,$2,$3,'privacy_request',now()) on conflict do nothing`,
      [found.org, found.site, o.record],
    );
    await db.query(
      `insert into ops.audit (org_id, mosque_id, action, subject, detail, at)
       values ($1,$2,'record.erased',$3,'{}',now())`,
      [found.org, found.site, o.record],
    );
    await db.query(o.apply ? 'commit' : 'rollback');
    return { record: o.record, applied: o.apply, erased };
  } finally {
    // Ending the connection undoes whatever was not committed.
    await db.end();
  }
}
const tables = () => Object.keys(ERASABLE).join(', ');
