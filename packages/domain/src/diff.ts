import { slotOrder, type ResolvedDay, type ResolvedSlot } from './slots.js';

export interface FieldChange {
  /** Such as `jumuah.2.congregation` or `sunrise`. */
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before: string | null;
  after: string | null;
}

const show = (t: { local: string; offset: string } | null) => (t ? `${t.local} ${t.offset}` : null);

function fields(slot: ResolvedSlot): Record<string, string | null> {
  return {
    held: slot.notHeld ? 'not held' : 'held',
    adhan: show(slot.adhan),
    khutbah: show(slot.khutbah),
    congregation: show(slot.congregation),
    venue: slot.venue,
    priorServiceDate: slot.priorServiceDate,
  };
}

/** Every difference between the live day and a proposal, in reading order. */
export function diffDay(before: ResolvedDay | null, after: ResolvedDay | null): FieldChange[] {
  const out: FieldChange[] = [];
  const push = (path: string, a: string | null, b: string | null) => {
    if (a === b) return;
    out.push({
      path,
      kind: a === null ? 'added' : b === null ? 'removed' : 'changed',
      before: a,
      after: b,
    });
  };
  push('sunrise', show(before?.sunrise ?? null), show(after?.sunrise ?? null));
  push('occasion', before?.occasion ?? null, after?.occasion ?? null);
  push('hijriLabel', before?.hijriLabel ?? null, after?.hijriLabel ?? null);

  const all = new Map<string, { a?: ResolvedSlot; b?: ResolvedSlot; order: number }>();
  for (const s of before?.slots ?? []) all.set(`${s.kind}.${s.seq}`, { a: s, order: slotOrder(s) });
  for (const s of after?.slots ?? []) {
    const key = `${s.kind}.${s.seq}`;
    all.set(key, { ...all.get(key), b: s, order: slotOrder(s) });
  }
  for (const [key, { a, b }] of [...all].sort((x, y) => x[1].order - y[1].order)) {
    const from = a ? fields(a) : {};
    const to = b ? fields(b) : {};
    for (const name of ['held', 'adhan', 'khutbah', 'congregation', 'venue', 'priorServiceDate']) {
      push(`${key}.${name}`, from[name] ?? null, to[name] ?? null);
    }
  }
  return out;
}
