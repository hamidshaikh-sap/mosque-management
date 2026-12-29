import type { LANGUAGES } from '@mosque/contracts/languages';

export type Language = (typeof LANGUAGES)[number];
/** Each language in its own words. */
export const NAMES: Record<Language, string> = {
  en: 'English',
  ar: 'العربية',
  ur: 'اردو',
  bn: 'বাংলা',
};
export const directionOf = (language: Language) =>
  language === 'ar' || language === 'ur' ? 'rtl' : 'ltr';
