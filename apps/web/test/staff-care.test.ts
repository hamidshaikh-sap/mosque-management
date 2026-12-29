import { describe, expect, it } from 'vitest';
import { callIsSafe, callText, isStale, lateText } from '../src/lib/staff-care';

const MINUTE = 60_000;
/** Loaded at this moment by the clock of the computer, which is three hours wrong. */
const LOADED = Date.parse('2027-07-05T06:30:00Z');
const safe = {
  at: '2027-07-05T09:30:00Z',
  now: true,
  from: null,
  until: '2027-07-05T09:32:00Z',
};
const later = {
  at: '2027-07-05T08:59:00Z',
  now: false,
  from: '2027-07-05T09:00:00Z',
  until: '2027-07-05T11:00:00Z',
};

describe('whether a call is safe', () => {
  it('ends with the safe time, although no new answer has come', () => {
    expect(callIsSafe(safe, LOADED, LOADED)).toBe(true);
    expect(callIsSafe(safe, LOADED, LOADED + 2 * MINUTE - 1)).toBe(true);
    expect(callIsSafe(safe, LOADED, LOADED + 2 * MINUTE)).toBeNull();
  });
  it('begins with the safe time', () => {
    expect(callIsSafe(later, LOADED, LOADED + MINUTE - 1)).toBe(false);
    expect(callIsSafe(later, LOADED, LOADED + MINUTE)).toBe(true);
  });
  it('is not known from an old page', () => {
    const long = { ...safe, until: '2027-07-05T11:00:00Z' };
    expect(callIsSafe(long, LOADED, LOADED + 3 * MINUTE)).toBe(true);
    expect(callIsSafe(long, LOADED, LOADED + 3 * MINUTE + 1)).toBeNull();
    expect(callIsSafe(later, LOADED, LOADED + 3 * MINUTE + 1)).toBeNull();
    expect(isStale(LOADED, LOADED + 3 * MINUTE)).toBe(false);
  });
  it('takes a clock that is a little behind the answer as the moment of the answer', () => {
    expect(callIsSafe(safe, LOADED, LOADED - 9_000)).toBe(true);
  });
});

describe('what to do next', () => {
  const facts = { callBy: '2027-07-06T11:00:00Z', lastCallAt: null, spokeAt: null };
  it('names the next call until somebody spoke to them', () => {
    expect(callText(facts)).toBe('Call by 12:00, Tue 6 Jul 2027');
    expect(callText({ ...facts, lastCallAt: '2027-07-05T09:30:00Z' })).toBe(
      'Last call 10:30, Mon 5 Jul 2027. Call again by 12:00, Tue 6 Jul 2027',
    );
    const at = '2027-07-05T09:30:00Z';
    expect(callText({ ...facts, lastCallAt: at, spokeAt: at })).toBe(
      'Spoke to them 10:30, Mon 5 Jul 2027',
    );
  });
  it('says what is late', () => {
    expect(lateText({ late: false, spokeAt: null })).toBe('');
    expect(lateText({ late: true, spokeAt: null })).toBe(' · Late');
    expect(lateText({ late: true, spokeAt: facts.callBy })).toContain('wait for an answer');
  });
});
