import { FRIDAY, fridayInput } from '@mosque/domain/testing';
import { Telemetry } from '@mosque/telemetry';
import { collect } from '@mosque/telemetry/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { IDS, startHarness, type Harness } from './harness.js';

/** Words planted in real requests. None may reach a log, a trace or a measurement. */
const PLANTED = 'Zaytoonah';
const box = collect();
let h: Harness;
beforeAll(async () => {
  h = await startHarness({
    at: new Date('2027-07-05T10:00:00Z'),
    telemetry: new Telemetry('api', box.parts),
  });
  await h.person(`${PLANTED}-token`, [
    { role: 'timetable_editor', at: 'a1' },
    { role: 'site_admin', at: 'a1' },
  ]);
});
afterAll(() => h.stop());

it('measures requests by route and sends nothing a person typed', async () => {
  const as = `${PLANTED}-token`;
  const draft = await h.call('POST', `/v1/mosques/${IDS.a1}/drafts`, {
    as,
    headers: { 'idempotency-key': `${PLANTED}-key-0001` },
    body: {
      action: 'publish',
      day: fridayInput(),
      source: { reference: `${PLANTED} sheet` },
      note: `${PLANTED} note`,
    },
  });
  expect(draft.status, draft.text).toBe(201);
  const invitation = await h.call('POST', `/v1/mosques/${IDS.a1}/invitations`, {
    as,
    body: {
      role: 'timetable_editor',
      email: `${PLANTED}@example.org`,
      reason: `${PLANTED} reason`,
      grantExpiresAt: '2027-09-01T00:00:00Z',
    },
  });
  expect(invitation.status, invitation.text).toBe(201);
  // Refused, unknown and broken requests carry typed words as well.
  await h.call('GET', `/v1/public/mosques/${PLANTED}?q=${PLANTED}`, { host: 'public' });
  await h.call('GET', `/${PLANTED}/${PLANTED}?email=${PLANTED}`, { as });
  await h.call('POST', `/v1/mosques/${IDS.a1}/drafts`, { as, body: { [PLANTED]: PLANTED } });
  await h.call('GET', `/v1/mosques/${IDS.a1}/days/${FRIDAY}`, {
    as: null,
    headers: { traceparent: `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01` },
  });

  const { spans, metrics } = await box.read();
  const sent = JSON.stringify({ spans, metrics, logs: h.logs });
  expect(sent).not.toContain(PLANTED);
  expect(sent).not.toContain('example.org');
  // A mosque number would let a reader of the measurements follow one site.
  expect(JSON.stringify(metrics)).not.toContain(IDS.a1);

  const requests = spans.filter((s) => s.attributes['request.id']);
  expect(requests).toHaveLength(6);
  // A caller cannot choose the trace number.
  expect(new Set(requests.map((s) => s.traceId)).size).toBe(6);
  expect(requests.map((s) => s.traceId)).not.toContain('a'.repeat(32));
  const first = requests.find((s) => s.name === 'POST /v1/mosques/:mosqueId/drafts');
  expect(first?.attributes).toMatchObject({
    status: 201,
    'request.id': draft.headers['x-request-id'],
  });
  // Its database work belongs to the same trace.
  expect(
    spans.filter((s) => s.traceId === first?.traceId && s.name === 'db.transaction'),
  ).toMatchObject([{ parentId: first?.spanId, attributes: { door: 'site', outcome: 'ok' } }]);

  const duration = metrics.filter((m) => m.name === 'http.server.request.duration');
  expect(duration.map((m) => m.labels.route)).toContain('/v1/mosques/:mosqueId/drafts');
  expect(duration.map((m) => m.labels.route)).toContain('none');
});
