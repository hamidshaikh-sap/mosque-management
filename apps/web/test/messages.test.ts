import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { offered } from '@/i18n/languages';
import ar from '../messages/ar.json';
import bn from '../messages/bn.json';
import en from '../messages/en.json';
import ur from '../messages/ur.json';

type Tree = { [key: string]: string | Tree };
const flat = (tree: Tree, path = ''): [string, string][] =>
  Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string' ? [[path + k, v] as [string, string]] : flat(v, `${path}${k}.`),
  );
/** The names in {braces}, without the words inside a plural. */
const slots = (text: string) =>
  [...text.matchAll(/\{(\w+)(?=[,}])/g)].map((m) => m[1]).filter((n) => n && /^[a-z]/.test(n));
const source = flat(en.messages);

describe.each(
  Object.entries({ ar, ur, bn }) as ['ar' | 'ur' | 'bn', typeof ar | typeof ur | typeof bn][],
)('%s', (locale, file) => {
  const texts = new Map(flat(file.messages));
  it('has every message, no extra ones, and the same slots', () => {
    expect([...texts.keys()].sort()).toEqual(source.map(([k]) => k).sort());
    for (const [key, text] of source)
      expect(new Set(slots(texts.get(key) ?? '')), key).toEqual(new Set(slots(text)));
  });
  it('is understood by the formatter', () => {
    const t = createTranslator({
      locale,
      messages: file.messages,
      onError: (e) => {
        throw e;
      },
    }) as unknown as (key: string, values: Record<string, unknown>) => string;
    const values = {
      minutes: 5,
      hours: 2,
      count: 3,
      time: '14:45',
      date: 'x',
      phone: '1',
      name: 'n',
      number: 2,
      prayer: 'p',
      revision: 8,
      url: 'u',
      weekday: 'w',
      day: 9,
      month: 'm',
      year: 2027,
      from: '21:00',
      until: '08:00',
      confirmed: 1,
      people: 2,
      place: 'z',
      days: 'Mon',
      names: 'n',
      amount: '£1',
      least: '£1',
      most: '£2',
    };
    for (const [key] of source) expect(t(key, values), key).not.toMatch(/[{}]/);
  });
  it('stays hidden until a named person has reviewed it', () => {
    expect(file.review.status).toBe('draft');
    expect(offered(false)).not.toContain(locale);
    expect(offered(true)).toContain(locale);
  });
});
