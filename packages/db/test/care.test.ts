import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  Database,
  restoreSite,
  sha256,
  WorkerDatabase,
  type HelpTx,
  type SiteTx,
} from '../src/index.js';
import {
  assignment,
  contact,
  decision,
  entry,
  request,
  review,
  service,
} from '../src/schema/care.js';
import {
  atSite,
  createTestDatabase,
  enableModule,
  IDS,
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
/** Monday, while somebody is at the phone. */
const NOW = new Date('2027-07-05T14:00:00+01:00');
const DAY = 86_400_000;
let now = NOW;
const id: Record<string, string> = {};
const ROLES = {
  lead: ['care_lead'],
  ali: ['caseworker'],
  bea: ['caseworker'],
  /** Holds both roles, as in a small mosque. */
  both: ['caseworker', 'care_reviewer'],
  rev: ['care_reviewer'],
  admin: ['site_admin'],
} as const;
type Who = keyof typeof ROLES;
const STAFF = Object.keys(ROLES) as Who[];

/** What the database said no to: its own name for the rule. */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => 'allowed',
    (e: Error & { cause?: { constraint?: string; code?: string } }) =>
      e.cause?.constraint ?? e.cause?.code ?? e.message,
  );
const cred = (who: Who) => ({ token: `${who} ${now.getTime()}`, host: 'staff' }) as const;
async function moveTo(time: Date) {
  now = time;
  await t.admin.query('delete from identity.session');
  for (const who of STAFF)
    await insertSession(t.admin, id[who] ?? '', cred(who).token, { at: now });
}
type Work<T> = (tx: SiteTx) => Promise<T>;
const lead = <T>(fn: Work<T>, who: Who = 'lead') =>
  db.withSite(cred(who), IDS.a1, 'care:triage', fn, 'care');
const work = <T>(who: Who, fn: Work<T>) => db.withSite(cred(who), IDS.a1, 'care:work', fn, 'care');
const judge = <T>(who: Who, fn: Work<T>) =>
  db.withSite(cred(who), IDS.a1, 'care:review', fn, 'care');
const help = <T>(ref: string, fn: (tx: HelpTx) => Promise<T>, site: string = IDS.a1) =>
  db.withHelp(site, sha256(ref), fn);
const here = (tx: { orgId: string; mosqueId: string }) => ({
  orgId: tx.orgId,
  mosqueId: tx.mosqueId,
});

type Row = typeof request.$inferInsert;
const asking = (tx: HelpTx, ref: string, over: Partial<Row> = {}): Row => ({
  ...here(tx),
  referenceHash: sha256(ref),
  callName: 'Amina',
  language: 'en',
  voice: 'either',
  safeDays: [2, 3],
  safeFrom: '10:00',
  safeTo: '12:00',
  byPhone: false,
  createdAt: tx.now,
  callBy: new Date(tx.now.getTime() + DAY),
  ...over,
});
let made = 0;
/** Somebody asks. Returns the reference and the number of the request. */
async function ask(over: Partial<Row> = {}, site: string = IDS.a1) {
  const ref = `REF ${String((made += 1))}`;
  const requestId = await help(
    ref,
    async (tx) => {
      const [row] = await tx.db
        .insert(request)
        .values(asking(tx, ref, over))
        .returning();
      const made = row?.id ?? '';
      await tx.db.insert(contact).values({ ...here(tx), requestId: made, phone: '020 7946 0123' });
      return made;
    },
    site,
  );
  return { ref, requestId };
}
const give = (requestId: string, who: Who) =>
  lead((tx) =>
    tx.db.insert(assignment).values({
      ...here(tx),
      requestId,
      personId: id[who] ?? '',
      assignedBy: tx.actor.personId,
      assignedAt: tx.now,
    }),
  );
const write = (
  who: Who,
  requestId: string,
  kind: 'spoke' | 'no_answer' | 'note' = 'spoke',
  as: typeof work = work,
  callBy: Date | null = null,
) =>
  as(who, (tx) =>
    tx.db.insert(entry).values({
      ...here(tx),
      requestId,
      kind,
      body: kind === 'note' ? 'Secret words' : null,
      writtenBy: tx.actor.personId,
      writtenAt: tx.now,
      callBy,
    }),
  );
const decide = (
  who: Who,
  requestId: string,
  outcome: 'helped' | 'not_possible' | 'not_reached' = 'not_possible',
  told = true,
) =>
  work(who, (tx) =>
    tx.db.insert(decision).values({
      ...here(tx),
      requestId,
      outcome,
      reason: 'Secret reason',
      told,
      decidedBy: tx.actor.personId,
      decidedAt: tx.now,
    }),
  );
const appeal = (ref: string, requestId: string) =>
  help(ref, (tx) =>
    tx.db.insert(review).values({
      ...here(tx),
      requestId,
      decisionId: sql`null`,
      byPhone: false,
      askedAt: tx.now,
    }),
  );
const take = (who: Who, requestId: string, person: string | null = id[who] ?? '') =>
  judge(who, (tx) =>
    tx.db
      .update(review)
      .set({ takenBy: person, takenAt: person ? tx.now : null })
      .where(eq(review.requestId, requestId)),
  ).then((r) => r.rowCount);
const settle = (who: Who, requestId: string, result: 'stands' | 'again') =>
  judge(who, (tx) =>
    tx.db
      .update(review)
      .set({
        result,
        reason: 'Secret review',
        told: result === 'stands' ? false : null,
        decidedAt: tx.now,
        callBy: result === 'again' ? new Date(tx.now.getTime() + 2 * DAY) : null,
      })
      .where(eq(review.requestId, requestId)),
  ).then((r) => r.rowCount);
