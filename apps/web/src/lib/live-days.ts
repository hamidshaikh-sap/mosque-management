import {
  addDays,
  clockTrusted,
  localDateAt,
  nextCongregation,
  RECHECK_MS,
  screenState,
  type ClockReading,
  type HideReason,
  type NextCongregation,
  type ResolvedDay,
} from '@mosque/domain';
import type { components } from '@mosque/contracts';

export type PublicDay = components['schemas']['PublicDay'];

/** What the server last said about one local day. */
export type Outcome = 'day' | 'not_approved' | 'withdrawn' | 'source_expired' | 'not_listed';
export interface DayCheck {
  date: string;
  outcome: Outcome;
  doc: PublicDay | null;
  etag: string | null;
  /** The server's clock when it answered. */
  serverTime: number;
  /** This device's clocks when it asked. */
  wall: number;
  mono: number | null;
}

export interface DayView {
  /** Today at the mosque. */
  date: string;
  now: number;
  /**
   * current: checked within a minute. stale: shown with the time of the last check.
   * hidden: times existed and may no longer be shown. empty: the mosque has approved none.
   * waiting: this device has no answer for today, or only an old one saying that nothing was approved.
   */
  status: 'current' | 'stale' | 'hidden' | 'empty' | 'waiting';
  reason: HideReason | Exclude<Outcome, 'day'> | null;
  /** Null whenever times must not be shown. */
  doc: PublicDay | null;
  next: NextCongregation | null;
  /** False when nobody has been able to ask about tomorrow recently enough. */
  tomorrowKnown: boolean;
  /** Tomorrow's approved times, only while today's may be shown and tomorrow is known. */
  tomorrow: ResolvedDay | null;
  checkedAt: number | null;
}

/** Decide what a screen may show. Every phone, hall display and saved page uses this. */
export function viewOf(checks: readonly DayCheck[], clock: ClockReading, zone: string): DayView {
  const now = clock.wall;
  const date = localDateAt(now, zone);
  const today = checks.find((c) => c.date === date);
  const tomorrow = checks.find((c) => c.date === addDays(date, 1));
  const base = { date, now, doc: null, next: null, tomorrowKnown: false, tomorrow: null };
  if (!today) return { ...base, status: 'waiting', reason: null, checkedAt: null };

  const checkedAt = today.serverTime;
  // "Not approved" can change at any minute, so an old answer is not repeated as a fact.
  if (today.outcome === 'not_approved' && stateOf(today, clock, zone).status !== 'current')
    return { ...base, status: 'waiting', reason: null, checkedAt };
  if (today.outcome !== 'day' || !today.doc)
    return {
      ...base,
      status: 'empty',
      reason: today.outcome === 'day' ? 'not_approved' : today.outcome,
      checkedAt,
    };

  const state = stateOf(today, clock, zone);
  if (state.status === 'hidden')
    return { ...base, status: 'hidden', reason: state.reason, checkedAt };

  const later = tomorrow && stateOf(tomorrow, clock, zone);
  const tomorrowKnown = later !== undefined && later.status !== 'hidden';
  const days = [today.doc.day];
  if (tomorrowKnown && tomorrow?.doc) days.push(tomorrow.doc.day);
  const next = nextCongregation(days, now, zone);
  // A promise about tomorrow is only as fresh as the check behind it.
  const usesTomorrow = next.next === null || next.next.date !== date;
  return {
    date,
    now,
    status: usesTomorrow && later?.status !== 'current' ? 'stale' : state.status,
    reason: null,
    doc: today.doc,
    next,
    tomorrowKnown,
    tomorrow: tomorrowKnown ? (tomorrow?.doc?.day ?? null) : null,
    checkedAt: usesTomorrow && tomorrow ? Math.min(checkedAt, tomorrow.serverTime) : checkedAt,
  };
}

function stateOf(check: DayCheck, clock: ClockReading, zone: string) {
  const expires = check.doc?.sourceExpiresAt;
  return screenState({
    now: clock.wall,
    lastVerifiedAt: check.wall,
    date: check.date,
    zone,
    sourceExpiresAt: expires ? Date.parse(expires) : null,
    clockTrusted: clockTrusted(check, clock),
  });
}

export const OUTCOMES: Record<string, Exclude<Outcome, 'day'>> = {
  no_approved_day: 'not_approved',
  day_withdrawn: 'withdrawn',
  source_expired: 'source_expired',
  not_found: 'not_listed',
};

