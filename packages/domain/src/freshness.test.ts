import { describe, expect, it } from 'vitest';
import { clockTrusted, screenState, type ScreenInput } from './freshness.js';
import { endOfLocalDay, UK_ZONE } from './local-time.js';

const checked = Date.parse('2027-07-09T09:00:00Z');
const base: ScreenInput = {
  now: checked,
  lastVerifiedAt: checked,
  date: '2027-07-09',
  zone: UK_ZONE,
  sourceExpiresAt: null,
  clockTrusted: true,
};
const after = (seconds: number, more: Partial<ScreenInput> = {}) =>
  screenState({ ...base, now: checked + seconds * 1000, ...more });

describe('a screen that cannot reach the server', () => {
  it('is current just before 60 seconds and not at 60', () => {
    expect(after(59.9).status).toBe('current');
    expect(after(60).status).toBe('stale');
  });
  it('hides at six hours', () => {
    expect(after(6 * 3600 - 1).status).toBe('stale');
    expect(after(6 * 3600)).toMatchObject({ status: 'hidden', reason: 'unverified_too_long' });
  });
  it('hides at local midnight, which is 23:00 UTC in summer', () => {
    const late = Date.parse('2027-07-09T22:59:30Z');
    expect(screenState({ ...base, lastVerifiedAt: late, now: late + 29_000 }).status).toBe(
      'current',
    );
    expect(screenState({ ...base, lastVerifiedAt: late, now: late + 30_000 })).toMatchObject({
      status: 'hidden',
      reason: 'midnight',
      hideAt: endOfLocalDay('2027-07-09'),
    });
  });
  it('hides when the source expires, even while connected', () => {
    expect(after(10, { sourceExpiresAt: checked + 10_000 })).toMatchObject({
      status: 'hidden',
      reason: 'source_expired',
    });
  });
  it('uses whichever limit comes first', () => {
    expect(after(0, { sourceExpiresAt: checked + 3_600_000 }).hideAt).toBe(checked + 3_600_000);
    expect(after(0, { sourceExpiresAt: checked + 24 * 3_600_000 }).hideAt).toBe(
      checked + 6 * 3_600_000,
    );
  });
  it('hides when the clock cannot be believed', () => {
    expect(after(1, { clockTrusted: false })).toMatchObject({
      status: 'hidden',
      reason: 'clock_untrusted',
    });
    expect(after(-31)).toMatchObject({ status: 'hidden', reason: 'clock_untrusted' });
  });
});

describe('device clock', () => {
  const ok = { wall: 1_000_000, mono: 5_000, serverTime: 1_000_500 };
  it('is trusted when it agreed with the server and ran normally', () => {
    expect(clockTrusted(ok, { wall: 1_060_000, mono: 65_000 })).toBe(true);
  });
  it('is not trusted when it disagreed with the server', () => {
    expect(clockTrusted({ ...ok, serverTime: 1_031_000 }, { wall: 1_000_000, mono: 5_000 })).toBe(
      false,
    );
  });
  it('is not trusted when someone turns it back', () => {
    expect(clockTrusted(ok, { wall: 900_000, mono: 65_000 })).toBe(false);
    expect(clockTrusted(ok, { wall: 1_010_000, mono: 65_000 })).toBe(false);
  });
  it('survives sleep, when monotonic time pauses', () => {
    expect(clockTrusted(ok, { wall: 4_600_000, mono: 6_000 })).toBe(true);
  });
  it('after a restart accepts a later time and refuses an earlier one', () => {
    expect(clockTrusted(ok, { wall: 1_100_000, mono: null })).toBe(true);
    expect(clockTrusted(ok, { wall: 900_000, mono: null })).toBe(false);
  });
});
