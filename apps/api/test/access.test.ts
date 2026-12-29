import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allRoutes, type Route } from '@mosque/contracts';
import { ROLES, type Role } from '@mosque/domain';
import { fridayInput } from '@mosque/domain/testing';
import { csrfToken } from '../src/http/session.js';
import { IDS, startHarness, type Harness } from './harness.js';

let h: Harness;
const later = new Date(Date.now() + 30 * 86_400_000).toISOString();
const invitation = {
  role: 'timetable_editor',
  email: 'new@example.org',
  reason: 'Fixture',
  grantExpiresAt: later,
};

const event = {
  kind: 'class',
  audience: 'everyone',
  words: { en: { title: 'T', about: 'A' } },
  venue: 'Hall',
  access: 'Step-free',
  startDate: later.slice(0, 10),
  time: { time: '19:00' },
  minutes: 60,
  weeklyUntil: null,
  except: [],
  booking: null,
};

const child = { name: 'Child', pickup: 'Parent' };
const check = { proof: 'other', phone: null, until: later.slice(0, 10) };

/** One valid request per staff route. A new route without a sample fails the test below. */
const BODIES: Record<string, unknown> = {
  'post /v1/network/operators': {
    name: 'New Trust',
    legalName: 'New Trust (fictional)',
    nation: 'scotland',
    privacyContact: 'p@example.org',
  },
  'put /v1/network/operators/{orgId}/status': { status: 'suspended', note: 'Checking the matrix' },
  'post /v1/network/operators/{orgId}/mosques': {
    slug: 'new-site',
    name: 'New',
    locality: 'Town',
    outward: 'ZZ9',
    address: '1 Road',
    phone: '01632 960199',
  },
  'put /v1/network/mosques/{mosqueId}/status': { status: 'suspended', note: 'Checking the matrix' },
  'post /v1/network/operators/{orgId}/invitations': { ...invitation, role: 'operator_admin' },
  'post /v1/operators/{orgId}/mosques/{mosqueId}/invitations': {
    ...invitation,
    role: 'site_admin',
  },
  'patch /v1/mosques/{mosqueId}': { phone: '01632 960111' },
  'put /v1/mosques/{mosqueId}/logo': {
    mediaType: 'image/png',
    image: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64'),
  },
  'post /v1/mosques/{mosqueId}/invitations': invitation,
  'put /v1/mosques/{mosqueId}/modules/{module}': { enabled: false },
  'post /v1/mosques/{mosqueId}/drafts': {
    action: 'publish',
    day: fridayInput(),
    source: { reference: 'Fixture' },
  },
  'post /v1/mosques/{mosqueId}/drafts/{draftId}/rejection': { reason: 'No' },
  'put /v1/mosques/{mosqueId}/days/{date}': { draftId: IDS.a1 },
  'post /v1/mosques/{mosqueId}/imports': {
    csv: 'x',
    source: { reference: 'Fixture' },
    commit: false,
  },
  'post /v1/mosques/{mosqueId}/notices': {
    title: 'T',
    body: 'B',
    urgent: false,
    validFrom: later,
    validUntil: later,
    owner: 'Office',
  },
  'put /v1/mosques/{mosqueId}/notices/{noticeId}/texts/{language}': {
    title: 'T',
    body: 'B',
    from: 0,
  },
  'post /v1/mosques/{mosqueId}/notices/{noticeId}/texts/{language}/approval': { version: 1 },
  'post /v1/mosques/{mosqueId}/events': event,
  'put /v1/mosques/{mosqueId}/events/{eventId}': { from: 1, event },
  'post /v1/mosques/{mosqueId}/events/{eventId}/approval': { version: 1 },
  'post /v1/mosques/{mosqueId}/event-dates/{dateId}/cancellation': { andLater: false },
  'post /v1/mosques/{mosqueId}/event-dates/{dateId}/bookings': {
    name: 'Guest',
    phone: null,
    seats: 1,
    queue: false,
  },
  'post /v1/mosques/{mosqueId}/shifts': {
    role: 'Door',
    needs: null,
    meet: 'Entrance',
    date: later.slice(0, 10),
    time: { time: '19:00' },
    minutes: 60,
    people: 1,
  },
  'post /v1/mosques/{mosqueId}/shifts/{shiftId}/helpers/{helperId}': { decision: 'confirm' },
  'post /v1/mosques/{mosqueId}/classes': {
    name: 'Class',
    place: 'Room',
    firstDate: later.slice(0, 10),
    lastDate: later.slice(0, 10),
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    time: '17:00',
    minutes: 60,
    except: [],
  },
  'put /v1/mosques/{mosqueId}/classes/{classId}': { name: 'Class', place: 'Room' },
  'post /v1/mosques/{mosqueId}/classes/{classId}/teachers': {
    personId: IDS.a1,
    until: later.slice(0, 10),
  },
  'post /v1/mosques/{mosqueId}/classes/{classId}/children': child,
  'put /v1/mosques/{mosqueId}/children/{childId}': child,
  'post /v1/mosques/{mosqueId}/children/{childId}/placement': { from: null, to: IDS.a1 },
  'post /v1/mosques/{mosqueId}/introductions/search': { code: 'ABC234' },
  'post /v1/mosques/{mosqueId}/children/{childId}/guardians': {
    code: 'ABC234',
    relation: 'parent',
    ...check,
  },
  'post /v1/mosques/{mosqueId}/children/{childId}/guardians/{linkId}/renewal': check,
  'put /v1/mosques/{mosqueId}/teaching/lessons/{lessonId}/register': {
    marks: [{ childId: IDS.a1, mark: 'present' }],
  },
  'post /v1/mosques/{mosqueId}/teaching/classes/{classId}/children/{childId}/notes': {
    audience: 'teachers',
    body: 'Words',
  },
  'post /v1/mosques/{mosqueId}/appointment-times': {
    kind: 'imam',
    place: 'Office',
    date: '2027-07-20',
    time: { time: '14:00' },
    minutes: 20,
    count: 3,
  },
  'post /v1/mosques/{mosqueId}/appointment-times/{timeId}/appointments': {
    name: 'Example Guest',
    phone: null,
    people: 1,
  },
  'post /v1/mosques/{mosqueId}/rooms': { name: 'Hall', holds: 80, notes: null },
  'put /v1/mosques/{mosqueId}/rooms/{roomId}': {
    name: 'Hall',
    holds: 80,
    notes: null,
    inUse: true,
  },
  'post /v1/mosques/{mosqueId}/rooms/{roomId}/closures': {
    from: { date: '2027-07-20', time: { time: '14:00' } },
    until: null,
    reason: 'No heating',
  },
  'post /v1/mosques/{mosqueId}/room-bookings': {
    roomId: IDS.a1,
    purpose: 'Meeting',
    date: '2027-07-20',
    time: { time: '14:00' },
    minutes: 60,
  },
  'post /v1/mosques/{mosqueId}/room-bookings/{bookingId}/decision': { decision: 'approve' },
  'post /v1/mosques/{mosqueId}/equipment': { name: 'Projector', keptAt: 'Office' },
  'put /v1/mosques/{mosqueId}/equipment/{itemId}': {
    name: 'Projector',
    keptAt: 'Office',
    inUse: true,
  },
  'post /v1/mosques/{mosqueId}/equipment/{itemId}/loans': {
    borrower: 'Example Borrower',
    phone: null,
    dueOn: '2027-07-20',
  },
  'post /v1/mosques/{mosqueId}/repairs': {
    title: 'Leaking tap',
    detail: null,
    danger: false,
    barrier: false,
    roomId: null,
    itemId: null,
  },
  'post /v1/mosques/{mosqueId}/repairs/{repairId}/assignment': { to: 'Example Plumbers' },
  'post /v1/mosques/{mosqueId}/repairs/{repairId}/closure': { outcome: 'New washer' },
  'put /v1/mosques/{mosqueId}/help-service': {
    phone: '01632 960001',
    weekdays: [1, 2],
    opens: '10:00',
    closes: '16:00',
    replyDays: 1,
    accepting: true,
  },
  'post /v1/mosques/{mosqueId}/help-requests': {
    name: 'Amina',
    phone: '01632 960002',
    language: 'en',
    voice: 'woman',
    safe: { days: [1], from: '10:00', to: '12:00' },
  },
  'post /v1/mosques/{mosqueId}/help-requests/{requestId}/assignment': { personId: IDS.a1 },
  'post /v1/mosques/{mosqueId}/cases/{requestId}/entries': { kind: 'spoke', body: null },
  'post /v1/mosques/{mosqueId}/cases/{requestId}/decision': {
    outcome: 'helped',
    reason: 'Example',
    told: true,
  },
  'post /v1/mosques/{mosqueId}/reviews/{reviewId}/take': { over: false },
  'post /v1/mosques/{mosqueId}/reviews/{reviewId}/entries': { kind: 'note', body: 'Example' },
  'post /v1/mosques/{mosqueId}/reviews/{reviewId}/result': {
    result: 'stands',
    reason: 'Example',
    told: true,
  },
  'post /v1/mosques/{mosqueId}/finance/decisions': {
    result: 'approved',
    what: 'fund',
    id: IDS.a1,
  },
  'post /v1/mosques/{mosqueId}/finance/charities': {
    legalName: 'Example Trust (fictional)',
    register: 'england_wales',
    registerNumber: '0000000',
    hmrcRef: null,
    providerAccount: 'acct_ExampleMatrix',
    bankEnding: '0000',
    authority: 'Example',
  },
  'post /v1/mosques/{mosqueId}/finance/funds': {
    name: 'Example',
    kind: 'general',
    rules: 'Example rules',
    decidedBy: null,
    decision: null,
    feesFrom: 'itself',
    giftAidTo: null,
  },
  'post /v1/mosques/{mosqueId}/finance/campaigns': {
    fundId: IDS.a1,
    title: 'Example',
    about: 'Example words',
    leastPence: 100,
    mostPence: 1000,
    opens: { date: '2027-07-09', time: { time: '09:00' } },
    closes: { date: '2027-07-10', time: { time: '09:00' } },
  },
  'post /v1/mosques/{mosqueId}/finance/entries': {
    kind: 'correction',
    corrects: IDS.a1,
    purpose: 'Example',
  },
  'post /v1/mosques/{mosqueId}/finance/payment-problems/{eventId}/explanation': {
    explanation: 'Bank charges',
  },
  'patch /v1/mosques/{mosqueId}/finance/claims/{claimId}': { held: true },
  'post /v1/mosques/{mosqueId}/finance/statements': {
    fromOn: '2027-06-01',
    toOn: '2027-06-30',
    openingPence: 0,
    closingPence: 0,
    rows: [],
  },
  'put /v1/mosques/{mosqueId}/finance/statements/{statementId}/lines/{lineId}': { open: true },
  'put /v1/mosques/{mosqueId}/finance/statements/{statementId}/entries/{journalId}': {
    explanation: 'Bank charges',
  },
  'post /v1/mosques/{mosqueId}/finance/statements/{statementId}/state': { to: 'ready' },
  'post /v1/mosques/{mosqueId}/finance/statements/{statementId}/return': { note: 'Example' },
};
const NO_BODY = new Set([
  'delete /v1/mosques/{mosqueId}/logo',
  'delete /v1/mosques/{mosqueId}/drafts/{draftId}',
  'delete /v1/mosques/{mosqueId}/grants/{grantId}',
  'delete /v1/mosques/{mosqueId}/invitations/{invitationId}',
  'delete /v1/operators/{orgId}/grants/{grantId}',
  'delete /v1/operators/{orgId}/invitations/{invitationId}',
  'delete /v1/network/operators/{orgId}/grants/{grantId}',
  'delete /v1/network/operators/{orgId}/invitations/{invitationId}',
  'post /v1/mosques/{mosqueId}/notices/{noticeId}/withdrawal',
  'delete /v1/mosques/{mosqueId}/events/{eventId}',
  'post /v1/mosques/{mosqueId}/bookings/{bookingId}/cancellation',
  'post /v1/mosques/{mosqueId}/bookings/{bookingId}/acceptance',
  'post /v1/mosques/{mosqueId}/shifts/{shiftId}/cancellation',
  'post /v1/mosques/{mosqueId}/shifts/{shiftId}/calls',
  'post /v1/mosques/{mosqueId}/appointment-times/{timeId}/withdrawal',
  'post /v1/mosques/{mosqueId}/appointments/{appointmentId}/cancellation',
  'post /v1/mosques/{mosqueId}/rooms/{roomId}/closures/{closureId}/end',
  'post /v1/mosques/{mosqueId}/room-bookings/{bookingId}/cancellation',
  'post /v1/mosques/{mosqueId}/equipment/{itemId}/loans/{loanId}/return',
  'post /v1/mosques/{mosqueId}/lessons/{lessonId}/cancellation',
  'post /v1/mosques/{mosqueId}/classes/{classId}/teachers/{assignmentId}/end',
  'post /v1/mosques/{mosqueId}/children/{childId}/guardians/{linkId}/end',
  'post /v1/mosques/{mosqueId}/notes/{noteId}/withdrawal',
  'post /v1/mosques/{mosqueId}/teaching/notes/{noteId}/withdrawal',
  'post /v1/mosques/{mosqueId}/help-requests/{requestId}/review',
  'post /v1/mosques/{mosqueId}/help-requests/{requestId}/withdrawal',
  'post /v1/mosques/{mosqueId}/cases/{requestId}/return',
  'post /v1/mosques/{mosqueId}/reviews/{reviewId}/release',
  'post /v1/mosques/{mosqueId}/finance/funds/{fundId}/closure',
  'post /v1/mosques/{mosqueId}/finance/campaigns/{campaignId}/stop',
  'post /v1/mosques/{mosqueId}/finance/gifts/{receiptNo}/gift-aid-withdrawal',
  'post /v1/mosques/{mosqueId}/finance/claims',
]);
const key = (r: Route) => `${r.method} ${r.path}`;
const staffRoutes = allRoutes.filter((r) => r.access === 'staff');
/** Every route the application serves today. The rest arrive with their modules. */
let served: Route[] = [];

