import { randomUUID } from 'node:crypto';
import { claimDelivery, settleDelivery } from '@mosque/db';
import { insertPublishedDay, siteOf } from '@mosque/db/testing';
import { ordinaryInput } from '@mosque/domain/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IDS, startWorld, type World } from './harness.js';

const NOON = new Date('2027-07-05T11:00:00Z');
let w: World;
let author: string;
let approver: string;
beforeEach(async () => {
  w = await startWorld(NOON);
  author = await w.person('author', [['timetable_editor', 'a1']]);
  approver = await w.person('approver', [['timetable_approver', 'a1']]);
});
afterEach(() => w.stop());

const submitted = async (site: 'a1' | 'a2' | 'b1' = 'a1', by = author) =>
  w.event(site, 'draft.submitted', { draftIds: [await w.draft(site, by)] });

describe('handing events over', () => {
  it('makes one job that carries the event number and nothing else', async () => {
    const event = await submitted();
    expect(await w.worker.relay()).toBe(1);
    expect(await w.worker.relay()).toBe(0);
    expect(await w.jobs()).toEqual([{ id: event, data: { event }, state: 'created' }]);
  });
  it('makes no job and loses no event when the hand-over fails', async () => {
    await submitted();
    await expect(
      w.worker.database.relay(10, async (db, events) => {
        await w.worker.boss.insert(
          'site-event',
          events.map((e) => ({ id: e.id, data: { event: e.id } })),
          { db: { executeSql: (text, values) => run(db, text, values) } },
        );
        throw new Error('the process stopped here');
      }),
    ).rejects.toThrow('stopped here');
    expect(await w.jobs()).toEqual([]);
    expect(await w.worker.relay()).toBe(1);
    expect(await w.jobs()).toHaveLength(1);
  });
  it('gives each event to one of two workers', async () => {
    for (let i = 0; i < 6; i++)
      await w.event('a1', 'draft.submitted', { draftIds: [randomUUID()] });
    const other = w.make();
    await other.boss.start();
    const moved = await Promise.all([w.worker.relay(), other.relay(), w.worker.relay()]);
    expect(moved.reduce((a, b) => a + b, 0)).toBe(6);
    expect(await w.jobs()).toHaveLength(6);
    await other.boss.stop({ graceful: false });
    await other.database.close();
  });
  it('marks an event that nobody handles, without a job', async () => {
    await w.event('a1', 'day.changed', { date: '2027-07-09', revision: 8, status: 'live' });
    expect(await w.worker.relay()).toBe(1);
    expect(await w.jobs()).toEqual([]);
    expect(await w.worker.database.oldestWaiting()).toBe(0);
  });
});

