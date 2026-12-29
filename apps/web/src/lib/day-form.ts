import {
  addDays,
  DAILY_PRAYERS,
  isFriday,
  resolveLocalTime,
  slotOrder,
  UK_ZONE,
  type DayInput,
  type Occasion,
  type ResolvedDay,
  type ResolvedTime,
  type SlotInput,
  type SlotKind,
  type TimeInput,
} from '@mosque/domain';

/** One service as typed. Times are text, so a slip stays visible instead of vanishing. */
export interface SlotRow {
  kind: SlotKind;
  /** Last night's service, held after midnight. */
  carried: boolean;
  notHeld: boolean;
  adhan: string;
  khutbah: string;
  congregation: string;
  venue: string;
}
export interface DayForm {
  sunrise: string;
  occasion: '' | Occasion;
  hijriLabel: string;
  slots: SlotRow[];
}

export const emptyRow = (kind: SlotKind, carried = false): SlotRow => ({
  kind,
  carried,
  notHeld: false,
  adhan: '',
  khutbah: '',
  congregation: '',
  venue: '',
});

/** "1315", "9:05" and "13.15" are clear. Anything else stays as typed for the check to name. */
export function tidyTime(typed: string): string {
  const value = typed.trim();
  const match = /^(\d{1,2})[:.]?([0-5]\d)([+-]\d{2}:\d{2})?$/.exec(value);
  if (!match?.[1] || Number(match[1]) > 23) return value;
  return `${match[1].padStart(2, '0')}:${match[2]}${match[3] ?? ''}`;
}

/** What a typed time means, with the offset where it carries one. */
export function timeInput(typed: string): TimeInput | undefined {
  const value = tidyTime(typed);
  if (!value) return undefined;
  const match = /^(.*?)([+-]\d{2}:\d{2})$/.exec(value);
  return match?.[1] && match[2] ? { time: match[1], offset: match[2] } : { time: value };
}

/** Both offsets when the clocks go back and this time happens twice. Otherwise null. */
export function offsetsFor(date: string, typed: string): string[] | null {
  const time = timeInput(typed)?.time;
  if (!time) return null;
  const result = resolveLocalTime(date, { time });
  return !result.ok && result.problem.code === 'offset_required' ? result.problem.offsets : null;
}

/** The number each row has among its own kind. Last night's service comes first. */
function sequence(slots: readonly SlotRow[]): number[] {
  return slots.map(
    (row, i) =>
      1 +
      slots.filter(
        (other, j) =>
          other.kind === row.kind &&
          (other.carried === row.carried ? j < i : other.carried && !row.carried),
      ).length,
  );
}
export const rowPaths = (form: Pick<DayForm, 'slots'>): string[] => {
  const seq = sequence(form.slots);
  return form.slots.map((s, i) => `${s.kind}.${seq[i]}`);
};

/** What the author typed, ready to check. Nothing is filled in. */
export function dayInput(date: string, form: DayForm): DayInput {
  const seq = sequence(form.slots);
  const sunrise = timeInput(form.sunrise);
  const slots = form.slots.map((row, i): SlotInput => {
    const venue = row.venue.trim();
    const times = row.notHeld
      ? { notHeld: true }
      : {
          adhan: timeInput(row.adhan),
          khutbah: timeInput(row.khutbah),
          congregation: timeInput(row.congregation),
        };
    return dropEmpty({
      kind: row.kind,
      seq: seq[i] ?? 1,
      ...times,
      venue: venue || undefined,
      priorServiceDate: row.carried ? addDays(date, -1) : undefined,
    });
  });
  return dropEmpty({
    date,
    zone: UK_ZONE,
    sunrise,
    occasion: form.occasion || undefined,
    hijriLabel: form.hijriLabel.trim() || undefined,
    slots,
  });
}
const dropEmpty = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

export function formOf(day: ResolvedDay): DayForm {
  const typed = (time: ResolvedTime | null) =>
    !time ? '' : offsetsFor(day.date, time.local) ? `${time.local}${time.offset}` : time.local;
  return {
    sunrise: typed(day.sunrise),
    occasion: day.occasion ?? '',
    hijriLabel: day.hijriLabel ?? '',
    slots: [...day.slots]
      .sort((a, b) => slotOrder(a) - slotOrder(b))
      .map((s) => ({
        kind: s.kind,
        carried: s.priorServiceDate !== null,
        notHeld: s.notHeld,
        adhan: typed(s.adhan),
        khutbah: typed(s.khutbah),
        congregation: typed(s.congregation),
        venue: s.venue ?? '',
      })),
  };
}

export function blankForm(date: string): DayForm {
  const kinds: SlotKind[] = [...DAILY_PRAYERS];
  if (isFriday(date)) kinds.splice(kinds.indexOf('asr'), 0, 'jumuah');
  return { sunrise: '', occasion: '', hijriLabel: '', slots: kinds.map((k) => emptyRow(k)) };
}

/**
 * Another day's times as a start. An occasion, a Hijri date, a service carried past midnight and
 * a clock-change offset belong to one date, so they stay behind.
 */
export function copyForm(from: ResolvedDay, date: string): DayForm {
  const friday = isFriday(date);
  const plain = (value: string) => value.slice(0, 5);
  const source = formOf(from);
  const slots = source.slots
    .filter((s) => !s.carried && s.kind !== 'eid' && s.kind !== 'taraweeh')
    .filter((s) => s.kind !== 'jumuah' || friday)
    .map((s) => ({
      ...s,
      adhan: plain(s.adhan),
      khutbah: plain(s.khutbah),
      congregation: plain(s.congregation),
      // Often true only because of Jumu'ah, so a person decides again on another weekday.
      notHeld: s.notHeld && isFriday(from.date) === friday,
    }));
  if (friday && !slots.some((s) => s.kind === 'jumuah'))
    slots.splice(
      slots.findIndex((s) => s.kind === 'asr'),
      0,
      emptyRow('jumuah'),
    );
  return { sunrise: plain(source.sunrise), occasion: '', hijriLabel: '', slots };
}
