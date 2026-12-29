import { describe, expect, it } from 'vitest';
import { tileSpans } from '@/lib/tile-spans';

/** Columns taken per row on a large screen, after the notices and the save tile. */
function rows(spans: string[]) {
  const widths = spans.map((s) => Number(/lg:col-span-(\d)/.exec(s)?.[1] ?? 1));
  const out: number[] = [];
  let room = 2;
  let used = 0;
  for (const w of widths) {
    used += w;
    if (used === room) {
      out.push(used);
      used = 0;
      room = 4;
    }
  }
  if (used) out.push(used);
  return out;
}

describe('tileSpans', () => {
  it('gives nothing for no tiles', () => {
    expect(tileSpans(0)).toEqual([]);
  });

  it('lets one tile fill the row beside the notices', () => {
    expect(tileSpans(1)).toEqual(['col-span-2 lg:col-span-2']);
  });

  it('leaves full rows alone', () => {
    expect(tileSpans(2)).toEqual(['', '']);
    expect(tileSpans(6)).toEqual(['', '', '', '', '', '']);
  });

  it('closes every row, on both screen sizes, for any count', () => {
    for (let n = 1; n <= 14; n += 1) {
      const spans = tileSpans(n);
      expect(spans).toHaveLength(n);
      expect(
        rows(spans)
          .slice(1)
          .every((r) => r === 4),
      ).toBe(true);
      expect(rows(spans)[0]).toBe(2);
      const small = spans.reduce((sum, s) => sum + (/(^| )col-span-2/.test(s) ? 2 : 1), 0);
      expect(small % 2).toBe(0);
    }
  });

  it('widens the first tiles of a short last row', () => {
    expect(tileSpans(3)).toEqual(['', '', 'col-span-2 lg:col-span-4']);
    expect(tileSpans(4)).toEqual(['', '', 'lg:col-span-2', 'lg:col-span-2']);
    expect(tileSpans(5)).toEqual(['', '', 'lg:col-span-2', '', 'col-span-2 lg:col-span-1']);
  });
});
