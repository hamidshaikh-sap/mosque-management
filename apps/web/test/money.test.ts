import { describe, expect, it, vi } from 'vitest';
import { keepReference, keptReference, money, nextLook } from '../src/lib/giving';
import {
  amountOf,
  gapText,
  journalText,
  plainWords,
  statementSum,
  typedAmount,
} from '../src/lib/staff-money';

const bare = (text: string) => text.replace(/[\u2066-\u2069]/g, '');

describe('amounts', () => {
  it('shows whole pounds without pence, and pence when there are any', () => {
    expect(bare(money(2_500))).toBe('£25');
    expect(bare(money(2_505))).toBe('£25.05');
    expect(bare(money(123_456_00))).toBe('£123,456');
    expect(bare(money(0))).toBe('£0');
  });

  it('reads a typed amount, and hands on what nobody can read so that the form refuses it', () => {
    expect(amountOf('12')).toBe(1_200);
    expect(amountOf(' £1,250.50 ')).toBe(125_050);
    expect(amountOf('-3.05')).toBe(-305);
    expect(amountOf('a pound')).toBe('a pound');
    expect(amountOf('1.234')).toBe('1.234');
    expect(amountOf('   ')).toBeUndefined();
  });

  it('writes an amount back the way it is typed', () => {
    for (const pence of [0, 1, 99, 100, 125_050, -305])
      expect(amountOf(typedAmount(pence))).toBe(pence);
  });
});

describe('a pasted statement', () => {
  const row = (pence: number) => ({ on: '2027-07-05', text: 'PAYOUT', pence });

  it('says whether the lines lead from one balance to the other, to the penny', () => {
    expect(statementSum([row(2_350), row(-1_000)], '10', '23.50')).toEqual({
      ok: true,
      text: 'The lines lead to the closing balance of £23.50.',
    });
    expect(statementSum([row(2_350)], '0', '23.51')).toEqual({
      ok: false,
      text: 'The lines lead to £23.50, but the closing balance is £23.51. The difference is £0.01.',
    });
    expect(statementSum([], '5', '5')?.ok).toBe(true);
  });

  it('says nothing while a balance is missing or unreadable', () => {
    expect(statementSum([row(1)], '', '1')).toBeNull();
    expect(statementSum([row(1)], '1', 'one')).toBeNull();
  });
});

describe('names for codes', () => {
  it('has a sentence for each reason that keeps a statement open, and for an unknown one', () => {
    for (const gap of [
      'statement_not_next',
      'statement_sum',
      'statement_lines_open',
      'statement_entries_open',
    ])
      expect(gapText(gap)).not.toBe(gapText('something_new'));
  });

  it('tells a correction from any other entry that staff wrote', () => {
    expect(journalText({ kind: 'entry', source: 'correction:1' })).toBe('Correction');
    expect(journalText({ kind: 'entry', source: 'entry:1' })).toBe('Written by staff');
    expect(journalText({ kind: 'new_kind' })).toBe('New kind');
    expect(plainWords('other_adjustment')).toBe('Other adjustment');
  });
});

describe('the reference of a gift on this device', () => {
  it('stays for one mosque and one visit, and goes when somebody hides it', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
      removeItem: (k: string) => kept.delete(k),
    });
    keepReference('north', 'AAAA-BBBB-CCCC');
    expect(keptReference('north')).toBe('AAAA-BBBB-CCCC');
    expect(keptReference('west')).toBeNull();
    keepReference('north', null);
    expect(keptReference('north')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('is no error where the browser keeps nothing', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => keepReference('north', 'AAAA-BBBB-CCCC')).not.toThrow();
    expect(keptReference('north')).toBeNull();
    vi.unstubAllGlobals();
  });
});

it('looks for a payment often at first, and then every half minute', () => {
  const waits = Array.from({ length: 12 }, (_, i) => nextLook(i + 1));
  expect(waits[0]).toBeLessThanOrEqual(3_000);
  expect([...waits].sort((a, b) => a - b)).toEqual(waits);
  expect(waits.at(-1)).toBe(30_000);
});
