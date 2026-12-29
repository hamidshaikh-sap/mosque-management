import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  campaignState,
  declarationText,
  depositLines,
  fullPostcode,
  giftAidOn,
  giftAidShares,
  isBalanced,
  isOneCell,
  penceOf,
  pounds,
  readStatement,
  returnedDeposit,
  saysSomething,
  scheduleRow,
  startsPlain,
  type Line,
} from './index.js';

const sum = (lines: Line[], account: string) =>
  lines.filter((l) => l.account === account).reduce((n, l) => n + l.pence, 0);

describe('amounts', () => {
  it('reads only one exact amount', () => {
    expect(['25', '25.50', '£1,250.50', ' £0.05 ', '-3.00', '−3'].map(penceOf)).toEqual([
      2500, 2550, 125050, 5, -300, -300,
    ]);
    for (const text of ['', '.', '25.5', '25.555', '1,25', '1250,50', '25p', '1e3', '٢٥', '2 5'])
      expect(penceOf(text), text).toBeNull();
    expect(Object.is(penceOf('-0'), 0)).toBe(true);
  });
  it('writes back what it read', async () => {
    expect([0, 5, 123450, -300].map(pounds)).toEqual(['£0.00', '£0.05', '£1,234.50', '−£3.00']);
    await fc.assert(
      fc.property(fc.integer({ min: -1e10, max: 1e10 }), (n) => {
        expect(penceOf(pounds(n))).toBe(n);
      }),
    );
  });
  it('never asks for more tax than 25p in the pound', () => {
    expect([100, 103, 104, 1, 0].map(giftAidOn)).toEqual([25, 25, 26, 0, 0]);
  });
});

describe('a deposit', () => {
  const fees = new Map([
    ['zakat', 'general'],
    ['general', 'general'],
  ]);
  it('is the blueprint example: £100.00, a £3.00 fee and £97.00 at the bank', () => {
    const gift = { pence: 10000, feePence: 300, funds: [{ fundId: 'general', pence: 10000 }] };
    expect(depositLines([gift], fees)).toEqual([
      { fundId: 'general', account: 'provider', pence: -10000 },
      { fundId: 'general', account: 'bank', pence: 9700 },
      { fundId: 'general', account: 'fees', pence: 300 },
    ]);
  });
  it('leaves zakat whole when another fund carries the fee', () => {
    const gift = { pence: 10000, feePence: 300, funds: [{ fundId: 'zakat', pence: 10000 }] };
    const lines = depositLines([gift], fees);
    expect(lines).toContainEqual({ fundId: 'zakat', account: 'bank', pence: 10000 });
    expect(lines).toContainEqual({ fundId: 'general', account: 'bank', pence: -300 });
    expect(sum(lines, 'bank')).toBe(9700);
  });
  it('refuses an item that differs from its entry, or a fee that nobody carries', () => {
    const funds = [{ fundId: 'general', pence: 9999 }];
    expect(() => depositLines([{ pence: 10000, feePence: 0, funds }], fees)).toThrow();
    expect(() => depositLines([{ pence: 0, feePence: 0, funds: [] }], fees)).toThrow();
    expect(() => depositLines([{ pence: 9999, feePence: 1, funds }], new Map())).toThrow();
  });
  it('balances in every fund, and equals the money that arrived, whatever is in it', async () => {
    const item = fc
      .array(
        fc.record({
          fundId: fc.constantFrom('zakat', 'general'),
          pence: fc.integer({ min: -9e6, max: 9e6 }),
        }),
        { minLength: 1, maxLength: 3 },
      )
      .chain((funds) =>
        fc.integer({ min: 0, max: 5000 }).map((feePence) => ({
          funds,
          feePence,
          pence: funds.reduce((n, f) => n + f.pence, 0),
        })),
      );
    await fc.assert(
      fc.property(fc.array(item, { minLength: 1, maxLength: 20 }), (items) => {
        const lines = depositLines(items, fees);
        const net = items.reduce((n, i) => n + i.pence - i.feePence, 0);
        expect(sum(lines, 'bank')).toBe(net);
        expect(lines.length === 0 || isBalanced(lines)).toBe(true);
        const back = returnedDeposit(lines);
        expect(sum(back, 'provider')).toBe(net);
        expect(sum(back, 'bank')).toBe(-net);
        expect(back.length === 0 || isBalanced(back)).toBe(true);
      }),
    );
  });
  it('is not balanced when one fund pays for another', () => {
    expect(
      isBalanced([
        { fundId: 'zakat', account: 'bank', pence: -100 },
        { fundId: 'general', account: 'spending', pence: 100 },
      ]),
    ).toBe(false);
    expect(isBalanced([])).toBe(false);
  });
});

