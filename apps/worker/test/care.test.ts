import { atSite, enableModule, insertCare, insertGrant, siteOf } from '@mosque/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startWorld, type World } from './harness.js';

/** Tuesday noon at the mosque, an hour after the promised call of the example cases. */
const LATE = new Date('2027-07-06T12:30:00+01:00');
let w: World;
const id: Record<string, string> = {};
let open: string;
let waiting: string;
beforeEach(async () => {
  w = await startWorld(LATE);
  id.lead = await w.person('lead', [['care_lead', 'a1']]);
  id.second = await w.person('second', [['care_lead', 'a1']]);
  id.volunteer = await w.person('volunteer', [['caseworker', 'a1']]);
  id.other = await w.person('other', [['caseworker', 'a1']]);
  id.reviewer = await w.person('reviewer', [['care_reviewer', 'a1']]);
  await w.person('admin', [['site_admin', 'a1']]);
  await w.person('elsewhere', [
    ['care_lead', 'a2'],
    ['care_reviewer', 'a2'],
  ]);
  await enableModule(w.t.admin, 'a1', 'care', id.lead);
  ({ open, waiting } = await insertCare(w.t.admin, 'a1', {
    lead: id.lead,
    volunteer: id.volunteer,
  }));
});
afterEach(() => w.stop());
const sql = (text: string, values: unknown[] = []) =>
  atSite(w.t.admin, 'a1', (c) => c.query(text, values), 'care:triage');
const handle = async (topic: string, payload: object) =>
  w.worker.handle({ event: await w.event('a1', topic, payload) });
/** The hourly round also reports that these mosques have no timetable. That is not looked at here. */
const mails = () => w.outgoing.filter((m) => !m.key.startsWith('gap:'));
const to = () => mails().map((m) => m.to.split('@')[0]);
/** The volunteer gives the case back, so it waits for the lead. */
const back = () =>
  sql('update care.assignment set ended_at = $1 where request_id = $2 and ended_at is null', [
    LATE,
    open,
  ]);

/** The volunteer has spoken to the person in the open example. After this, nobody has called them. */
const neverCalled = () =>
  sql('update care.request set called_at = null, spoke_at = null where id = $1', [open]);
