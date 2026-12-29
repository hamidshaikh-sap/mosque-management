import { headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { UK_ZONE } from '@mosque/domain';
import { settings } from '@/lib/settings';
import { messagesFor, offered } from './languages';

/** The proxy has already chosen the language; this only refuses one that is not offered. */
export default getRequestConfig(async () => {
  const asked = (await headers()).get('x-language');
  const list = offered(settings().SHOW_DRAFT_TRANSLATIONS === 'true');
  const locale = list.find((l) => l === asked) ?? 'en';
  return { locale, messages: messagesFor(locale), timeZone: UK_ZONE };
});