/** Calls in vain on safe days, at a quarter past ten: Tuesday, Wednesday and the Tuesday after. */
const TRIES = ['2027-07-06', '2027-07-07', '2027-07-13'].map(
  (d) => new Date(`${d}T10:15:00+01:00`),
);
async function ringInVain(who: Who, requestId: string, at: Date[] = TRIES) {
  for (const time of at) {
    await moveTo(time);
    await write(who, requestId, 'no_answer');
  }
}
const giveBack = (who: Who, requestId: string) =>
  work(who, async (tx) => {
    await tx.db.execute(sql`select app.hold_case(${requestId}::uuid)`);
    return tx.db
      .update(assignment)
      .set({ endedAt: tx.now })
      .where(eq(assignment.requestId, requestId));
  }).then((r) => r.rowCount);
const withdraw = (ref: string) =>
  help(ref, (tx) => tx.db.update(request).set({ withdrawnAt: tx.now })).then((r) => r.rowCount);
/** The lead writes down that somebody called and asked for a review. */
const appealByPhone = (requestId: string, who: Who = 'lead') =>
  lead(
    (tx) =>
      tx.db.insert(review).values({
        ...here(tx),
        requestId,
        decisionId: sql`null`,
        byPhone: true,
        askedAt: tx.now,
      }),
    who,
  );
/** Gives somebody one more role at the first mosque. */
const alsoAs = (who: Who, role: 'care_lead' | 'care_reviewer' | 'caseworker') =>
  insertGrant(t.admin, id[who] ?? '', role, siteOf('a1'), new Date('2030-01-01'));
/** Hold the request while two changes line up behind it, so that their order is certain. */
async function lineUp(requestId: string, ...changes: (() => Promise<string>)[]) {
  const c = await t.admin.connect();
  const queued = async (n: number) =>
    expect
      .poll(async () => {
        const { rows } = await t.admin.query(
          `select 1 from pg_stat_activity where datname = $1 and wait_event_type = 'Lock'`,
          [t.name],
        );
        return rows.length;
      })
      .toBe(n);
  try {
    await c.query('begin');
    await c.query('select 1 from care.request where id = $1 for no key update', [requestId]);
    const results: Promise<string>[] = [];
    for (const change of changes) {
      results.push(change());
      await queued(results.length);
    }
    await c.query('commit');
    return await Promise.all(results);
  } finally {
    c.release();
  }
}
/** A case that Ali closed. */
async function closed() {
  const asked = await ask();
  await give(asked.requestId, 'ali');
  await write('ali', asked.requestId);
  await decide('ali', asked.requestId);
  return asked;
}
const stateOf = async (requestId: string) => {
  const { rows } = await t.admin.query<Record<string, unknown>>(
    `select stage, final, call_name, called_at, spoke_at, told, closed_at, call_by,
            (select count(*)::int from care.entry e where e.request_id = r.id) as notes,
            (select count(*)::int from care.decision d where d.request_id = r.id) as answers,
            (select count(*)::int from care.review v where v.request_id = r.id) as reviews,
            (select count(*)::int from care.contact c where c.request_id = r.id) as numbers,
            (select count(*)::int from care.assignment a where a.request_id = r.id and a.ended_at is null) as holders
       from care.request r where id = $1`,
    [requestId],
  );
  return rows[0];
};
/** Everything one person can read about private help, as counts. */
const seen = async (tx: { db: SiteTx['db'] }) => {
  const count = async (
    table: typeof request | typeof contact | typeof entry | typeof decision | typeof review,
  ) => (await tx.db.select({ one: sql`1` }).from(table)).length;
  return {
    requests: await count(request),
    numbers: await count(contact),
    notes: await count(entry),
    decisions: await count(decision),
    reviews: await count(review),
  };
};
const NOTHING = { requests: 0, numbers: 0, notes: 0, decisions: 0, reviews: 0 };
const ONE_CASE = { requests: 1, numbers: 1, notes: 1, decisions: 0, reviews: 0 };

beforeAll(async () => {
  t = await createTestDatabase();
  await insertNetwork(t.admin);
  for (const who of STAFF) id[who] = await insertPerson(t.admin, who, who);
  db = new Database({
    url: t.url('mosque_api'),
    publicUrl: t.url('mosque_public'),
    poolSize: 6,
    now: () => now,
  });
  worker = new WorkerDatabase({ url: t.url('mosque_worker'), now: () => now });
});
afterAll(async () => {
  await db.close();
  await worker.close();
  await t.drop();
});
beforeEach(async () => {
  now = NOW;
  await t.admin.query('delete from care.request');
  await t.admin.query('delete from registry.role_grant');
  await t.admin.query('delete from registry.module_state');
  for (const site of ['a1', 'a2'] as const) {
    for (const who of STAFF)
      for (const role of ROLES[who])
        await insertGrant(t.admin, id[who] ?? '', role, siteOf(site), new Date('2030-01-01'));
    await enableModule(t.admin, site, 'care', id.admin ?? '');
    const { orgId, mosqueId } = siteOf(site);
    await t.admin.query(
      `insert into care.service (org_id, mosque_id, phone, weekdays, opens, closes, reply_days, accepting, changed_by, changed_at)
       values ($1,$2,'020 7946 0000','{1,2,3,4,5}','10:00','16:00',1,true,$3,now())
       on conflict (mosque_id) do update set accepting = true`,
      [orgId, mosqueId, id.lead],
    );
  }
  await moveTo(NOW);
});

