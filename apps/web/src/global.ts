import type { Language, Messages } from '@/i18n/languages';

declare module 'next-intl' {
  interface AppConfig {
    Locale: Language;
    Messages: Messages['messages'];
  }
}