export interface LiveOptions {
  slug: string;
  zone: string;
  initial: readonly DayCheck[];
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  clock: () => ClockReading;
  /** Keeps the last answer on this device. Null unless the visitor asked for that. */
  storage: { read(): string | null; write(value: string): void } | null;
}

const TIMEOUT_MS = 10_000;

/** Keeps today and tomorrow fresh. Holds no timer or browser object, so tests can drive it. */
export class LiveDays {
  #checks: DayCheck[];
  #busy: Promise<boolean> | null = null;
  readonly #o: LiveOptions;

  constructor(options: LiveOptions) {
    this.#o = options;
    this.#checks = [...options.initial];
    for (const kept of readKept(options)) this.#keepNewest(kept);
  }

  view(): DayView {
    return viewOf(this.#checks, this.#o.clock(), this.#o.zone);
  }

  /** Ask about both days. True when the server answered for both. */
  check(): Promise<boolean> {
    this.#busy ??= this.#ask().finally(() => {
      this.#busy = null;
    });
    return this.#busy;
  }

  async #ask(): Promise<boolean> {
    const today = localDateAt(this.#o.clock().wall, this.#o.zone);
    const answers = await Promise.all([today, addDays(today, 1)].map((d) => this.#askFor(d)));
    for (const answer of answers) if (answer) this.#keepNewest(answer);
    this.#checks = this.#checks.filter((c) => c.date >= today);
    if (answers.some(Boolean)) {
      // Monotonic time restarts with the device, so it is not kept.
      const kept = this.#checks.map((c) => ({ ...c, mono: null }));
      this.#o.storage?.write(JSON.stringify({ slug: this.#o.slug, checks: kept }));
    }
    return answers.every(Boolean);
  }

  #keepNewest(check: DayCheck) {
    const held = this.#checks.find((c) => c.date === check.date);
    if (held && held.serverTime > check.serverTime) return;
    this.#checks = [...this.#checks.filter((c) => c.date !== check.date), check];
  }

  /** Null means "no answer from our server", which changes nothing on the screen. */
  async #askFor(date: string): Promise<DayCheck | null> {
    const held = this.#checks.find((c) => c.date === date);
    const { wall, mono } = this.#o.clock();
    try {
      const response = await this.#o.fetch(`/v1/public/mosques/${this.#o.slug}/days/${date}`, {
        cache: 'no-store',
        credentials: 'omit',
        headers: held?.etag ? { 'if-none-match': held.etag } : {},
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const serverTime = Date.parse(response.headers.get('date') ?? '');
      if (Number.isNaN(serverTime)) return null;
      const seen = { date, serverTime, wall, mono };
      if (response.status === 304 && held?.etag) return { ...held, ...seen };
      // A hotel or mobile login page can answer anything with 200 or 404, so read our own format only.
      const type = response.headers.get('content-type') ?? '';
      if (response.status === 200 && type.startsWith('application/json')) {
        const doc = (await response.json()) as PublicDay;
        if (doc.slug !== this.#o.slug || doc.date !== date || doc.day.date !== date) return null;
        return { ...seen, outcome: 'day', doc, etag: response.headers.get('etag') };
      }
      if (type.startsWith('application/problem+json')) {
        const { code } = (await response.json()) as { code?: string };
        const outcome = OUTCOMES[code ?? ''];
        if (outcome) return { ...seen, outcome, doc: null, etag: null };
        return null;
      }
      await response.body?.cancel();
      return null;
    } catch {
      // Offline, timed out or not JSON: the last answer stands and grows old on its own.
      return null;
    }
  }
}

function readKept({ storage, slug }: LiveOptions): DayCheck[] {
  try {
    const kept = JSON.parse(storage?.read() ?? 'null') as {
      slug?: string;
      checks?: DayCheck[];
    } | null;
    if (kept?.slug !== slug || !Array.isArray(kept.checks)) return [];
    return kept.checks.filter(
      (c) =>
        typeof c.date === 'string' &&
        Number.isFinite(c.serverTime) &&
        Number.isFinite(c.wall) &&
        (c.outcome !== 'day' || (c.doc?.slug === slug && c.doc.date === c.date)),
    );
  } catch {
    // Unreadable device storage is the same as none.
    return [];
  }
}

export { RECHECK_MS };
