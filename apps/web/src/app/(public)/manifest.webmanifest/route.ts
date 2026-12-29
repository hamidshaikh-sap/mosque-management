import { getTranslations } from 'next-intl/server';
import { APP_ICONS } from '@/lib/app-icons';

export async function GET() {
  const name = (await getTranslations('app'))('name');
  return Response.json(
    {
      name,
      short_name: name,
      // The first page opens on the visitor's chosen mosque, or asks for one.
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#fafaf4',
      theme_color: '#0a3f36',
      icons: APP_ICONS,
    },
    { headers: { 'content-type': 'application/manifest+json' } },
  );
}
