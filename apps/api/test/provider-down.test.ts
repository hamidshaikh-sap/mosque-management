import { afterAll, beforeAll, expect, it } from 'vitest';
import { STAFF, startHarness, type Harness } from './harness.js';

/** Port 1 answers nobody, as when the identity provider is down. */
let h: Harness;
beforeAll(async () => {
  h = await startHarness({ issuer: 'http://127.0.0.1:1' });
});
afterAll(() => h.stop());

it('explains that sign-in is unavailable instead of showing an error page', async () => {
  const res = await h.call('GET', '/v1/auth/login');
  expect(res.status).toBe(302);
  expect(res.headers.location).toBe(`${STAFF}/sign-in?problem=unavailable`);
  expect(res.cookies).toEqual([]);
  expect(h.logs.join('')).toMatch(/"level":40.*sign-in provider unavailable/);
});
it('still signs a person out here', async () => {
  await h.person('leaving', []);
  const out = await h.call('POST', '/v1/auth/logout', { as: 'leaving' });
  expect(out.json).toEqual({ ok: true, redirectTo: null });
  expect((await h.call('GET', '/v1/me', { as: 'leaving' })).status).toBe(401);
});
it('keeps public times and signed-in work running', async () => {
  await h.person('working', []);
  expect((await h.call('GET', '/v1/me', { as: 'working' })).status).toBe(200);
  expect((await h.call('GET', '/v1/public/mosques', { host: 'public' })).status).toBe(200);
});
