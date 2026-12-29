import { describe, expect, it } from 'vitest';
import { diffDay } from './diff.js';
import {
  isAllowed,
  PERMISSIONS,
  ROLES,
  type Grant,
  type Permission,
  type Role,
  type Target,
} from './grants.js';
import { outwardCode } from './postcode.js';
import { fridayInput, mustResolve } from './testing.js';

describe('diff', () => {
  const r7 = mustResolve(fridayInput('14:15', '14:30'));
  const r8 = mustResolve(fridayInput('14:30', '14:45'));
  it('shows exactly the two fields that moved', () => {
    expect(diffDay(r7, r8)).toEqual([
      { path: 'jumuah.2.khutbah', kind: 'changed', before: '14:15 +01:00', after: '14:30 +01:00' },
      {
        path: 'jumuah.2.congregation',
        kind: 'changed',
        before: '14:30 +01:00',
        after: '14:45 +01:00',
      },
    ]);
  });
  it('is empty for identical days and complete for a first day or a withdrawal', () => {
    expect(diffDay(r7, r7)).toEqual([]);
    expect(diffDay(null, r7).every((c) => c.kind === 'added')).toBe(true);
    expect(diffDay(r7, null).every((c) => c.kind === 'removed')).toBe(true);
  });
  it('reports a changed venue', () => {
    const moved = structuredClone(r7);
    for (const s of moved.slots) if (s.kind === 'jumuah' && s.seq === 2) s.venue = 'Sports hall';
    expect(diffDay(r7, moved)).toEqual([
      { path: 'jumuah.2.venue', kind: 'changed', before: 'Main hall', after: 'Sports hall' },
    ]);
  });
});

describe('grants', () => {
  const now = 1000;
  const a1: Target = { level: 'mosque', orgId: 'A', mosqueId: 'A1' };
  const grant = (role: Role, more: Partial<Grant> = {}): Grant => ({
    role,
    orgId: ROLES[role] === 'network' ? null : 'A',
    mosqueId: ROLES[role] === 'mosque' ? 'A1' : null,
    expiresAt: 2000,
    revokedAt: null,
    ...more,
  });
  it('opens the named site only', () => {
    const g = [grant('timetable_editor')];
    expect(isAllowed(g, 'timetable:draft', a1, now)).toBe(true);
    expect(isAllowed(g, 'timetable:draft', { ...a1, mosqueId: 'A2' }, now)).toBe(false);
    expect(
      isAllowed(g, 'timetable:draft', { level: 'mosque', orgId: 'B', mosqueId: 'A1' }, now),
    ).toBe(false);
  });
  it('stops at expiry and at revocation', () => {
    expect(
      isAllowed([grant('timetable_editor', { expiresAt: now })], 'timetable:draft', a1, now),
    ).toBe(false);
    expect(
      isAllowed([grant('timetable_editor', { revokedAt: 999 })], 'timetable:draft', a1, now),
    ).toBe(false);
  });
  it('never lets an operator or network role read a site', () => {
    const wide = [grant('network_admin'), grant('network_support'), grant('operator_admin')];
    for (const p of Object.keys(PERMISSIONS) as Permission[])
      expect(isAllowed(wide, p, a1, now)).toBe(false);
  });
  it('keeps private work away from site administrators', () => {
    const admin = [grant('site_admin')];
    for (const p of [
      'care:triage',
      'care:work',
      'education:teach',
      'finance:read',
      'timetable:approve',
      'content:approve',
    ] as const) {
      expect(isAllowed(admin, p, a1, now)).toBe(false);
    }
  });
  it('separates preparing from approving in every pair', () => {
    for (const [prepare, approve] of [
      ['timetable:draft', 'timetable:approve'],
      ['content:draft', 'content:approve'],
      ['finance:prepare', 'finance:review'],
    ] as const) {
      expect(
        PERMISSIONS[prepare].filter((r) => (PERMISSIONS[approve] as readonly string[]).includes(r)),
      ).toEqual([]);
    }
  });
});

describe('postcode search', () => {
  it.each([
    ['ls6', 'LS6'],
    ['EC1A 1BB', 'EC1A'],
    ['w1a0ax', 'W1A'],
    ['M1 1AE', 'M1'],
    ['bt7', 'BT7'],
  ])('%s keeps only %s', (input, out) => {
    expect(outwardCode(input)).toBe(out);
  });
  it.each(['Leeds', '', '123', 'LS', '<script>'])('%j is not a postcode', (input) => {
    expect(outwardCode(input)).toBeNull();
  });
});
