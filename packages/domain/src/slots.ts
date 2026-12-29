import {
  addDays,
  isFriday,
  isLocalDate,
  resolveLocalTime,
  UK_ZONE,
  type ResolvedTime,
  type TimeInput,
  type TimeProblem,
} from './local-time.js';

/** The five daily prayers, always shown under their own labels. */
export const DAILY_PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export const SLOT_KINDS = [...DAILY_PRAYERS, 'jumuah', 'eid', 'taraweeh'] as const;
export type SlotKind = (typeof SLOT_KINDS)[number];
export type DailyPrayer = (typeof DAILY_PRAYERS)[number];

export const OCCASIONS = ['ramadan', 'eid_al_fitr', 'eid_al_adha'] as const;
export type Occasion = (typeof OCCASIONS)[number];

/**
 * What the congregation time is called. Eid and Taraweeh are not announced with an
 * iqamah, so the screen says when the prayer starts instead. See decision 0004.
 */
export type CongregationLabel = 'iqamah' | 'prayer_start';
export function congregationLabel(kind: SlotKind): CongregationLabel {
  return kind === 'eid' || kind === 'taraweeh' ? 'prayer_start' : 'iqamah';
}

export interface SlotInput {
  kind: SlotKind;
  seq: number;
  /** True when this congregation does not take place here, for example Dhuhr on a Friday. */
  notHeld?: boolean | undefined;
  adhan?: TimeInput | undefined;
  khutbah?: TimeInput | undefined;
  congregation?: TimeInput | undefined;
  venue?: string | undefined;
  /** Set when a congregation after midnight belongs to the previous evening's service. */
  priorServiceDate?: string | undefined;
}

export interface DayInput {
  date: string;
  zone: string;
  sunrise?: TimeInput | undefined;
  occasion?: Occasion | undefined;
  /** Entered and confirmed locally. The platform never works out a Hijri date. */
  hijriLabel?: string | undefined;
  slots: SlotInput[];
}

export interface ResolvedSlot {
  kind: SlotKind;
  seq: number;
  notHeld: boolean;
  adhan: ResolvedTime | null;
  khutbah: ResolvedTime | null;
  congregation: ResolvedTime | null;
  congregationLabel: CongregationLabel;
  venue: string | null;
  priorServiceDate: string | null;
}

export interface ResolvedDay {
  date: string;
  zone: string;
  sunrise: ResolvedTime | null;
  occasion: Occasion | null;
  hijriLabel: string | null;
  slots: ResolvedSlot[];
}

export type DayIssueCode =
  | TimeProblem['code']
  | 'invalid_date'
  | 'unsupported_zone'
  | 'missing_daily_prayer'
  | 'duplicate_slot'
  | 'sequence_gap'
  | 'jumuah_not_friday'
  | 'friday_without_jumuah'
  | 'occasion_required'
  | 'adhan_not_used'
  | 'times_on_unheld_slot'
  | 'time_order'
  | 'prior_service_date'
  | 'congregation_not_supplied';

export interface DayIssue {
  severity: 'error' | 'warning';
  code: DayIssueCode;
  /** Where the problem is, such as `jumuah.2.congregation`. */
  path: string;
  message: string;
}

export interface DayCheck {
  day: ResolvedDay | null;
  issues: DayIssue[];
}

const ORDER: Record<SlotKind, number> = {
  fajr: 0,
  eid: 1,
  dhuhr: 2,
  jumuah: 3,
  asr: 4,
  maghrib: 5,
  isha: 6,
  taraweeh: 7,
};

/** Position within a day. A service carried over from last night comes first. */
export function slotOrder(s: Pick<ResolvedSlot, 'kind' | 'seq' | 'priorServiceDate'>): number {
  return (s.priorServiceDate ? -1000 : 0) + ORDER[s.kind] * 100 + s.seq;
}

const DAILY_TIME_ORDER: readonly SlotKind[] = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

/**
 * Check a proposed day. Errors stop publication. Warnings are shown to the reviewer.
 * Nothing is filled in: a missing congregation time stays missing.
 */
