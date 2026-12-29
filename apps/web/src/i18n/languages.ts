import { LANGUAGES } from '@mosque/contracts/languages';
import ar from '../../messages/ar.json';
import bn from '../../messages/bn.json';
import en from '../../messages/en.json';
import ur from '../../messages/ur.json';

export type Language = (typeof LANGUAGES)[number];
export type Messages = typeof en;

const FILES = { en, ar, ur, bn } as unknown as Record<
  Language,
  { review: { status: string }; messages: Messages['messages'] }
>;
/** Each language in its own words. */
export const NAMES: Record<Language, string> = {
  en: 'English',
  ar: 'العربية',
  ur: 'اردو',
  bn: 'বাংলা',
};
export const directionOf = (language: Language) =>
  language === 'ar' || language === 'ur' ? 'rtl' : 'ltr';

/** A language is offered once a named person has reviewed it, or where drafts are switched on. */
export const offered = (showDrafts: boolean): Language[] =>
  LANGUAGES.filter((l) => showDrafts || FILES[l].review.status === 'reviewed');

export const messagesFor = (language: Language) => FILES[language].messages;