describe('W01 asking', () => {
  it('opens one request with its reference, and never its number', async () => {
    const mine = await ask();
    await ask({ callName: 'Somebody Else' });
    await help(mine.ref, async (tx) => {
      expect(await seen(tx)).toEqual({ ...NOTHING, requests: 1 });
      expect(await tx.db.select({ id: request.id }).from(request)).toEqual([
        { id: mine.requestId },
      ]);
    });
    expect(await help('REF made up', seen)).toEqual(NOTHING);
    expect(await help(mine.ref, seen, IDS.a2), 'at another mosque').toEqual(NOTHING);
  });

  it('cannot start in any other state, or pretend a lead wrote it', async () => {
    for (const [over, rule] of [
      [{ stage: 'closed', closedAt: NOW }, '23001'],
      [{ stage: 'working' }, '23001'],
      [{ calledAt: NOW }, '23001'],
      [{ spokeAt: NOW }, '23001'],
      [{ told: true }, '23001'],
      [{ byPhone: true }, '42501'],
      [{ createdAt: new Date(NOW.getTime() - DAY) }, '42501'],
      [{ referenceHash: sha256('somebody else') }, '42501'],
      [{ callName: null }, 'request_name'],
      [{ callName: 'x'.repeat(41) }, 'request_name_length'],
      [{ safeDays: [] }, 'request_days'],
      [{ safeDays: [8] }, 'request_days'],
      [{ safeFrom: '12:00' }, 'request_times'],
      [{ safeTo: '25:00' }, 'request_times'],
    ] satisfies [Partial<Row>, string][])
      expect(await refusal(ask(over)), JSON.stringify(over)).toBe(rule);
  });

  it('is closed until the mosque has a lead, a volunteer and somebody else to review', async () => {
    const without = async (sentence: string) => {
      await t.admin.query(sentence, [IDS.a1]);
      return refusal(ask());
    };
    const end = `update registry.role_grant set revoked_at = now() where mosque_id = $1 and revoked_at is null and`;
    expect(await refusal(ask())).toBe('allowed');
    // One person who does both can never review their own case.
    expect(await without(`${end} person_id = '${id.rev ?? ''}'`)).toBe('allowed');
    expect(
      await without(`${end} person_id in ('${id.ali ?? ''}','${id.bea ?? ''}')`),
      'only one person is left for both',
    ).toBe('42501');
    expect(await help('x', seen, IDS.a2)).toEqual(NOTHING);
    expect(await refusal(ask({}, IDS.a2)), 'the other mosque has its people').toBe('allowed');
  });

  it('is closed when the only volunteer is also the only lead, who cannot take a case', async () => {
    await alsoAs('lead', 'caseworker');
    expect(await refusal(ask())).toBe('allowed');
    await t.admin.query(
      `update registry.role_grant set revoked_at = now()
        where mosque_id = $1 and role = 'caseworker' and person_id <> $2`,
      [IDS.a1, id.lead],
    );
    expect(await refusal(ask())).toBe('42501');
    // A second lead could give the cases to the first one.
    await alsoAs('admin', 'care_lead');
    expect(await refusal(ask())).toBe('allowed');
  });

  it('is closed when the account of the only volunteer was closed', async () => {
    await t.admin.query(
      `update registry.role_grant set revoked_at = now()
        where mosque_id = $1 and role = 'caseworker' and person_id <> $2`,
      [IDS.a1, id.ali],
    );
    expect(await refusal(ask())).toBe('allowed');
    await t.admin.query('update identity.person set disabled_at = now() where id = $1', [id.ali]);
    try {
      expect(await refusal(ask())).toBe('42501');
    } finally {
      await t.admin.query('update identity.person set disabled_at = null where id = $1', [id.ali]);
    }
  });

  it.each([
    ['the lead', `role = 'care_lead'`],
    ['every volunteer', `role = 'caseworker'`],
    ['every reviewer', `role = 'care_reviewer'`],
  ])('is closed without %s, also when their time ran out', async (_who, which) => {
    await t.admin.query(
      `with gone as (delete from registry.role_grant where mosque_id = $2 and ${which} returning *)
       insert into registry.role_grant (person_id, level, org_id, mosque_id, role, reason, granted_by, expires_at)
       select person_id, level, org_id, mosque_id, role, reason, granted_by, $1 from gone`,
      [NOW, IDS.a1],
    );
    expect(await refusal(ask())).toBe('42501');
  });

  it('is closed when the lead closes the form, and the public page can tell', async () => {
    const open = () =>
      db.publicRead(async (tx) => {
        const { rows } = await tx.execute<{ open: boolean }>(
          sql`select accepting and app.help_staffed(mosque_id, ${NOW.toISOString()}::timestamptz) as open
                from care.service where mosque_id = ${IDS.a1}`,
        );
        return rows;
      });
    expect(await open()).toEqual([{ open: true }]);
    await lead((tx) =>
      tx.db.update(service).set({ accepting: false, changedBy: tx.actor.personId }),
    );
    expect(await refusal(ask())).toBe('42501');
    expect(await open()).toEqual([{ open: false }]);
  });

  it('shows visitors the hours only while the service is on, and nothing else ever', async () => {
    await ask();
    const count = (table: string) =>
      db.publicRead(
        async (tx) => (await tx.execute(sql.raw(`select 1 from ${table}`))).rows.length,
      );
    expect(await count('care.service')).toBe(2);
    for (const table of ['request', 'contact', 'assignment', 'entry', 'decision', 'review'])
      expect(await refusal(count(`care.${table}`)), table).toBe('42501');
    expect(
      await refusal(db.publicRead((tx) => tx.execute(sql`select changed_by from care.service`))),
    ).toBe('42501');
    await atSite(t.admin, 'a2', (c) =>
      c.query(`update registry.module_state set enabled = false where mosque_id = $1`, [IDS.a2]),
    );
    expect(await count('care.service')).toBe(1);
    expect(await refusal(ask({}, IDS.a2))).toBe('This service is not switched on for this mosque.');
  });

  it('stops at a hundred waiting forms, and a lead can still write one down', async () => {
    await t.admin.query(
      `insert into care.request (org_id, mosque_id, reference_hash, call_name, language, voice, safe_days, safe_from, safe_to, by_phone, created_at, call_by)
       select $1, $2, 'flood ' || n, 'Flood', 'en', 'either', '{1}', '10:00', '12:00', true, $3, $3::timestamptz + interval '1 day' from generate_series(1, 99) n`,
      [IDS.orgA, IDS.a1, NOW],
    );
    await t.admin.query('update care.request set by_phone = false');
    // What the lead writes down takes no place from the form.
    await lead((tx) => tx.db.insert(request).values(asking(tx, 'earlier', { byPhone: true })));
    const room = () =>
      help('x', (tx) =>
        tx.db.execute<{ room: boolean }>(sql`select app.help_room(${IDS.a1})`),
      ).then(({ rows }) => Object.values(rows[0] ?? {}));
    expect(await room()).toEqual([true]);
    expect(await refusal(ask())).toBe('allowed');
    expect(await room(), 'the page can tell before somebody fills it in').toEqual([false]);
    expect(await refusal(ask())).toBe('request_queue_full');
    await lead(async (tx) => {
      const row = asking(tx, 'by phone', { byPhone: true });
      const [made] = await tx.db.insert(request).values(row).returning();
      await tx.db
        .insert(contact)
        .values({ ...here(tx), requestId: made?.id ?? '', phone: '020 7946 0555' });
      // The lead wrote the number down and still cannot read it back.
      expect(await tx.db.select().from(contact)).toEqual([]);
    });
  });

  it('cannot put a new number on a request, whoever tries', async () => {
    const mine = await ask();
    const add = (tx: HelpTx) =>
      tx.db.insert(contact).values({ ...here(tx), requestId: mine.requestId, phone: '1' });
    expect(await refusal(help(mine.ref, add))).toBe('contact_pkey');
    expect(await refusal(lead(add))).toBe('42501');
    expect(await refusal(help('REF made up', add))).toBe('42501');
  });
});

