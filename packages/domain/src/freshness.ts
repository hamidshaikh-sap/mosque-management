import { endOfLocalDay } from './local-time.js';

export const RECHECK_MS = 30_000;
export const CURRENT_FOR_MS = 60_000;
export const HIDE_AFTER_MS = 6 * 60 * 60_000;
/** Largest disagreement between device and server clocks we accept. */
export const MAX_CLOCK_SKEW_MS = 30_000;

export type HideReason = 'midnight' | 'source_expired' | 'unverified_too_long' | 'clock_untrusted';

export interface ScreenState {
  /** current: checked within a minute. stale: show times with a dated warning. hidden: show none. */
  status: 'current' | 'stale' | 'hidden';
  reason: HideReason | null;
  /** When the times must disappear if nothing changes. */
  hideAt: number;
}

export interface ScreenInput {
  now: number;
  lastVerifiedAt: number;
  date: string;
  zone: string;
  sourceExpiresAt: number | null;
  clockTrusted: boolean;
}

/** One rule for phones, the hall screen and the staff preview. */
export function screenState(input: ScreenInput): ScreenState {
  const { now, lastVerifiedAt } = input;
  const limits: [number, HideReason][] = [
    [endOfLocalDay(input.date, input.zone), 'midnight'],
    [lastVerifiedAt + HIDE_AFTER_MS, 'unverified_too_long'],
  ];
  if (input.sourceExpiresAt !== null) limits.push([input.sourceExpiresAt, 'source_expired']);
  const [hideAt, reason] = limits.reduce((a, b) => (b[0] < a[0] ? b : a));

  if (!input.clockTrusted || now < lastVerifiedAt - MAX_CLOCK_SKEW_MS) {
    return { status: 'hidden', reason: 'clock_untrusted', hideAt: now };
  }
  if (now >= hideAt) return { status: 'hidden', reason, hideAt };
  return {
    status: now - lastVerifiedAt < CURRENT_FOR_MS ? 'current' : 'stale',
    reason: null,
    hideAt,
  };
}

export interface ClockReading {
  /** Date.now() on the device. */
  wall: number;
  /** performance.now() on the device; null after a restart. */
  mono: number | null;
}

/**
 * Can this device's clock be believed since the last server check?
 * It must have agreed with the server then, and must not have jumped since.
 */
export function clockTrusted(
  atCheck: ClockReading & { serverTime: number },
  now: ClockReading,
): boolean {
  if (Math.abs(atCheck.wall - atCheck.serverTime) > MAX_CLOCK_SKEW_MS) return false;
  const wallElapsed = now.wall - atCheck.wall;
  if (wallElapsed < -MAX_CLOCK_SKEW_MS) return false;
  if (atCheck.mono === null || now.mono === null || now.mono < atCheck.mono) return true;
  // Monotonic time may pause while a device sleeps, so only a wall clock that ran
  // slower than monotonic time proves tampering or drift.
  return wallElapsed - (now.mono - atCheck.mono) > -MAX_CLOCK_SKEW_MS;
}
