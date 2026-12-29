import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';
import { MyChild } from '@/components/public/my-child';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('children'))('title'), robots: { index: false } };
}

export default async function ChildPage({ params }: { params: Promise<{ childId: string }> }) {
  const { childId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(childId)) notFound();
  return (
    <Sheet title={(await getTranslations('children'))('title')}>
      <MyChild childId={childId} />
    </Sheet>
  );
}