const called = (kind: 'spoke' | 'no_answer', callBy: string | null = null) =>
  sql(
    `insert into care.entry (org_id, mosque_id, request_id, kind, written_by, written_at, call_by)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [siteOf('a1').orgId, siteOf('a1').mosqueId, open, kind, id.volunteer, w.now(), callBy],
  );
const endAccess = (who: string) =>
  w.t.admin.query('update registry.role_grant set revoked_at = $1 where person_id = $2', [
    w.now(),
    id[who],
  ]);

describe('telling staff that private help waits', () => {
  it('writes to the leads of that mosque, and not to the one who wrote it down', async () => {
    await back();
    await handle('help.asked', { requestId: open });
    expect(to()).toEqual(['lead', 'second']);
    w.outgoing.length = 0;
    await handle('help.asked', { requestId: open, by: id.lead });
    expect(to()).toEqual(['second']);
  });

  it('says nothing about it, also not that it is private help on a locked phone', async () => {
    await back();
    await handle('help.asked', { requestId: open });
    await handle('help.review_asked', { requestId: waiting });
    await sql(
      'insert into care.assignment (org_id, mosque_id, request_id, person_id, assigned_by, assigned_at) values ($1,$2,$3,$4,$5,$6)',
      [siteOf('a1').orgId, siteOf('a1').mosqueId, open, id.other, id.lead, LATE],
    );
    await handle('help.assigned', { requestId: open, personId: id.other });
    await neverCalled();
    await w.worker.round();
    w.setNow(new Date('2027-07-13T12:30:00+01:00'));
    await w.worker.round();
    // Nobody is left to arrange the calls or to review.
    await Promise.all(['lead', 'second', 'reviewer'].map(endAccess));
    w.setNow(new Date('2027-07-14T12:30:00+01:00'));
    await w.worker.round();
    expect(new Set(mails().map((m) => m.subject)).size).toBe(7);
    for (const { subject, text } of mails()) {
      expect(text).not.toMatch(/Example Caller|7946 0|Secret|possible|request/);
      expect(text).not.toContain(open);
      expect(text).not.toContain(waiting);
      expect(text).not.toMatch(/\d+ (tasks|people|cases)/);
      expect(`${subject} ${text.split('\n')[0] ?? ''}`).not.toMatch(/mosque|help|private|case/i);
    }
    expect(w.logs.join('')).not.toMatch(/Example Caller|7946/);
  });

  it('stays silent when somebody has it already', async () => {
    await handle('help.asked', { requestId: open });
    await handle('help.assigned', { requestId: open, personId: id.other });
    await sql('update care.request set withdrawn_at = $1 where id = $2', [LATE, open]);
    await handle('help.assigned', { requestId: open, personId: id.volunteer });
    await handle('help.review_asked', { requestId: open });
    expect(mails()).toEqual([]);
    expect((await w.deliveries()).map((d) => d.reason).sort()).toEqual([
      'already_given',
      'already_given',
      'already_reviewed',
      'no_longer_theirs',
      'no_longer_theirs',
    ]);
  });

  it('tells only the volunteer who was given the case', async () => {
    await handle('help.assigned', { requestId: open, personId: id.volunteer });
    expect(to()).toEqual(['volunteer']);
  });

  it('does not fill a mailbox when many requests arrive at once', async () => {
    await back();
    for (let i = 0; i < 8; i += 1) await handle('help.asked', { requestId: open });
    expect(to().filter((x) => x === 'lead')).toHaveLength(5);
    w.setNow(new Date(LATE.getTime() + 61 * 60_000));
    await handle('help.asked', { requestId: open });
    expect(
      to().filter((x) => x === 'lead'),
      'an hour later',
    ).toHaveLength(6);
  });
});

describe('when nobody called in time', () => {
  it('tells the leads once a day, and stops after a call', async () => {
    await w.worker.round();
    expect(mails(), 'called already').toEqual([]);
    await neverCalled();
    await w.worker.round();
    await w.worker.round();
    expect(to()).toEqual(['lead', 'second']);
    w.setNow(new Date('2027-07-07T08:59:00+01:00'));
    await w.worker.round();
    expect(to(), 'before nine').toHaveLength(2);
    w.setNow(new Date('2027-07-07T09:00:00+01:00'));
    await w.worker.round();
    expect(to()).toHaveLength(4);
    await called('spoke');
    w.setNow(new Date('2027-07-08T09:00:00+01:00'));
    await w.worker.round();
    expect(to()).toHaveLength(4);
  });

  it('stays silent after a call in vain until the next one is due, and no longer', async () => {
    await neverCalled();
    await called('no_answer', '2027-07-12T12:00:00+01:00');
    w.setNow(new Date('2027-07-12T12:00:00+01:00'));
    await w.worker.round();
    expect(to().filter((x) => x === 'lead')).toEqual([]);
    w.setNow(new Date('2027-07-12T12:00:01+01:00'));
    await w.worker.round();
    expect(to().filter((x) => x === 'lead')).toEqual(['lead']);
  });

  it('tells the leads when they were spoken to and hear nothing for a week', async () => {
    await neverCalled();
    await called('spoke');
    w.setNow(new Date(LATE.getTime() + 7 * 86_400_000));
    await w.worker.round();
    expect(to().filter((x) => x === 'lead')).toEqual([]);
    w.setNow(new Date(LATE.getTime() + 7 * 86_400_000 + 1000));
    await w.worker.round();
    expect(to().filter((x) => x === 'lead')).toEqual(['lead']);
  });

  it('tells the site administrator every day when no lead is left', async () => {
    await endAccess('lead');
    await w.worker.round();
    expect(mails(), 'one lead is left').toEqual([]);
    await w.t.admin.query('update identity.person set disabled_at = now() where id = $1', [
      id.second,
    ]);
    await w.worker.round();
    await w.worker.round();
    expect(to()).toEqual(['admin']);
    w.setNow(new Date(LATE.getTime() + 86_400_000));
    await w.worker.round();
    expect(to()).toEqual(['admin', 'admin']);
    await sql('update care.request set withdrawn_at = $1', [w.now()]);
    w.setNow(new Date(LATE.getTime() + 2 * 86_400_000));
    await w.worker.round();
    expect(to(), 'nobody waits').toHaveLength(2);
  });

  it('waits until the promised time has passed', async () => {
    await neverCalled();
    w.setNow(new Date('2027-07-06T12:00:00+01:00'));
    await w.worker.round();
    expect(mails()).toEqual([]);
  });

  it('says nothing for a mosque that switched the service off', async () => {
    await neverCalled();
    await sql(`update registry.module_state set enabled = false where module = 'care'`);
    await w.worker.round();
    expect(mails()).toEqual([]);
  });

  it('tells the lead and the administrator when nobody may take a review', async () => {
    // The volunteer reviews as well, and answered this one.
    await insertGrant(
      w.t.admin,
      id.volunteer ?? '',
      'care_reviewer',
      siteOf('a1'),
      new Date('2028-01-01'),
      LATE,
    );
    await w.worker.round();
    expect(mails(), 'the reviewer may').toEqual([]);
    await sql('update care.review set asked_by = $1 where request_id = $2', [id.reviewer, waiting]);
    await w.worker.round();
    await w.worker.round();
    expect(to().sort()).toEqual(['admin', 'lead', 'second']);
    // Somebody new comes.
    await w.person('fresh', [['care_reviewer', 'a1']]);
    w.setNow(new Date(LATE.getTime() + 86_400_000));
    await w.worker.round();
    expect(to()).toHaveLength(3);
  });

  it('tells them as well when the reviewer who has it lost access', async () => {
    await sql('update care.review set taken_by = $1, taken_at = $2 where request_id = $3', [
      id.reviewer,
      LATE,
      waiting,
    ]);
    await w.worker.round();
    expect(mails()).toEqual([]);
    await endAccess('reviewer');
    await w.worker.round();
    expect(to().sort()).toEqual(['admin', 'lead', 'second']);
  });

  it('needs no reviewer for a review that is finished', async () => {
    // What is left is a case whose review ended long ago.
    await sql('update care.request set withdrawn_at = $1 where id = $2', [LATE, waiting]);
    await endAccess('reviewer');
    await w.worker.round();
    expect(mails()).toEqual([]);
  });

  it('reminds the reviewers of a review that is older than a week', async () => {
    await sql('update care.request set withdrawn_at = $1 where id = $2', [LATE, open]);
    w.setNow(new Date('2027-07-12T09:59:00+01:00'));
    await w.worker.round();
    expect(mails()).toEqual([]);
    w.setNow(new Date('2027-07-12T10:01:00+01:00'));
    await w.worker.round();
    await w.worker.round();
    expect(to()).toEqual(['reviewer']);
  });
});
