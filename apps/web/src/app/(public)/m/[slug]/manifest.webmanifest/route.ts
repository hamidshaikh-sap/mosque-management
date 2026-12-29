import { getLocale } from 'next-intl/server';
import { directionOf } from '@/i18n/languages';
import { APP_ICONS } from '@/lib/app-icons';
import { loadSite } from '@/lib/server-api';

/**
 * One mosque as an app on a home screen: its own name under the icon, opening on its own times.
 * Each mosque has its own id, so a family can keep two mosques side by side.
 */
export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { site } = await loadSite((await params).slug);
  const locale = await getLocale();
  const start = `/m/${site.slug}`;
  return Response.json(
    {
      id: start,
      name: site.name,
      short_name: site.name,
      start_url: start,
      // Links to other mosques and to the search stay inside the app.
      scope: '/',
      display: 'standalone',
      lang: locale,
      dir: directionOf(locale),
      background_color: '#151515',
      theme_color: '#0a3f36',
      icons: APP_ICONS,
    },
    { headers: { 'content-type': 'application/manifest+json' } },
  );
}
