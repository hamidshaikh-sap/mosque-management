import { getTranslations } from 'next-intl/server';

export async function GET() {
  const name = (await getTranslations('app'))('name');
  return Response.json(
    {
      name,
      short_name: name,
      start_url: '/today',
      scope: '/',
      display: 'standalone',
      background_color: '#fafaf4',
      theme_color: '#0a3f36',
      icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
    },
    { headers: { 'content-type': 'application/manifest+json' } },
  );
}