describe('W02 a case', () => {
  it('shows the lead that somebody waits, and no number, note or answer', async () => {
    const { requestId } = await closed();
    expect(await lead(seen)).toEqual({ ...NOTHING, requests: 1 });
    expect((await stateOf(requestId))?.stage).toBe('closed');
  });

  it('opens for nobody else, whatever they open it for', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    await write('ali', requestId);
    expect(await work('ali', seen)).toEqual(ONE_CASE);
    expect(await work('bea', seen), 'another volunteer').toEqual(NOTHING);
    expect(await judge('rev', seen), 'a reviewer without a review').toEqual(NOTHING);
    for (const permission of ['site:grants', 'site:audit', 'reports:read', 'site:read'] as const)
      expect(
        await db.withSite(cred('admin'), IDS.a1, permission, seen),
        `administrator with ${permission}`,
      ).toEqual(NOTHING);
    for (const permission of ['care:triage', 'care:work', 'care:review'] as const)
      expect(await refusal(db.withSite(cred('admin'), IDS.a1, permission, seen))).toContain(
        'You do not have access',
      );
    expect(
      await db.withSite(cred('lead'), IDS.a2, 'care:triage', seen, 'care'),
      'the same lead at another mosque',
    ).toEqual(NOTHING);
  });

  it('closes for the first volunteer when it goes to a second', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    await write('ali', requestId);
    expect(await refusal(give(requestId, 'ali'))).toBe('case_already_theirs');
    await give(requestId, 'bea');
    expect(await work('ali', seen)).toEqual(NOTHING);
    expect(await work('bea', seen)).toEqual(ONE_CASE);
    expect(await refusal(write('ali', requestId))).toBe('case_not_yours');
    expect(await refusal(decide('ali', requestId))).toBe('case_not_yours');
    expect(await stateOf(requestId)).toMatchObject({ stage: 'working', holders: 1 });
  });

  it('can be given back by the volunteer who knows the family, and then waits again', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    const back = (who: Who) =>
      work(who, (tx) =>
        tx.db
          .update(assignment)
          .set({ endedAt: tx.now })
          .where(eq(assignment.requestId, requestId)),
      ).then((r) => r.rowCount);
    expect(await back('bea')).toBe(0);
    expect(await back('ali')).toBe(1);
    expect(await work('ali', seen)).toEqual(NOTHING);
    expect(await stateOf(requestId)).toMatchObject({ stage: 'waiting', holders: 0, numbers: 1 });
  });

  it('cannot be taken without the lead, or by the lead', async () => {
    const { requestId } = await ask();
    const pretend = work('ali', (tx) =>
      tx.db.insert(assignment).values({
        ...here(tx),
        requestId,
        personId: tx.actor.personId,
        assignedBy: id.lead ?? '',
        assignedAt: tx.now,
      }),
    );
    expect(await refusal(pretend), 'in the name of the lead').toBe('42501');
    // With both roles, the promise that the lead does not see the number would be empty.
    await alsoAs('lead', 'caseworker');
    expect(await refusal(give(requestId, 'lead'))).toBe('case_to_oneself');
    expect(await stateOf(requestId)).toMatchObject({ stage: 'waiting', holders: 0 });
  });

  it('gives nobody a finished case, so its answer and the right to a review stay', async () => {
    const { ref, requestId } = await closed();
    expect(await refusal(give(requestId, 'bea'))).toBe('case_not_open');
    expect(await refusal(appeal(ref, requestId))).toBe('allowed');
  });

  it('keeps every call and note as it was written, under the writer’s own name', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    await write('ali', requestId, 'note');
    for (const change of [
      `update care.entry set body = 'x'`,
      'delete from care.entry',
      `update care.contact set phone = 'x'`,
      `update care.request set call_name = 'x'`,
      `update care.request set stage = 'closed'`,
      'delete from care.request',
    ])
      expect(await refusal(work('ali', (tx) => tx.db.execute(sql.raw(change)))), change).toBe(
        '42501',
      );
    expect(
      await refusal(
        work('ali', (tx) =>
          tx.db.insert(entry).values({
            ...here(tx),
            requestId,
            kind: 'note',
            body: 'Written for somebody else',
            writtenBy: id.bea ?? '',
            writtenAt: tx.now,
          }),
        ),
      ),
    ).toBe('case_not_yours');
  });

  it('remembers the last call, and a note is not a call', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    await write('ali', requestId, 'note');
    expect((await stateOf(requestId))?.called_at).toBeNull();
    await write('ali', requestId, 'no_answer');
    expect((await stateOf(requestId))?.called_at).toEqual(NOW);
  });

  it('keeps the promise after a call in vain, until the volunteer has spoken to them', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    const next = new Date(NOW.getTime() + 2 * DAY);
    await moveTo(new Date(NOW.getTime() + DAY));
    await write('ali', requestId, 'no_answer', work, next);
    expect(await stateOf(requestId)).toMatchObject({ call_by: next, spoke_at: null });
    for (const [kind, at] of [
      ['spoke', next],
      ['note', next],
      ['no_answer', now],
    ] as const)
      expect(await refusal(write('ali', requestId, kind, work, at)), kind).toBe('entry_again');
    await write('ali', requestId, 'spoke');
    expect(await stateOf(requestId)).toMatchObject({ call_by: next, spoke_at: now });
    // The next volunteer has not spoken to anybody, whoever gave the case on.
    await give(requestId, 'bea');
    expect((await stateOf(requestId))?.spoke_at).toBeNull();
    await write('bea', requestId, 'spoke');
    await giveBack('bea', requestId);
    expect(await stateOf(requestId)).toMatchObject({ stage: 'waiting', spoke_at: null });
  });

  it.each([
    ['gives the case away', (requestId: string) => give(requestId, 'bea')],
    [
      'takes it back for the person',
      (requestId: string) =>
        lead((tx) =>
          tx.db.update(request).set({ withdrawnAt: tx.now }).where(eq(request.id, requestId)),
        ),
    ],
  ])('does not lock up when a volunteer returns it while the lead %s', async (_what, change) => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    const got = await lineUp(
      requestId,
      () => refusal(change(requestId)),
      () => refusal(giveBack('ali', requestId)),
    );
    expect(got).toEqual(['allowed', 'allowed']);
    expect((await stateOf(requestId))?.stage).not.toBe('waiting');
  });

  it('gives one volunteer the case when two leads choose at once', async () => {
    const { requestId } = await ask();
    await Promise.all([give(requestId, 'ali'), give(requestId, 'bea')]);
    expect(await stateOf(requestId)).toMatchObject({ stage: 'working', holders: 1 });
    const counts = [await work('ali', seen), await work('bea', seen)].map((s) => s.numbers);
    expect(counts.sort()).toEqual([0, 1]);
  });

  it('refuses a note that waited while the case went to somebody else', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    let passOn: () => void = () => undefined;
    const held = new Promise<void>((done) => (passOn = done));
    let started: () => void = () => undefined;
    const holding = new Promise<void>((done) => (started = done));
    const moving = lead(async (tx) => {
      await tx.db.insert(assignment).values({
        ...here(tx),
        requestId,
        personId: id.bea ?? '',
        assignedBy: tx.actor.personId,
        assignedAt: tx.now,
      });
      started();
      await held;
    });
    await holding;
    const late = refusal(write('ali', requestId));
    await expect
      .poll(async () => {
        const { rows } = await t.admin.query(
          `select 1 from pg_stat_activity where datname = $1 and wait_event_type = 'Lock'`,
          [t.name],
        );
        return rows.length;
      })
      .toBeGreaterThan(0);
    passOn();
    await moving;
    expect(await late).toBe('case_not_yours');
  });
});

