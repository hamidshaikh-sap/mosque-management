import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { Chrome } from '@/components/public/chrome';
import { loadSite } from '@/lib/server-api';

type Params = { params: Promise<{ slug: string }> };
/** A mosque's pages name their own app, so "Add to Home Screen" offers the mosque itself. */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const found = await loadSite(slug).catch(() => null);
  if (!found) return {};
  return {
    manifest: `/m/${found.site.slug}/manifest.webmanifest`,
    appleWebApp: { capable: true, title: found.site.name, statusBarStyle: 'default' },
  };
}

export default async function SiteLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  // The page asks the same question and shows its own answer (not found, an outage), so the
  // header only goes without the name.
  const found = await loadSite(slug).catch(() => null);
  return <Chrome site={{ slug, name: found?.site.name ?? '' }}>{children}</Chrome>;
}