export function checkDay(input: DayInput): DayCheck {
  const issues: DayIssue[] = [];
  const add = (severity: DayIssue['severity'], code: DayIssueCode, path: string, message: string) =>
    issues.push({ severity, code, path, message });

  if (!isLocalDate(input.date)) {
    add('error', 'invalid_date', 'date', `${input.date} is not a real date.`);
    return { day: null, issues };
  }
  if (input.zone !== UK_ZONE) {
    add('error', 'unsupported_zone', 'zone', `Only ${UK_ZONE} is supported.`);
    return { day: null, issues };
  }

  const resolve = (value: TimeInput | undefined, path: string): ResolvedTime | null => {
    if (!value) return null;
    const result = resolveLocalTime(input.date, value, input.zone);
    if (result.ok) return result.value;
    add('error', result.problem.code, path, describeTimeProblem(input.date, result.problem));
    return null;
  };

  const sunrise = resolve(input.sunrise, 'sunrise');
  const seen = new Set<string>();
  const slots: ResolvedSlot[] = [];

  for (const slot of input.slots) {
    const path = `${slot.kind}.${slot.seq}`;
    if (seen.has(path)) {
      add('error', 'duplicate_slot', path, `${label(slot)} appears more than once.`);
      continue;
    }
    seen.add(path);

    if (slot.kind === 'jumuah' && !isFriday(input.date)) {
      add('error', 'jumuah_not_friday', path, `${input.date} is not a Friday.`);
    }
    if (slot.kind === 'eid' && !input.occasion?.startsWith('eid')) {
      add('error', 'occasion_required', path, 'An Eid session needs a locally confirmed Eid day.');
    }
    if (slot.kind === 'taraweeh' && input.occasion !== 'ramadan') {
      add('error', 'occasion_required', path, 'Taraweeh needs a locally confirmed Ramadan day.');
    }
    if (slot.adhan && congregationLabel(slot.kind) === 'prayer_start') {
      add(
        'error',
        'adhan_not_used',
        `${path}.adhan`,
        `${label(slot)} does not take an adhan time.`,
      );
    }
    if (slot.notHeld && (slot.adhan || slot.khutbah || slot.congregation)) {
      add(
        'error',
        'times_on_unheld_slot',
        path,
        `${label(slot)} is marked as not held but has times.`,
      );
    }
    if (
      slot.priorServiceDate !== undefined &&
      (!isLocalDate(slot.priorServiceDate) || slot.priorServiceDate !== addDays(input.date, -1))
    ) {
      add(
        'error',
        'prior_service_date',
        path,
        'A carried-over service must link to the day before.',
      );
    }

    const resolved: ResolvedSlot = {
      kind: slot.kind,
      seq: slot.seq,
      notHeld: slot.notHeld ?? false,
      adhan: resolve(slot.adhan, `${path}.adhan`),
      khutbah: resolve(slot.khutbah, `${path}.khutbah`),
      congregation: resolve(slot.congregation, `${path}.congregation`),
      congregationLabel: congregationLabel(slot.kind),
      venue: slot.venue?.trim() || null,
      priorServiceDate: slot.priorServiceDate ?? null,
    };
    slots.push(resolved);

    if (!resolved.notHeld && !slot.congregation) {
      add(
        'warning',
        'congregation_not_supplied',
        `${path}.congregation`,
        `${label(slot)} has no congregation time. Visitors will see "not confirmed".`,
      );
    }
    checkOrderInside(resolved, path, add);
  }

  checkSequences(slots, add);
  for (const kind of DAILY_PRAYERS) {
    if (!slots.some((s) => s.kind === kind)) {
      add(
        'error',
        'missing_daily_prayer',
        kind,
        `${LABELS[kind]} is missing. Mark it as not held if needed.`,
      );
    }
  }
  checkOrderAcross(slots, sunrise, add);
  if (isFriday(input.date) && !slots.some((s) => s.kind === 'jumuah')) {
    add('warning', 'friday_without_jumuah', 'jumuah', 'This Friday lists no Jumu’ah session.');
  }

  slots.sort((a, b) => slotOrder(a) - slotOrder(b));
  const day: ResolvedDay = {
    date: input.date,
    zone: input.zone,
    sunrise,
    occasion: input.occasion ?? null,
    hijriLabel: input.hijriLabel?.trim() || null,
    slots,
  };
  return { day: issues.some((i) => i.severity === 'error') ? null : day, issues };
}

type Add = (s: DayIssue['severity'], c: DayIssueCode, path: string, message: string) => void;

