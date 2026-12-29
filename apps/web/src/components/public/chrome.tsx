import type { ReactNode } from 'react';
import { cookies, headers } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';
import { NAMES, directionOf, offered } from '@/i18n/languages';
import { settings } from '@/lib/settings';
import { Star } from './star';
import { TextSize } from './text-size';

/** Header, navigation and footer. With a mosque, every link stays with that mosque. */
export async function Chrome({ slug, children }: { slug?: string; children: ReactNode }) {
  const t = await getTranslations();
  const locale = await getLocale();
  const path = new URL((await headers()).get('x-path') ?? '/', 'http://local');
  const large = (await cookies()).get('text')?.value === 'large';
  const languages = offered(settings().SHOW_DRAFT_TRANSLATIONS === 'true');
  const base = slug ? `/m/${slug}` : '';
  const links = [
    ['/', 'find'],
    [slug ? base : '/today', 'today'],
    [`${base}/visit`, 'visit'],
    [`${base}/events`, 'events'],
    [`${base}/contact`, 'contact'],
  ] as const;
  const inLanguage = (language: string) => {
    const query = new URLSearchParams(path.search);
    query.set('lang', language);
    return `${path.pathname}?${query.toString()}`;
  };
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-10 focus:bg-cream focus:p-3"
      >
        {t('app.skip')}
      </a>
      <header className="on-pine no-print border-b border-cream/25 bg-pine text-cream">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:px-6 sm:py-3">
          <a
            href="/"
            className="me-auto flex min-h-11 items-center gap-2 font-head font-semibold no-underline"
          >
            <Star className="size-5 text-gold" />
            {t('app.name')}
          </a>
          <TextSize large={large} />
          {languages.length > 1 && (
            <ul aria-label={t('app.language')} className="-mx-2 flex flex-wrap gap-x-1 sm:mx-0">
              {languages.map((l) => (
                <li key={l}>
                  <a
                    href={inLanguage(l)}
                    lang={l}
                    dir={directionOf(l)}
                    hrefLang={l}
                    {...(l === locale ? { 'aria-current': 'true' as const } : {})}
                    className="inline-flex min-h-11 items-center px-2 no-underline hover:underline aria-[current]:font-bold aria-[current]:underline"
                  >
                    {NAMES[l]}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <nav aria-label={t('nav.label')} className="mx-auto max-w-5xl px-2.5 sm:px-4">
          <ul className="flex flex-wrap">
            {links.map(([href, key]) => (
              <li key={key}>
                <a
                  href={href}
                  {...(path.pathname === href
                    ? { 'aria-current': 'page' as const }
                    : // An event belongs under the events of its mosque.
                      key === 'events' && path.pathname.startsWith(`${href}/`)
                      ? { 'aria-current': 'true' as const }
                      : {})}
                  className="inline-flex min-h-11 items-center border-b-3 border-transparent px-1.5 text-[0.94em] no-underline sm:px-2 sm:text-base hover:border-cream/50 aria-[current]:border-gold aria-[current]:font-semibold"
                >
                  {t(`nav.${key}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="outline-none">
        {children}
      </main>
    </>
  );
}

/** The plain page body under the header. */
export function Sheet({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <h1 className="mb-5 text-3xl">{title}</h1>
      {children}
    </div>
  );
}
