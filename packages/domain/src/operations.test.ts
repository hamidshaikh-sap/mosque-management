import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { APPOINTMENT_KINDS, shareable, SMALLEST_GROUP } from './operations.js';

describe('totals in a report', () => {
  it('hide a small group, and the total that would reveal it (O05)', () => {
    expect(shareable({ women: 40, men: 9 })).toEqual({
      groups: { women: 40, men: null },
      total: null,
    });
    expect(shareable({ women: 40, men: 10, families: 0 })).toEqual({
      groups: { women: 40, men: 10, families: 0 },
      total: 50,
    });
    expect(shareable({})).toEqual({ groups: {}, total: 0 });
  });

  it('never let a reader work out a hidden number', async () => {
    const counts = fc.dictionary(
      fc.string({ minLength: 1 }),
      fc.oneof(fc.integer({ min: 0, max: 12 }), fc.integer({ min: 0, max: 5000 })),
    );
    await fc.assert(
      fc.property(counts, fc.integer({ min: 1, max: SMALLEST_GROUP - 1 }), (groups, other) => {
        const seen = shareable(groups);
        for (const [name, n] of Object.entries(groups)) {
          if (seen.groups[name] !== null) expect(seen.groups[name]).toBe(n);
          // Any other small number in its place gives exactly the same report.
          else expect(shareable({ ...groups, [name]: other })).toEqual(seen);
        }
      }),
    );
  });

  it('refuse something that is not a count', () => {
    for (const n of [-1, 1.5, NaN]) expect(() => shareable({ a: n })).toThrow('not a count');
  });
});

it('no appointment is about a funeral (O04)', () => {
  expect(APPOINTMENT_KINDS).toEqual(['nikah', 'imam', 'visit']);
});