describe('a campaign', () => {
  const c = { result: 'approved' as const, opensAt: 10, closesAt: 20, stoppedAt: null };
  it('is open from its first moment until just before its last', () => {
    expect([9, 10, 19, 20].map((now) => campaignState(c, now))).toEqual([
      'not_open',
      'open',
      'open',
      'over',
    ]);
    expect(campaignState({ ...c, stoppedAt: 12 }, 11)).toBe('stopped');
    expect(campaignState({ ...c, result: null }, 15)).toBe('waiting');
    expect(campaignState({ ...c, result: 'refused' }, 15)).toBe('refused');
  });
});

describe('Gift Aid', () => {
  it('uses the words of HMRC with the amount and the charity', () => {
    expect(declarationText(2500, 'Example Trust')).toBe(
      'I want to Gift Aid my donation of £25.00 to Example Trust. I am a UK taxpayer and understand that if I pay less Income Tax and/or Capital Gains Tax in the current tax year than the amount of Gift Aid claimed on all my donations it is my responsibility to pay any difference.',
    );
  });
  it('writes a row the way the schedule wants it', () => {
    const donor = { title: 'Mrs', firstName: 'Amina', lastName: 'Khan-Ali', house: '12a' };
    expect(scheduleRow({ ...donor, postcode: 'LS6 2AB' }, '2027-07-06', 2550)).toEqual([
      'Mrs',
      'Amina',
      'Khan Ali',
      '12a',
      'LS6 2AB',
      '',
      '',
      '06/07/27',
      '25.50',
    ]);
  });
  it('never lets a name start another cell or row', () => {
    const donor = { title: null, firstName: 'A\tB', lastName: 'C\r\nD', house: '1\u2028' };
    const row = scheduleRow({ ...donor, postcode: 'LS6 2AB' }, '2027-07-06', 100);
    expect(row).toHaveLength(9);
    expect(row.join('')).not.toMatch(/[\t\r\n\u2028]/);
    for (const text of ['Amina', '12a', 'Flat 3, 10 High Street', "O'Brien", 'آمنة', 'Ångström'])
      expect(isOneCell(text), text).toBe(true);
    for (const text of [
      'a\tb',
      '\tx',
      'a\nb',
      'a\rb',
      'a\u0000',
      'a\u0085b',
      'a\u2028b',
      'a\u2029b',
    ])
      expect(isOneCell(text), JSON.stringify(text)).toBe(false);
  });
  it('starts no cell with a sign, because a spreadsheet would run it or read on past its end', () => {
    for (const text of ['12a', "'t Hooft", 'O’Brien', 'آمنة', 'রহিমা', '½ Mill Lane'])
      expect(startsPlain(text), text).toBe(true);
    for (const text of ['=1+1', '+44', '-1', '@x', '"1', '"=1+1"', '＝1+1', '＂1', ' =1', '(7)'])
      expect(startsPlain(text), text).toBe(false);
    // Rows from before that rule lose their signs one after the other, until none is left.
    const row = scheduleRow(
      {
        title: '"Mr',
        firstName: '"=1+1"',
        lastName: '=-"Be',
        house: '"=+@"1',
        postcode: 'ZZ1 1ZZ',
      },
      '2027-07-05',
      100,
    );
    expect(row.slice(0, 4)).toEqual(['Mr', '1+1"', 'Be', '1']);
  });
  it('takes no number that is as long as a card number', () => {
    // Thirteen digits is the shortest card number. A house number or a phone number is shorter.
    expect(isOneCell('1'.repeat(12))).toBe(true);
    expect(isOneCell('1'.repeat(13))).toBe(false);
    for (const between of [' ', '-', '.', '/', '  ', ' - ', 'x'])
      expect(isOneCell(['1111', '1111', '1111', '1111'].join(between)), between).toBe(false);
    expect(isOneCell('١'.repeat(13))).toBe(false);
  });
  it('knows a full postcode', () => {
    expect(['ls62ab', ' LS6  2AB ', 'SW1A 1AA'].map(fullPostcode)).toEqual([
      'LS6 2AB',
      'LS6 2AB',
      'SW1A 1AA',
    ]);
    for (const text of ['LS6', '', '12345', 'LS6 2A', '=LS6 2AB'])
      expect(fullPostcode(text)).toBeNull();
  });
});