describe('W03 an answer, a review and the end', () => {
  it('needs a conversation, or calls in vain on three days', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    expect(await refusal(decide('ali', requestId))).toBe('decision_needs_talk');
    await ringInVain('ali', requestId, TRIES.slice(0, 2));
    await write('ali', requestId, 'note');
    expect(await refusal(decide('ali', requestId, 'not_reached'))).toBe('decision_needs_calls');
    await ringInVain('ali', requestId, TRIES.slice(2));
    expect(await refusal(decide('ali', requestId, 'helped'))).toBe('decision_needs_talk');
    expect(await refusal(decide('ali', requestId, 'not_reached', false))).toBe('allowed');
    expect(await stateOf(requestId)).toMatchObject({ stage: 'closed', told: false });
  });

  const tuesday = (clock: string) => new Date(`2027-07-06T${clock}:00+01:00`);
  it.each([
    ['one try on each day', TRIES, 3],
    ['three lines in one morning', [tuesday('10:15'), tuesday('10:16'), tuesday('11:45')], 1],
    ['the first moment of the safe time', [tuesday('10:00')], 1],
    ['a minute before it', [tuesday('09:59')], 0],
    ['a line written after it ended', [tuesday('12:20')], 1],
    ['a day that does not suit them', [new Date('2027-07-08T10:15:00+01:00')], 0],
  ])('counts %s', async (_what, at, tries) => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    await ringInVain('ali', requestId, at);
    const counted = (who: Who) =>
      work(who, (tx) => tx.db.execute(sql`select app.my_tries(${requestId}::uuid) as n`)).then(
        (r) => r.rows[0]?.n,
      );
    expect(await counted('ali')).toBe(tries);
    expect(await counted('bea'), 'who does not have the case').toBe(0);
  });

  it('counts nothing that an earlier volunteer did', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    await ringInVain('ali', requestId);
    await write('ali', requestId, 'spoke');
    await give(requestId, 'bea');
    expect(await refusal(decide('bea', requestId))).toBe('decision_needs_talk');
    expect(await refusal(decide('bea', requestId, 'not_reached'))).toBe('decision_needs_calls');
    // Neither when the case comes back to the one who rang.
    await give(requestId, 'ali');
    expect(await refusal(decide('ali', requestId))).toBe('decision_needs_talk');
    expect(await refusal(decide('ali', requestId, 'not_reached'))).toBe('decision_needs_calls');
  });

  it('has to reach the person, or three days have to pass in trying to tell them', async () => {
    const { requestId } = await ask();
    await give(requestId, 'ali');
    await write('ali', requestId, 'spoke');
    expect(await refusal(decide('ali', requestId, 'not_possible', false))).toBe(
      'decision_needs_telling',
    );
    await ringInVain('ali', requestId);
    expect(await refusal(decide('ali', requestId, 'not_possible', false))).toBe('allowed');
    expect((await stateOf(requestId))?.told).toBe(false);
    const heard = await closed();
    expect((await stateOf(heard.requestId))?.told).toBe(true);
  });

  it('closes the case for the volunteer who answered, and the answer cannot change', async () => {
    const { requestId } = await closed();
    expect(await work('ali', seen)).toEqual(NOTHING);
    expect(await stateOf(requestId)).toMatchObject({ stage: 'closed', holders: 0, final: false });
    expect(await refusal(decide('ali', requestId))).toBe('case_not_yours');
    for (const change of [`update care.decision set reason = 'x'`, 'delete from care.decision'])
      expect(await refusal(work('ali', (tx) => tx.db.execute(sql.raw(change)))), change).toBe(
        '42501',
      );
  });

  it('can be reviewed when the person asks, once, within 28 days', async () => {
    const open = await ask();
    expect(await refusal(appeal(open.ref, open.requestId)), 'no answer yet').toBe(
      'review_not_open',
    );
    const mine = await closed();
    expect(await refusal(appeal(open.ref, mine.requestId)), 'somebody else’s case').toBe('42501');
    now = new Date(NOW.getTime() + 28 * DAY);
    expect(await refusal(appeal(mine.ref, mine.requestId)), 'the last moment').toBe('allowed');
    expect(await refusal(appeal(mine.ref, mine.requestId)), 'twice').toBe('review_not_open');
    now = NOW;
    const late = await closed();
    now = new Date(NOW.getTime() + 28 * DAY + 1);
    expect(await refusal(appeal(late.ref, late.requestId))).toBe('review_too_late');
  });

  it('can be asked for by phone through the lead, who still reads nothing', async () => {
    const { requestId } = await closed();
    await appealByPhone(requestId);
    expect(await lead(seen)).toEqual({ ...NOTHING, requests: 1 });
    expect((await stateOf(requestId))?.told, 'open again').toBeNull();
  });

  it('is never taken by the one who wrote it down, or one person could open any case', async () => {
    const { requestId } = await closed();
    await alsoAs('lead', 'care_reviewer');
    await appealByPhone(requestId);
    expect(await refusal(take('lead', requestId))).toBe('reviewer_asked');
    expect(await refusal(take('rev', requestId, id.lead ?? '')), 'for them').toBe('reviewer_asked');
    const other = await closed();
    // Nobody can write it down in the name of somebody else, or hide who did.
    await lead((tx) =>
      tx.db.insert(review).values({
        ...here(tx),
        requestId: other.requestId,
        decisionId: sql`null`,
        byPhone: true,
        askedAt: tx.now,
        askedBy: id.rev ?? '',
      }),
    );
    expect(await refusal(take('lead', other.requestId))).toBe('reviewer_asked');
    expect(await take('rev', other.requestId)).toBe(1);
    // On the page the person asks for themselves, so a lead who also reviews can take it.
    const byWeb = await closed();
    await appeal(byWeb.ref, byWeb.requestId);
    expect(await take('lead', byWeb.requestId)).toBe(1);
  });

  it('is still not for those who had the case after a restore', async () => {
    const asked = await ask();
    await give(asked.requestId, 'both');
    await write('both', asked.requestId);
    const copy = await t.copy();
    try {
      await decide('both', asked.requestId);
      await t.admin.query('delete from care.request');
      const from = { copyUrl: copy.adminUrl, liveUrl: t.adminUrl, slug: 'example-north' };
      await restoreSite({ ...from, apply: true });
    } finally {
      await copy.drop();
    }
    // It waits again, and whoever had it reads nothing until the lead gives it once more.
    expect(await stateOf(asked.requestId)).toMatchObject({ stage: 'waiting', holders: 0 });
    expect(await work('both', seen)).toEqual(NOTHING);
    await give(asked.requestId, 'ali');
    await write('ali', asked.requestId);
    await decide('ali', asked.requestId);
    await appeal(asked.ref, asked.requestId);
    expect(await refusal(take('both', asked.requestId))).toBe('reviewer_had_case');
  });

  it('never goes to somebody who had the case, even for a moment', async () => {
    const asked = await ask();
    await give(asked.requestId, 'both');
    await give(asked.requestId, 'ali');
    await write('ali', asked.requestId);
    await decide('ali', asked.requestId);
    await appeal(asked.ref, asked.requestId);
    expect(await refusal(take('both', asked.requestId))).toBe('reviewer_had_case');
    expect(await refusal(take('rev', asked.requestId, id.both ?? '')), 'for them').toBe(
      'reviewer_had_case',
    );
    expect(await take('rev', asked.requestId)).toBe(1);
  });

  it('opens for the reviewer who took it, until it is finished', async () => {
    const { ref, requestId } = await closed();
    await appeal(ref, requestId);
    expect(await judge('rev', seen), 'before taking it').toEqual({ ...NOTHING, reviews: 1 });
    expect(await refusal(settle('rev', requestId, 'stands')), 'without taking it').not.toBe(
      'allowed',
    );
    const atOnce = judge('rev', (tx) =>
      tx.db
        .update(review)
        .set({
          takenBy: tx.actor.personId,
          takenAt: tx.now,
          result: 'stands',
          reason: 'x',
          decidedAt: tx.now,
        })
        .where(eq(review.requestId, requestId)),
    );
    expect(await refusal(atOnce), 'without reading it').toBe('review_not_yours');
    await take('rev', requestId);
    expect(await judge('rev', seen)).toEqual({ ...ONE_CASE, decisions: 1, reviews: 1 });
    expect(await judge('both', seen), 'another reviewer').toEqual({ ...NOTHING, reviews: 1 });
    expect(await refusal(give(requestId, 'bea')), 'under review').toBe('case_not_open');
    expect(await settle('rev', requestId, 'stands')).toBe(1);
    await moveTo(new Date(NOW.getTime() + 1));
    expect(await judge('rev', seen)).toEqual(NOTHING);
    expect(await stateOf(requestId)).toMatchObject({ stage: 'closed', final: true, told: false });
    expect(await refusal(appeal(ref, requestId)), 'the end').toBe('review_not_open');
    expect(await refusal(give(requestId, 'bea')), 'the end').toBe('case_not_open');
  });

  it('can be put down, or taken over when the first reviewer is away', async () => {
    const { ref, requestId } = await closed();
    await appeal(ref, requestId);
    await take('rev', requestId);
    expect(await take('rev', requestId, null)).toBe(1);
    expect(await judge('rev', seen)).toEqual({ ...NOTHING, reviews: 1 });
    await take('rev', requestId);
    expect(await take('both', requestId)).toBe(1);
    expect((await judge('rev', seen)).notes).toBe(0);
    expect((await judge('both', seen)).notes).toBe(1);
    expect(await refusal(write('rev', requestId, 'note', judge))).toBe('case_not_yours');
    // Deciding for somebody else, or as somebody else, is refused as well.
    expect(await refusal(settle('rev', requestId, 'again'))).not.toBe('allowed');
    expect(await settle('both', requestId, 'again')).toBe(1);
  });

  it('starts afresh after a review: a new promise, a new talk and a new right to ask', async () => {
    const { ref, requestId } = await closed();
    await appeal(ref, requestId);
    await take('both', requestId);
    // The reviewer rang them. That is not the conversation that the next volunteer owes.
    await write('both', requestId, 'spoke', judge);
    expect((await stateOf(requestId))?.spoke_at).toBeNull();
    await settle('both', requestId, 'again');
    expect(await stateOf(requestId)).toMatchObject({
      stage: 'waiting',
      called_at: null,
      spoke_at: null,
      told: null,
      call_by: new Date(NOW.getTime() + 2 * DAY),
    });
    await give(requestId, 'both');
    // They read why they have to look again.
    expect(await work('both', seen)).toMatchObject({ requests: 1, decisions: 1, reviews: 1 });
    expect(await refusal(decide('both', requestId)), 'the old talk does not count').toBe(
      'decision_needs_talk',
    );
    await write('both', requestId);
    await decide('both', requestId, 'helped');
    await appeal(ref, requestId);
    // The first reviewer answered it now, so somebody else has to look.
    expect(await refusal(take('both', requestId))).toBe('reviewer_had_case');
    expect(await take('rev', requestId)).toBe(1);
  });
});