describe('telling the second person', () => {
  it('writes to approvers of that site only, and never to the author', async () => {
    const both = await w.person('both', [
      ['timetable_editor', 'a1'],
      ['timetable_approver', 'a1'],
    ]);
    await w.person('elsewhere', [['timetable_approver', 'b1']]);
    await w.person('admin', [['site_admin', 'a1']]);
    await w.worker.handle({ event: await submitted('a1', both) });
    expect(w.outgoing.map((m) => m.to)).toEqual(['approver@example.org']);
    const [mail] = w.outgoing;
    expect(mail?.text).toContain('Example North Mosque');
    expect(mail?.text).toContain('Friday 9 July 2027');
    expect(mail?.text).toMatch(/http:\/\/staff\.localhost:3000\/sites\/[0-9a-f-]+\/drafts\//);
    // The subject and the first line can appear on a locked phone.
    expect(`${mail?.subject} ${mail?.text.split('\n')[0]}`).not.toMatch(/mosque|prayer|july/i);
  });
  it('sends once however often the job runs', async () => {
    const event = await submitted();
    await w.worker.handle({ event });
    await w.worker.handle({ event });
    await Promise.all([w.worker.handle({ event }), w.worker.handle({ event })]);
    expect(w.outgoing).toHaveLength(1);
    expect(await w.deliveries()).toMatchObject([{ status: 'sent', attempts: 1 }]);
  });
  it('stays silent when the draft was decided before the job ran', async () => {
    const event = await submitted();
    await w.t.admin.query(`update worship.draft set status = 'superseded'`);
    await w.worker.handle({ event });
    expect(w.outgoing).toEqual([]);
    expect(await w.deliveries()).toMatchObject([{ status: 'skipped', reason: 'already_decided' }]);
  });
  it.each([
    [
      'access was removed',
      `update registry.role_grant set revoked_at = now() where role = 'timetable_approver'`,
    ],
    [
      'the account was closed',
      `update identity.person set disabled_at = now() where subject = 'approver'`,
    ],
  ])('writes to nobody when %s after the draft was sent', async (_name, change) => {
    const event = await submitted();
    await w.worker.relay();
    await w.t.admin.query(change);
    await w.worker.handle({ event });
    expect(w.outgoing).toEqual([]);
  });
  it('writes to nobody whose access has run out', async () => {
    const event = await submitted();
    w.setNow(new Date(NOON.getTime() + 91 * 86_400_000));
    await w.worker.handle({ event });
    expect(w.outgoing).toEqual([]);
  });
  it('stops between two people when access ends half-way', async () => {
    await w.person('second', [['timetable_approver', 'a1']]);
    w.post.send = async () => {
      await w.t.admin.query(
        `update registry.role_grant set revoked_at = now() where role = 'timetable_approver'`,
      );
      return 'sent' as const;
    };
    await w.worker.handle({ event: await submitted() });
    expect(w.outgoing).toHaveLength(1);
    expect((await w.deliveries()).map((d) => d.reason)).toEqual([null, 'no_access']);
  });
  it('sends nothing for a suspended site and does not try again', async () => {
    const event = await submitted();
    await w.t.admin.query(`update registry.mosque set status = 'suspended' where id = $1`, [
      IDS.a1,
    ]);
    await expect(w.worker.handle({ event })).rejects.toMatchObject({ code: 'suspended' });
    expect(w.outgoing).toEqual([]);
  });
  it('tells the author when a draft is sent back', async () => {
    const draftId = await w.draft('a1', author);
    await w.worker.handle({ event: await w.event('a1', 'draft.rejected', { draftId }) });
    expect(w.outgoing.map((m) => m.to)).toEqual(['author@example.org']);
  });
});

describe('a crash or a failing mail server', () => {
  it('never sends again when the worker died after the message left', async () => {
    const event = await submitted();
    w.post.send = () => {
      throw new Error('the process stopped here');
    };
    await expect(w.worker.handle({ event })).rejects.toThrow();
    expect(await w.deliveries()).toMatchObject([{ status: 'sending' }]);
    w.post.send = () => 'sent';
    await w.worker.handle({ event });
    await w.worker.handle({ event });
    expect(w.outgoing).toHaveLength(1);
    expect(await w.deliveries()).toMatchObject([{ status: 'unknown', reason: 'interrupted' }]);
  });
  it('tries again after a failure that certainly sent nothing', async () => {
    const event = await submitted();
    w.post.send = () => 'temporary';
    await expect(w.worker.handle({ event })).rejects.toMatchObject({ name: 'TryAgain' });
    w.post.send = () => 'sent';
    await w.worker.handle({ event });
    expect(await w.deliveries()).toMatchObject([{ status: 'sent', attempts: 2 }]);
  });
  it.each(['refused', 'unknown'] as const)(
    'does not repeat a message that ended as %s',
    async (r) => {
      const event = await submitted();
      w.post.send = () => r;
      await w.worker.handle({ event });
      await w.worker.handle({ event });
      expect(w.outgoing).toHaveLength(1);
    },
  );
  it('still reaches the others when one address fails', async () => {
    await w.person('second', [['timetable_approver', 'a1']]);
    const event = await submitted();
    w.post.send = (m) => (m.to.startsWith('approver') ? 'temporary' : 'sent');
    await expect(w.worker.handle({ event })).rejects.toMatchObject({ waiting: 1 });
    w.post.send = () => 'sent';
    await w.worker.handle({ event });
    expect(w.outgoing.map((m) => m.to).sort()).toEqual([
      'approver@example.org',
      'approver@example.org',
      'second@example.org',
    ]);
  });
  it('lets a late success settle a message another worker had given up on', async () => {
    const site = siteOf('a1');
    const claim = { key: 'k', topic: 't', personId: approver };
    const db = w.worker.database;
    expect(await db.withRound(site, (tx) => claimDelivery(tx, claim, null))).toBe(true);
    expect(await db.withRound(site, (tx) => claimDelivery(tx, claim, null))).toBe(false);
    expect(await w.deliveries()).toMatchObject([{ status: 'unknown' }]);
    await db.withRound(site, (tx) => settleDelivery(tx, 'k', { status: 'sent', reason: null }));
    await db.withRound(site, (tx) => settleDelivery(tx, 'k', { status: 'failed', reason: 'x' }));
    expect(await w.deliveries()).toMatchObject([{ status: 'sent' }]);
  });
});

describe('a forged or broken job', () => {
  it('takes the site from the event, whatever the job says', async () => {
    const event = await submitted();
    for (const data of [
      { event, mosqueId: IDS.b1, orgId: IDS.orgB },
      { mosqueId: IDS.b1 },
      { event: 'not-a-number' },
      null,
      { event: randomUUID() },
    ])
      await w.worker.handle(data);
    expect(w.outgoing).toEqual([]);
  });
  it('sends nothing when an event at one site names a draft of another', async () => {
    const other = await w.person('central', [['timetable_editor', 'b1']]);
    await w.person('central-approver', [['timetable_approver', 'b1']]);
    const draftId = await w.draft('b1', other);
    await w.worker.handle({
      event: await w.event('a1', 'draft.submitted', { draftIds: [draftId] }),
    });
    await w.worker.handle({ event: await w.event('a1', 'draft.rejected', { draftId }) });
    expect(w.outgoing).toEqual([]);
  });
});

describe('what the worker may read', () => {
  const inJob = <T>(q: string) =>
    w.worker.database.withRound(
      siteOf('a1'),
      async (tx) => (await tx.db.execute(sql.raw(q))).rows as T[],
    );
  const refused = (q: string) =>
    inJob(q).then(
      () => 'allowed',
      (e: { cause?: { code?: string } }) => e.cause?.code,
    );

  it('sees people and drafts of its own site only', async () => {
    const central = await w.person('central', [['timetable_editor', 'b1']]);
    await w.draft('b1', central);
    await w.draft('a1', author);
    expect(await inJob('select id from identity.person')).toHaveLength(2);
    expect(await inJob('select id from worship.draft')).toHaveLength(1);
    expect(await inJob(`select id from registry.role_grant where mosque_id = '${IDS.b1}'`)).toEqual(
      [],
    );
  });
  it.each([
    ['the names of people', 'select display_name from identity.person'],
    ['times in a draft', 'select day from worship.draft'],
    ['a note or a reason', 'select note, rejection from worship.draft'],
    ['a session', 'select token_hash from identity.session'],
    ['an invitation', 'select email from registry.invitation'],
    ['a replayed answer', 'select response from ops.idempotency_key'],
  ])('cannot read %s', async (_name, q) => {
    expect(await refused(q)).toBe('42501');
  });
  it.each([
    'delete from ops.outbox',
    'delete from ops.delivery',
    'delete from ops.idempotency_key',
    'delete from identity.session',
    'delete from registry.invitation',
  ])('ordinary work removes nothing: %s', async (q) => {
    await submitted();
    await w.worker.database.withRound(siteOf('a1'), (tx) =>
      claimDelivery(tx, { key: 'k', topic: 't', personId: approver }, null),
    );
    const count = async () =>
      (
        await w.t.admin.query<{ n: string }>(
          `select (select count(*) from ops.outbox) + (select count(*) from ops.delivery) as n`,
        )
      ).rows[0]?.n;
    const before = await count();
    await refused(q);
    expect(await count()).toBe(before);
  });
  it('cannot rewrite a message that was sent', async () => {
    await w.worker.handle({ event: await submitted() });
    expect(await refused(`update ops.delivery set status = 'failed', reason = 'temporary'`)).toBe(
      '23001',
    );
  });
});

describe('the hourly round', () => {
  const people = () => ({ author, approver });
  const publish = async (from: number, to: number, site: 'a1' | 'a2' | 'b1' = 'a1') => {
    for (let d = from; d <= to; d++)
      await insertPublishedDay(
        w.t.admin,
        site,
        ordinaryInput(`2027-07-${String(d).padStart(2, '0')}`),
        people(),
      );
  };

  it('mentions a gap once when it comes within a week and once the day before', async () => {
    await publish(5, 8);
    await w.worker.round();
    await w.worker.round();
    expect(w.outgoing.map((m) => m.to).sort()).toEqual([
      'approver@example.org',
      'author@example.org',
    ]);
    expect(w.outgoing[0]?.text).toContain('last day with approved times is Thursday 8 July 2027');
    expect(w.outgoing[0]?.text).toContain('From Friday 9 July 2027');
    w.setNow(new Date('2027-07-07T11:00:00Z'));
    await w.worker.round();
    expect(w.outgoing).toHaveLength(2);
    w.setNow(new Date('2027-07-08T11:00:00Z'));
    await w.worker.round();
    expect(w.outgoing).toHaveLength(4);
  });
  it('is silent when the next seven days are ready', async () => {
    await publish(5, 12);
    await w.worker.round();
    expect(w.outgoing).toEqual([]);
  });
  it.each([
    ['at night', '2027-07-05T02:00:00Z', 0],
    ['at 08:59 local time', '2027-07-05T07:59:00Z', 0],
    ['at 09:00 local time', '2027-07-05T08:00:00Z', 2],
    ['at 18:00 local time', '2027-07-05T17:00:00Z', 0],
  ])('%s', async (_name, at, sent) => {
    w.setNow(new Date(at));
    await w.worker.round();
    expect(w.outgoing).toHaveLength(sent);
  });
  it('counts a day whose source ends before midnight as a gap', async () => {
    await publish(5, 12);
    await insertPublishedDay(w.t.admin, 'a1', ordinaryInput('2027-07-07'), people(), {
      sourceExpiresAt: new Date('2027-07-07T18:00:00Z'),
    });
    await w.worker.round();
    expect(w.outgoing[0]?.text).toContain('From Wednesday 7 July 2027');
  });
  it('checks the other sites when one is suspended', async () => {
    await w.person('central', [['timetable_editor', 'b1']]);
    await w.t.admin.query(`update registry.organisation set status = 'suspended' where id = $1`, [
      IDS.orgA,
    ]);
    await w.worker.round();
    expect(w.outgoing.map((m) => m.to)).toEqual(['central@example.org']);
  });
  it('clears what is past its time and keeps the rest', async () => {
    // The database checks these ages against its own clock, so use the real one.
    w.setNow(new Date());
    const q = (text: string) => w.t.admin.query<{ k: string }>(text);
    for (const [hash, ago] of [
      ['old', '3 days'],
      ['live', '-1 hour'],
      ['recent', '2 hours'],
    ])
      await q(`insert into identity.session (token_hash, person_id, host, mfa, authenticated_at, created_at, idle_expires_at, absolute_expires_at, id_token)
        values ('${hash}','${author}','staff',true,now(),now(),now() - interval '${ago}', now() + interval '5 hours', 'token')`);
    await q(`insert into identity.login_attempt (id_hash, state, nonce, verifier, host, return_to, expires_at)
      values ('old','s','n','v','staff','/',now() - interval '2 days'), ('new','s','n','v','staff','/',now() + interval '5 minutes')`);
    await q(`insert into registry.invitation (level, org_id, mosque_id, role, email, reason, token_hash, grant_expires_at, expires_at, created_by)
      values ('mosque','${IDS.orgA}','${IDS.a1}','timetable_editor','old@example.org','r','old',now(),now() - interval '91 days','${author}'),
             ('mosque','${IDS.orgA}','${IDS.a1}','timetable_editor','new@example.org','r','new',now(),now() - interval '89 days','${author}')`);
    await q(`insert into ops.outbox (org_id, mosque_id, topic, payload, created_at, dispatched_at)
      values ('${IDS.orgA}','${IDS.a1}','old','{}',now(),now() - interval '31 days'), ('${IDS.orgA}','${IDS.a1}','waiting','{}',now() - interval '99 days',null)`);
    await q(`insert into ops.idempotency_key (org_id, mosque_id, actor_id, key, route, request_hash, created_at)
      values ('${IDS.orgA}','${IDS.a1}','${author}','old','r','h',now() - interval '3 days'), ('${IDS.orgA}','${IDS.a1}','${author}','new','r','h',now())`);
    expect(await w.worker.database.cleanUp()).toEqual({
      bookings: 0,
      gifts: 0,
      moneyEvents: 0,
      declarations: 0,
      helpers: 0,
      appointments: 0,
      loans: 0,
      introductions: 0,
      children: 0,
      requests: 0,
      sessions: 1,
      signIns: 1,
      invitations: 1,
      replays: 1,
      events: 1,
      deliveries: 0,
    });
    const { rows } =
      await q(`select token_hash as k from identity.session union all select id_hash from identity.login_attempt
      union all select token_hash from registry.invitation union all select topic from ops.outbox union all select key from ops.idempotency_key order by 1`);
    expect(rows.map((r) => r.k)).toEqual(['live', 'new', 'new', 'new', 'recent', 'waiting']);
  });
  it('a worker whose clock is years ahead still removes nothing recent', async () => {
    w.setNow(new Date('2099-01-01T00:00:00Z'));
    await submitted();
    await w.worker.relay();
    await w.t.admin.query(`update ops.outbox set dispatched_at = now()`);
    expect(await w.worker.database.cleanUp()).toMatchObject({ events: 0 });
  });
});

it('writes no name, address or link to its log', async () => {
  await w.worker.start().catch(() => undefined);
  await submitted();
  await expect.poll(() => w.outgoing.length, { timeout: 10_000 }).toBe(1);
  await expect.poll(() => w.logs.some((l) => l.includes('"sent":1')), { timeout: 5000 }).toBe(true);
  const text = w.logs.join('');
  expect(text).not.toMatch(/@example\.org|Person|Example North|staff\.localhost/);
  await fetch(`http://127.0.0.1:${w.worker.port}/readyz`).then((r) => expect(r.status).toBe(200));
});

async function run(
  db: { execute(q: unknown): Promise<unknown> },
  text: string,
  values?: unknown[],
) {
  const { fromDrizzle } = await import('pg-boss');
  return fromDrizzle(db as never, sql).executeSql(text, values);
}