const urlFor = (r: Route, mosqueId: string, orgId: string) =>
  r.path
    .replace('{mosqueId}', mosqueId)
    .replace('{orgId}', orgId)
    .replace('{date}', '2027-07-09')
    .replace('{language}', 'ur')
    .replace('{module}', 'community')
    .replace('{month}', '2027-05')
    .replace('{receiptNo}', '1')
    .replace(/\{\w+Id\}/g, IDS.a1);
const send = (
  r: Route,
  as: string | null,
  mosqueId: string,
  orgId: string,
  extra: { host?: 'public' | 'staff'; headers?: Record<string, string> } = {},
) =>
  h.call(r.method.toUpperCase(), urlFor(r, mosqueId, orgId), {
    as,
    ...(BODIES[key(r)] ? { body: BODIES[key(r)] } : {}),
    ...extra,
    headers: {
      ...(r.headers ? { 'idempotency-key': 'matrix-key-0123456789', 'if-match': '"x"' } : {}),
      ...extra.headers,
    },
  });

beforeAll(async () => {
  h = await startHarness();
  const siteRoles = (Object.keys(ROLES) as Role[]).filter((r) => ROLES[r] === 'mosque');
  await h.person(
    'b1-everything',
    siteRoles.map((role) => ({ role, at: 'b1' as const })),
  );
  await h.person('orgB-admin', [{ role: 'operator_admin', at: 'orgB' }]);
  await h.person('network-support', [{ role: 'network_support' }]);
  await h.person('network-admin', [{ role: 'network_admin' }]);
  await h.person('a1-one-factor', [{ role: 'site_admin', at: 'a1' }], { mfa: false });
  await h.person('nobody', []);
  served = staffRoutes.filter((r) =>
    h.server.hasRoute({
      method: r.method.toUpperCase(),
      url: r.path.replace(/\{(\w+)\}/g, ':$1'),
    }),
  );
});
afterAll(() => h.stop());

