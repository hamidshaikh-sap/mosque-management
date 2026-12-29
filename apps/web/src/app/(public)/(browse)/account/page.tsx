import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Account } from '@/components/public/account';
import { Sheet } from '@/components/public/chrome';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('account'))('title'), robots: { index: false } };
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ at?: string | string[] }>;
}) {
  const { at } = await searchParams;
  const slug = typeof at === 'string' && /^[a-z0-9-]{1,60}$/.test(at) ? at : null;
  return (
    <Sheet title={(await getTranslations('account'))('title')}>
      <Account slug={slug} />
    </Sheet>
  );
}
