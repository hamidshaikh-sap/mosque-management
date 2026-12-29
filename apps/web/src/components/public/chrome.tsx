import type { ReactNode } from 'react';
import { cookies, headers } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';
import { NAMES, directionOf, offered } from '@/i18n/languages';
import { settings } from '@/lib/settings';
import { MosqueSwitch } from './mosque-switch';
import { Star } from './star';
import { TextSize } from './text-size';

/**
 * Header and, once a mosque is in view, its own menu. Without a mosque there is nothing to
 * navigate: the page is the search, and the header says which mosque the site opens on.
 */
export async function Chrome({
  site,
  children,
}: {
  site?: { slug: string; name: string };
  children: ReactNode;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const path = new URL((await headers()).get('x-path') ?? '/', 'http://local');
  const large = (await cookies()).get('text')?.value === 'large';
  const languages = offered(settings().SHOW_DRAFT_TRANSLATIONS === 'true');
  const base = site ? `/m/${encodeURIComponent(site.slug)}` : '';
  const links = site
    ? ([
        [base, 'today'],
        [`${base}/visit`, 'visit'],
        [`${base}/events`, 'events'],
        [`${base}/contact`, 'contact'],
        ...(settings().ASSISTANT === 'on' ? [[`${base}/ask`, 'ask'] as const] : []),
      ] as const)
    : [];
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
      <header className="on-pine no-print bg-pine text-cream">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:px-6">
          <a
            href={site ? base : '/'}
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
        <div className={site ? 'border-t border-cream/15' : undefined}>
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-1.5 empty:hidden sm:px-6">
            {/* On the mosque's own first page its name is the heading just below. */}
            {site && path.pathname !== base && (
              <p className="font-head text-lg font-semibold">
                <bdi>{site.name}</bdi>
              </p>
            )}
            <MosqueSwitch {...(site?.name ? { here: site } : {})} />
          </div>
          {links.length > 0 && (
            <nav aria-label={t('nav.label')} className="mx-auto max-w-6xl px-2 sm:px-4">
              {/* One row that scrolls sideways on a phone, so the page does not start lower. */}
              <ul className="flex gap-1 overflow-x-auto pb-2">
                {links.map(([href, key]) => (
                  <li key={key} className="shrink-0">
                    <a
                      href={href}
                      {...(path.pathname === href
                        ? { 'aria-current': 'page' as const }
                        : // An event belongs under the events of its mosque.
                          key === 'events' && path.pathname.startsWith(`${href}/`)
                          ? { 'aria-current': 'true' as const }
                          : {})}
                      className="tab"
                    >
                      {t(`nav.${key}`)}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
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
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="mb-5 text-3xl sm:text-4xl">{title}</h1>
      {children}
    </div>
  );
}