describe('taking a request back', () => {
  it('erases the name, the number and every note at once and ends the case', async () => {
    const mine = await ask();
    const other = await ask();
    await give(mine.requestId, 'ali');
    await write('ali', mine.requestId, 'note');
    expect(await withdraw(mine.ref)).toBe(1);
    expect(await stateOf(mine.requestId)).toMatchObject({
      stage: 'withdrawn',
      call_name: null,
      numbers: 0,
      notes: 0,
      holders: 0,
    });
    expect(await work('ali', seen)).toEqual(NOTHING);
    expect(await stateOf(other.requestId)).toMatchObject({ stage: 'waiting', numbers: 1 });
    expect(await refusal(give(mine.requestId, 'ali'))).toBe('case_not_open');
  });

  it('works for a lead when the person calls, and not after an answer', async () => {
    const { requestId } = await ask();
    const byLead = (which: string) =>
      lead((tx) => tx.db.update(request).set({ withdrawnAt: tx.now }).where(eq(request.id, which)));
    expect(await refusal(byLead(requestId))).toBe('allowed');
    const done = await closed();
    expect(await refusal(byLead(done.requestId))).toBe('request_not_open');
    expect(await refusal(withdraw(done.ref))).toBe('request_not_open');
  });

  it.each(['the person', 'the lead'])('works during a review for %s', async (who) => {
    const mine = await closed();
    await appeal(mine.ref, mine.requestId);
    await take('rev', mine.requestId);
    expect(
      who === 'the person'
        ? await withdraw(mine.ref)
        : await lead((tx) => tx.db.update(request).set({ withdrawnAt: tx.now })).then(
            (r) => r.rowCount,
          ),
    ).toBe(1);
    expect(await stateOf(mine.requestId)).toMatchObject({
      stage: 'withdrawn',
      numbers: 0,
      notes: 0,
      answers: 0,
      reviews: 0,
    });
    expect(await judge('rev', seen)).toEqual(NOTHING);
  });

  it('is counted for whoever switches the service off, and nobody else', async () => {
    await ask();
    await closed();
    await withdraw((await ask()).ref);
    const mine = await closed();
    await appeal(mine.ref, mine.requestId);
    const open = (permission: 'site:modules' | 'site:grants') =>
      db
        .withSite(cred('admin'), IDS.a1, permission, (tx) =>
          tx.db.execute<{ n: number }>(sql`select app.open_cases() as n`),
        )
        .then((r) => r.rows[0]?.n);
    expect(await open('site:modules')).toBe(2);
    expect(await open('site:grants')).toBe(0);
  });

  it('stays taken back when the mosque is restored from an older backup', async () => {
    const mine = await ask();
    const kept = await closed();
    const copy = await t.copy();
    try {
      await withdraw(mine.ref);
      await t.admin.query('delete from care.request');
      await restoreSite({
        copyUrl: copy.adminUrl,
        liveUrl: t.adminUrl,
        slug: 'example-north',
        apply: true,
      });
      const { rows } = await t.admin.query<{ id: string; n: number }>(
        `select r.id, (select count(*)::int from care.contact) as n from care.request r`,
      );
      expect(rows).toEqual([{ id: kept.requestId, n: 1 }]);
    } finally {
      await copy.drop();
    }
  });
});