describe('every staff route', () => {
  it('has a sample request here', () => {
    for (const r of staffRoutes.filter((x) => x.method !== 'get'))
      expect(BODIES[key(r)] !== undefined || NO_BODY.has(key(r)), key(r)).toBe(true);
    expect(served.length).toBeGreaterThan(12);
  });
  it('needs a session', async () => {
    for (const r of served)
      expect((await send(r, null, IDS.a1, IDS.orgA)).status, key(r)).toBe(401);
  });
  it('refuses a cookie that names no session', async () => {
    for (const r of served)
      expect((await send(r, 'made-up', IDS.a1, IDS.orgA)).status, key(r)).toBe(401);
  });
  it('does not exist on the public host', async () => {
    for (const r of served)
      expect(
        (await send(r, 'b1-everything', IDS.b1, IDS.orgB, { host: 'public' })).status,
        key(r),
      ).toBe(404);
  });
  it('refuses a write without the CSRF token or from another origin', async () => {
    for (const r of served.filter((x) => x.method !== 'get')) {
      expect(
        (
          await send(r, 'b1-everything', IDS.b1, IDS.orgB, {
            headers: { 'x-csrf-token': csrfToken('another-session') },
          })
        ).json.code,
        key(r),
      ).toBe('csrf');
      expect(
        (
          await send(r, 'b1-everything', IDS.b1, IDS.orgB, {
            headers: { origin: 'https://evil.example' },
          })
        ).json.code,
        key(r),
      ).toBe('wrong_origin');
    }
  });
  it('refuses someone who holds every role at another operator’s mosque', async () => {
    for (const r of served) {
      const res = await send(r, 'b1-everything', IDS.a1, IDS.orgA);
      expect([res.status, res.json.code], key(r)).toEqual([403, 'forbidden']);
    }
  });
  it('refuses a signed-in person with no grant', async () => {
    for (const r of served)
      expect((await send(r, 'nobody', IDS.a1, IDS.orgA)).json.code, key(r)).toBe('forbidden');
  });
  it('refuses staff who used one factor', async () => {
    for (const r of served)
      expect((await send(r, 'a1-one-factor', IDS.a1, IDS.orgA)).json.code, key(r)).toBe(
        'mfa_required',
      );
  });
  it('gives network and operator administrators no site records', async () => {
    for (const r of served.filter((x) => x.path.startsWith('/v1/mosques/'))) {
      for (const who of ['network-admin', 'network-support', 'orgB-admin'])
        expect((await send(r, who, IDS.b1, IDS.orgB)).json.code, `${who} ${key(r)}`).toBe(
          'forbidden',
        );
    }
  });
});