function checkOrderInside(slot: ResolvedSlot, path: string, add: Add) {
  const { adhan, khutbah, congregation } = slot;
  // The Eid sermon follows the prayer; the Friday sermon comes before it.
  const sequence =
    slot.kind === 'eid'
      ? ([
          ['congregation', congregation],
          ['khutbah', khutbah],
        ] as const)
      : ([
          ['adhan', adhan],
          ['khutbah', khutbah],
          ['congregation', congregation],
        ] as const);
  let previous: { name: string; at: string } | null = null;
  for (const [name, time] of sequence) {
    if (!time) continue;
    if (previous && time.instant < previous.at) {
      add(
        'error',
        'time_order',
        `${path}.${name}`,
        `${label(slot)}: ${name} is before ${previous.name}.`,
      );
    }
    previous = { name, at: time.instant };
  }
}

function checkSequences(slots: ResolvedSlot[], add: Add) {
  for (const kind of SLOT_KINDS) {
    const same = slots.filter((s) => s.kind === kind).sort((a, b) => a.seq - b.seq);
    if (same.some((s, i) => s.seq !== i + 1)) {
      add(
        'error',
        'sequence_gap',
        kind,
        `${LABELS[kind]} sessions must be numbered 1, 2, 3 without gaps.`,
      );
      continue;
    }
    for (let i = 1; i < same.length; i++) {
      const before = same[i - 1]?.congregation;
      const after = same[i]?.congregation;
      if (before && after && after.instant <= before.instant) {
        add(
          'error',
          'time_order',
          `${kind}.${i + 1}`,
          `${LABELS[kind]} session ${i + 1} is not after session ${i}.`,
        );
      }
    }
  }
}

function checkOrderAcross(slots: ResolvedSlot[], sunrise: ResolvedTime | null, add: Add) {
  // The day's own services in order; last night's carried-over service is excluded.
  const own = slots.filter((s) => !s.priorServiceDate);
  let previous: { kind: SlotKind; at: string } | null = null;
  for (const kind of DAILY_TIME_ORDER) {
    const slot = own.find((s) => s.kind === kind);
    if (!slot) continue;
    const first = slot.adhan ?? slot.congregation;
    const last = slot.congregation ?? slot.adhan;
    if (!first || !last) continue;
    if (previous && first.instant <= previous.at) {
      add(
        'error',
        'time_order',
        `${kind}.${slot.seq}`,
        `${LABELS[kind]} is not after ${LABELS[previous.kind]}.`,
      );
    }
    if (sunrise && kind === 'fajr' && last.instant >= sunrise.instant) {
      add('error', 'time_order', `fajr.${slot.seq}`, 'Fajr is not before sunrise.');
    }
    if (sunrise && kind !== 'fajr' && first.instant <= sunrise.instant) {
      add('error', 'time_order', `${kind}.${slot.seq}`, `${LABELS[kind]} is not after sunrise.`);
    }
    previous = { kind, at: last.instant };
  }
  const isha = own.find((s) => s.kind === 'isha')?.congregation;
  for (const slot of own) {
    const start = slot.adhan ?? (slot.kind === 'eid' ? null : slot.khutbah) ?? slot.congregation;
    if (!start) continue;
    const path = `${slot.kind}.${slot.seq}`;
    if (
      (slot.kind === 'eid' || slot.kind === 'jumuah') &&
      sunrise &&
      start.instant <= sunrise.instant
    ) {
      add('error', 'time_order', path, `${label(slot)} is not after sunrise.`);
    }
    if (slot.kind === 'taraweeh' && isha && start.instant < isha.instant) {
      add('error', 'time_order', path, 'Taraweeh is before Isha.');
    }
  }
}

export const LABELS: Record<SlotKind, string> = {
  fajr: 'Fajr',
  dhuhr: 'Dhuhr',
  asr: 'Asr',
  maghrib: 'Maghrib',
  isha: 'Isha',
  jumuah: 'Jumu’ah',
  eid: 'Eid',
  taraweeh: 'Taraweeh',
};

function label(s: { kind: SlotKind; seq: number }): string {
  return s.kind === 'jumuah' || s.kind === 'eid' || s.seq > 1
    ? `${LABELS[s.kind]} ${s.seq}`
    : LABELS[s.kind];
}

export function describeTimeProblem(date: string, p: TimeProblem): string {
  switch (p.code) {
    case 'invalid_time':
      return `"${p.time}" is not a 24-hour time such as 13:15.`;
    case 'time_does_not_exist':
      return `${p.time} does not exist on ${date} because the clocks go forward. Enter a corrected time.`;
    case 'offset_required':
      return `${p.time} happens twice on ${date} because the clocks go back. Choose ${p.offsets.join(' or ')}.`;
    case 'offset_mismatch':
      return `${p.time} on ${date} cannot have offset ${p.given}. Use ${p.allowed.join(' or ')}.`;
  }
}
