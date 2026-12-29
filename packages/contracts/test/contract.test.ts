import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { allRoutes, DayInput, text } from '../src/index.js';

const doc = JSON.parse(await readFile(new URL('../openapi.json', import.meta.url), 'utf8')) as {
  openapi: string;
  paths: Record<string, Record<string, { security?: Record<string, unknown>[] }>>;
  components: {
    schemas: Record<string, { type?: string | string[]; properties?: Record<string, unknown> }>;
  };
};

describe('contract', () => {
  it('is OpenAPI 3.1 and lists every route once', () => {
    expect(doc.openapi).toMatch(/^3\.1/);
    const keys = allRoutes.map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const r of allRoutes)
      expect(doc.paths[r.path]?.[r.method], `${r.method} ${r.path}`).toBeDefined();
  });
  it('says "may be null" where a shape is used, never in the shape itself', () => {
    const { schemas } = doc.components;
    expect(Object.keys(schemas).length).toBeGreaterThan(30);
    expect(Object.keys(schemas).filter((k) => [schemas[k]?.type].flat().includes('null'))).toEqual(
      [],
    );
    // allOf would ask one value to be the shape and null at the same time.
    const text = JSON.stringify(doc);
    expect(text).not.toMatch(/"allOf":\[[^\]]*"null"/);
    expect(schemas.NextCongregation?.properties?.next).toEqual({
      oneOf: [{ $ref: '#/components/schemas/SlotOnDate' }, { type: 'null' }],
    });
  });
  it('keeps the five timetable routes from the blueprint', () => {
    for (const [m, p] of [
      ['get', '/v1/public/mosques/{slug}/days/{date}'],
      ['post', '/v1/mosques/{mosqueId}/drafts'],
      ['get', '/v1/mosques/{mosqueId}/drafts/{draftId}'],
      ['get', '/v1/mosques/{mosqueId}/days/{date}'],
      ['put', '/v1/mosques/{mosqueId}/days/{date}'],
    ] as const)
      expect(doc.paths[p]?.[m]).toBeDefined();
  });
  it('asks for a session and CSRF token on every signed-in write', () => {
    for (const r of allRoutes.filter(
      (x) => ['session', 'staff', 'member'].includes(x.access) && x.method !== 'get',
    )) {
      const [needs] = doc.paths[r.path]?.[r.method]?.security ?? [];
      expect(Object.keys(needs ?? {}), r.path).toContain('csrf');
    }
  });
  it('never puts personal data in a public path', () => {
    for (const r of allRoutes.filter((x) => x.access === 'public'))
      expect(r.path).not.toMatch(/person|email|member/);
  });
});

describe('input', () => {
  it('refuses unknown fields so a typing mistake is noticed', () => {
    expect(
      DayInput.safeParse({
        date: '2027-07-09',
        zone: 'Europe/London',
        slots: [{ kind: 'asr', seq: 1, iqama: { time: '18:30' } }],
      }).success,
    ).toBe(false);
  });
  it('refuses hidden direction overrides but accepts Arabic, Urdu and Bengali', () => {
    expect(text(50).safeParse('Main hall\u202E').success).toBe(false);
    for (const v of ['مسجد المثال', 'مرکزی ہال', 'প্রধান হল'])
      expect(text(50).safeParse(v).success).toBe(true);
  });
});