describe('addresses', () => {
  it('refuses a host it does not serve', async () => {
    const res = await h.call('GET', '/v1/me', { headers: { host: 'evil.example' } });
    expect([res.status, res.json.code]).toEqual([421, 'wrong_host']);
  });
  it('ignores a forwarded host from an untrusted sender', async () => {
    const res = await h.call('GET', '/v1/me', {
      host: 'public',
      as: 'b1-everything',
      headers: { 'x-forwarded-host': 'staff.localhost:3000' },
    });
    expect(res.status).toBe(401);
  });
  it('answers unreadable and oversized bodies in the standard error form', async () => {
    const url = `/v1/mosques/${IDS.b1}`;
    const as = 'b1-everything';
    const json = { 'content-type': 'application/json' };
    const broken = await h.call('PATCH', url, { as, body: '{"phone":', headers: json });
    expect([broken.status, broken.json.code]).toEqual([400, 'invalid_request']);
    const huge = await h.call('PATCH', url, {
      as,
      body: `"${'x'.repeat(1_100_000)}"`,
      headers: json,
    });
    expect([huge.status, huge.json.code]).toEqual([413, 'too_large']);
    const wrong = await h.call('PATCH', url, {
      as,
      body: '<a/>',
      headers: { 'content-type': 'text/xml' },
    });
    expect(wrong.status).toBe(415);
  });
  it('answers an unknown address in the standard error form', async () => {
    const res = await h.call('GET', '/v1/nothing-here');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json).toMatchObject({ code: 'not_found', requestId: res.headers['x-request-id'] });
  });
  it('slows down repeated sign-in attempts from one address', async () => {
    let status = 0;
    for (let i = 0; i < 61; i++) status = (await h.call('GET', '/v1/auth/callback?code=x')).status;
    expect(status).toBe(429);
    expect((await h.call('GET', '/v1/auth/callback')).json.code).toBe('rate_limited');
    expect((await h.call('GET', `/v1/mosques/${IDS.b1}`, { as: 'b1-everything' })).status).toBe(
      200,
    );
  });
});
