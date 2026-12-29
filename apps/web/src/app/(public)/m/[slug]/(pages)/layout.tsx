import type { ReactNode } from 'react';
import { Chrome } from '@/components/public/chrome';

export default async function SiteLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <Chrome slug={encodeURIComponent(slug)}>{children}</Chrome>;
}
