import { pounds } from '@mosque/domain';
import { ltr } from './format';
import type { Shape } from './staff-api';

export type Campaign = Shape<'Giving'>['campaigns'][number];

/** £12.50, or £12 when there are no pence, kept left to right in every language. */
export const money = (pence: number) => ltr(pounds(pence).replace(/\.00$/, ''));

/**
 * The reference of a gift stays in this tab until it is hidden or the tab closes, so that somebody
 * who comes back from the payment page does not have to type it.
 */
const place = (slug: string) => `gift:${slug}`;
export const keepReference = (slug: string, reference: string | null) => {
  try {
    if (reference) sessionStorage.setItem(place(slug), reference);
    else sessionStorage.removeItem(place(slug));
  } catch {
    // This browser keeps nothing. The page has asked them to write the reference down.
  }
};
export const keptReference = (slug: string): string | null => {
  try {
    return sessionStorage.getItem(place(slug));
  } catch {
    return null;
  }
};

/**
 * How long to wait before asking again whether a gift arrived. Many people may give at once from
 * one mosque's connection, which can ask only so often.
 */
export const nextLook = (looks: number): number => {
  const seconds = [2, 3, 5, 10, 20][Math.max(0, looks - 1)] ?? 30;
  return seconds * 1000;
};
