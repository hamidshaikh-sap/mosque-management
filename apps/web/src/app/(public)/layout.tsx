import type { ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { Demonstration } from '@/components/demonstration';
import { directionOf } from '@/i18n/languages';
import '../globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const name = (await getTranslations('app'))('name');
  return {
    title: { default: name, template: `%s · ${name}` },
    manifest: '/manifest.webmanifest',
    icons: { icon: '/icon.svg' },
    formatDetection: { telephone: false, date: false, address: false },
  };
}
export const viewport: Viewport = { themeColor: '#0a3f36' };

export default async function PublicLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const large = (await cookies()).get('text')?.value === 'large';
  return (
    // An inline guard may mark this element before React starts.
    <html
      lang={locale}
      dir={directionOf(locale)}
      data-text={large ? 'large' : 'normal'}
      suppressHydrationWarning
    >
      <body>
        <Demonstration />
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
