import { LANGUAGES } from '@mosque/contracts/languages';
import ar from '../../messages/ar.json';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';
import ur from '../../messages/ur.json';
import type { Language } from './names';

export { directionOf, NAMES, type Language } from './names';
export type Messages = typeof en;

const FILES = { en, ar, ur, bn } as unknown as Record<
  Language,
  { review: { status: string }; messages: Messages['messages'] }
>;
/** A language is offered once a named person has reviewed it, or where drafts are switched on. */
export const offered = (showDrafts: boolean): Language[] =>
  LANGUAGES.filter((l) => showDrafts || FILES[l].review.status === 'reviewed');

export const messagesFor = (language: Language) => FILES[language].messages;