describe('the worker', () => {
  it('sees where a case stands, and never whose it is or what was said', async () => {
    const { requestId } = await closed();
    const site = { orgId: IDS.orgA, mosqueId: IDS.a1 };
    const read = (what: string) =>
      refusal(worker.withRound(site, (tx) => tx.db.execute(sql.raw(`select ${what}`))));
    expect(await read('stage, call_by, called_at, spoke_at from care.request')).toBe('allowed');
    // Enough to notice that everybody who may review had the case.
    expect(await read('request_id, asked_by, decided_at from care.review')).toBe('allowed');
    for (const what of [
      'call_name from care.request',
      'reference_hash from care.request',
      'safe_from from care.request',
      '1 from care.contact',
      '1 from care.entry',
      '1 from care.decision',
      'reason from care.review',
      'result from care.review',
      'taken_by from care.review',
      'told from care.review',
      'told from care.request',
    ])
      expect(await read(what), what).toBe('42501');
    expect((await stateOf(requestId))?.stage).toBe('closed');
  });

  it('erases a case with everything in it when its time has come, and none sooner', async () => {
    const old = await closed();
    const recent = await closed();
    const reviewed = await closed();
    await appeal(reviewed.ref, reviewed.requestId);
    const back = await ask();
    const backAgain = await ask();
    for (const { ref } of [back, backAgain])
      await help(ref, (tx) => tx.db.update(request).set({ withdrawnAt: tx.now }));
    const forgotten = await ask();
    const held = await ask();
    await give(held.requestId, 'bea');
    // The floor in the database uses its own clock, so age the rows instead of the clock.
    const age = async (column: string, days: number, which: { requestId: string }) => {
      const c = await t.admin.connect();
      try {
        await c.query("set session_replication_role = 'replica'");
        await c.query(
          `update care.request set created_at = '2020-01-01', ${column} = now() - $1 * interval '1 day' where id = $2`,
          [days, which.requestId],
        );
      } finally {
        await c.query("set session_replication_role = 'origin'");
        c.release();
      }
    };
    await age('closed_at', 366, old);
    await age('closed_at', 364, recent);
    await age('withdrawn_at', 29, back);
    await age('withdrawn_at', 27, backAgain);
    await age('call_by', 366, forgotten);
    await age('call_by', 366, held);
    await age('call_by', 366, reviewed);
    now = new Date();
    const removed = await worker.cleanUp();
    expect(removed.requests).toBe(3);
    const { rows } = await t.admin.query<{ id: string }>('select id from care.request');
    expect(rows.map((r) => r.id).sort()).toEqual(
      [recent, reviewed, backAgain, held].map((r) => r.requestId).sort(),
    );
    const { rows: parts } = await t.admin.query<{ n: number }>(
      'select count(*)::int as n from care.entry where request_id = $1',
      [old.requestId],
    );
    expect(parts).toEqual([{ n: 0 }]);
  });

  it('cannot erase sooner, even when its own clock is wrong', async () => {
    await closed();
    now = new Date('2099-01-01');
    expect((await worker.cleanUp()).requests).toBe(0);
  });
});
