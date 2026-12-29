import type { ReactNode } from 'react';
import type { Viewport } from 'next';
import { connection } from 'next/server';
import { NextIntlClientProvider } from 'next-intl';
import { Demonstration } from '@/components/demonstration';
import { Providers } from '@/components/staff/shell';
import '../globals.css';

export const metadata = {
  icons: { icon: '/icon.svg' },
  robots: { index: false, follow: false },
  formatDetection: { telephone: false, date: false, address: false },
};
export const viewport: Viewport = { themeColor: '#0a3f36' };

/** Rendered for each request, because each page carries its own script nonce. */
export default async function StaffLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en" dir="ltr">
      <body>
        <Demonstration />
        <NextIntlClientProvider>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