describe('an explanation', () => {
  it('has at least two words in any language', () => {
    for (const text of ['Bank charges', 'Rent for July', 'رسوم البنك', 'ব্যাংকের খরচ', 'فیس\nبینک'])
      expect(saysSomething(text), text).toBe(true);
    for (const text of [
      '',
      '...',
      'Fine',
      '? ? ?',
      '12 34',
      'a b',
      'ok.',
      '-- --',
      'Interest 2027',
      // Nobody can see these.
      '\u200b\u200b \u200b\u200b',
      '\u2060\u2060 \u2060\u2060',
      '\u00ad\u00ad \ufeff\ufeff',
      ...[
        '\u034f',
        '\u115f',
        '\u1160',
        '\u17b4',
        '\u180b',
        '\u3164',
        '\ufe0f',
        '\uffa0',
        '\u{e0100}',
      ].map((c) => `${c}${c} ${c}${c}`),
    ])
      expect(saysSomething(text), text).toBe(false);
  });
});

describe('rows from a bank', () => {
  it('reads tabs, commas and both kinds of date', () => {
    expect(
      readStatement(
        '2027-07-06\tSTRIPE PAYOUT\t97.00\r\n\n7/7/2027,"Heating, July","-1,250.50"\n08/07/2027,Say ""hi"",1.00',
      ),
    ).toEqual({
      rows: [
        { on: '2027-07-06', text: 'STRIPE PAYOUT', pence: 9700 },
        { on: '2027-07-07', text: 'Heating, July', pence: -125050 },
        { on: '2027-07-08', text: 'Say ""hi""', pence: 100 },
      ],
      wrong: [],
    });
  });
  it('points at every line it cannot read, and never guesses an amount', () => {
    const pasted = [
      'Date,Description,Amount',
      '2027-02-29,Not a day,1.00',
      '2027-07-06,Rent,1,250.50',
      '2027-07-06,,5.00',
      '2027-07-06,Nothing,0.00',
      '2027-07-06,Only two',
    ].join('\n');
    expect(readStatement(pasted)).toEqual({ rows: [], wrong: [1, 2, 3, 4, 5, 6] });
  });
});

describe('the Gift Aid of one claim', () => {
  const share = (...pence: number[]) =>
    giftAidShares(pence.map((p, i) => ({ fundId: `f${String(i)}`, pence: p }))).map((s) => s.pence);
  it('gives the odd penny to the fund that is closest to it', () => {
    expect(share()).toEqual([]);
    expect(share(1000)).toEqual([250]);
    // 10.01 + 10.02 + 10.01 make 30.04, so the claim asks for 7.51.
    expect(share(1001, 1002, 1001)).toEqual([250, 251, 250]);
    // Two that are equally close: the first one, always the same.
    expect(share(1002, 1002)).toEqual([251, 250]);
    expect(share(1, 1, 1)).toEqual([0, 0, 0]);
  });
  it('adds up to what the whole claim asks for', async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 5_000_000 }), { maxLength: 20 }), (pence) => {
        const shares = share(...pence);
        expect(shares.reduce((n, s) => n + s, 0)).toBe(giftAidOn(pence.reduce((n, p) => n + p, 0)));
        shares.forEach((s, i) => {
          expect(Math.abs(s - (pence[i] ?? 0) / 4)).toBeLessThan(1);
        });
      }),
    );
  });
});
