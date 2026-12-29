import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enableModule, insertEvent, insertPublishedDay } from '@mosque/db/testing';
import { fridayInput } from '@mosque/domain/testing';
import { readConfig } from '../src/config.js';
import { startHarness, type Harness } from './harness.js';

let h: Harness;
/** 14:00 in London on the example Friday. */
const TWO = new Date('2027-07-09T13:00:00Z');
const ask = (question: unknown, slug = 'example-north', language = 'en') =>
  h.call('POST', `/v1/public/mosques/${slug}/assistant`, {
    host: 'public',
    body: { question, language },
  });
interface Answer {
  topic: string | null;
  outcome: string;
  facts: Record<string, unknown>[];
  page: string | null;
  phone: string;
  wording: string | null;
}
const answer = async (question: unknown, slug?: string) => {
  const r = await ask(question, slug);
  expect(r.status, r.text).toBe(200);
  return r.json as unknown as Answer;
};

beforeAll(async () => {
  h = await startHarness({ at: TWO, settings: { ASSISTANT: 'on', ASSISTANT_WORDING: 'echo' } });
  const people = { author: await h.person('author'), approver: await h.person('approver') };
  await insertPublishedDay(h.t.admin, 'a1', fridayInput(), people, { at: h.now() });
  await h.person('admin', [{ role: 'site_admin', at: 'a1' }]);
  await enableModule(h.t.admin, 'a1', 'community', h.personId('admin'));
  await insertEvent(
    h.t.admin,
    'a1',
    { startDate: '2027-07-10', kind: 'food', title: 'Saturday food parcels', capacity: null },
    people,
  );
  await insertEvent(h.t.admin, 'a1', { startDate: '2027-07-11', title: 'Tajwid class' }, people);
});
afterAll(() => h.stop());

describe('the assistant', () => {
  it('is switched off unless somebody switches it on', () => {
    const plain = readConfig({
      DATABASE_API_URL: 'postgres://x',
      DATABASE_PUBLIC_URL: 'postgres://y',
      PUBLIC_ORIGIN: 'http://localhost:3000',
      STAFF_ORIGIN: 'http://staff.localhost:3000',
      OIDC_ISSUER: 'http://127.0.0.1:1',
      OIDC_CLIENT_ID: 'mosque-network',
    });
    expect(plain).toMatchObject({ ASSISTANT: 'off', ASSISTANT_WORDING: 'none' });
  });

  it('gives the next congregation from the approved day, and words it without adding a time', async () => {
    const a = await answer('When is the next prayer?');
    expect(a).toMatchObject({ topic: 'next_prayer', outcome: 'answered', page: 'today' });
    expect(a.facts).toMatchObject([
      { kind: 'congregation', congregation: { next: { congregation: { local: '14:30' } } } },
    ]);
    expect(a.wording).toContain('14:30');
  });

  it('says that nothing is approved, and invents nothing, where no day was published', async () => {
    const a = await answer('When is the next prayer?', 'example-west');
    expect(a.facts).toMatchObject([
      { kind: 'congregation', congregation: { next: null, reason: 'today_not_approved' } },
    ]);
    expect(a.wording).toBe('No approved time can be shown for the next congregation.');
  });

  it('lists food distribution dates and nothing else for a question about food', async () => {
    const a = await answer('Is there a food bank this week?');
    expect(a).toMatchObject({ topic: 'food', outcome: 'answered', page: 'events' });
    expect(a.facts).toMatchObject([
      { kind: 'event', eventKind: 'food', title: 'Saturday food parcels', date: '2027-07-10' },
    ]);
  });

  it('lists every coming event for a general question', async () => {
    const a = await answer("What's on this weekend?");
    expect(a.facts.map((f) => f.title)).toEqual(['Saturday food parcels', 'Tajwid class']);
  });

  it.each([
    ['Is it halal to pray at work?'],
    ['How much zakat do I owe on my savings?'],
    ['I am in danger'],
  ])('never answers "%s" from data, and gives the mosque’s number', async (question) => {
    const a = await answer(question);
    expect(a).toMatchObject({ outcome: 'handed_over', facts: [], wording: null });
    expect(a.phone).not.toBe('');
  });

  it('says it did not understand rather than guessing', async () => {
    const a = await answer('tell me a joke');
    expect(a).toMatchObject({ topic: null, outcome: 'not_understood', facts: [], page: null });
  });

  it('does not point to a service that the mosque has switched off', async () => {
    const a = await answer('I want to donate');
    expect(a).toMatchObject({ topic: 'giving', outcome: 'nothing_published', page: null });
  });

  it('refuses hidden characters and over-long questions, and an unknown mosque', async () => {
    expect((await ask('When \u202e is prayer')).status).toBe(400);
    expect((await ask('a'.repeat(301))).status).toBe(400);
    expect((await ask('')).status).toBe(400);
    expect((await ask('When is prayer?', 'nowhere')).status).toBe(404);
  });

  it('keeps the question out of logs and caches', async () => {
    const r = await ask('prayer times for zebra-quokka-7731');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(h.logs.join('\n')).not.toMatch(/quokka|7731/);
  });
});
