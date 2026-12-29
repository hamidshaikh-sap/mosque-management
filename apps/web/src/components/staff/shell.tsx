'use client';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useSelectedLayoutSegments } from 'next/navigation';
import { QueryClientProvider } from '@tanstack/react-query';
import { api, ask, createQueryClient, useMe, useSession, useWrite } from '@/lib/staff-api';
import { Refusal } from './kit';
import { SignIn } from './sign-in';
import { Star } from '../public/star';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function Bar({ children }: { children?: ReactNode }) {
  return (
    <header className="on-pine no-print bg-pine text-cream">
      <div className="mx-auto flex max-w-6xl items-center gap-x-4 px-4 py-2 sm:px-6">
        <Link
          href="/"
          className="me-auto flex min-h-11 items-center gap-2 font-head font-semibold no-underline"
        >
          <Star className="size-5 text-gold" />
          <span>
            Staff<span className="sr-only sm:not-sr-only"> workspace</span>
          </span>
        </Link>
        {children}
      </div>
    </header>
  );
}

/** Nothing inside renders until the service has said who is signed in. */
export function Workspace({ children }: { children: ReactNode }) {
  const session = useSession();
  if (session.isPending)
    return (
      <>
        <Bar />
        <main id="main" className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <p role="status" className="text-quiet">
            Loading…
          </p>
        </main>
      </>
    );
  if (session.data === undefined)
    return (
      <>
        <Bar />
        <main id="main" className="mx-auto grid max-w-3xl justify-items-start gap-3 px-4 py-8">
          <title>Not reachable · Staff workspace</title>
          <h1 className="text-2xl">The workspace cannot be reached</h1>
          <Refusal error={session.error} />
          <p>
            Visitors keep the last approved times on screen for a while. For anything urgent, change
            the paper board and the office message first.
          </p>
          <button type="button" className="button" onClick={() => void session.refetch()}>
            Try again
          </button>
        </main>
      </>
    );
  if (session.data === null)
    return (
      <>
        <Bar />
        <main id="main" className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
          <SignIn problem={null} />
        </main>
      </>
    );
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-10 focus:bg-cream focus:p-3"
      >
        Skip to the main content
      </a>
      <Bar>
        <Person />
      </Bar>
      {children}
    </>
  );
}

function Person() {
  const me = useMe();
  const leave = useWrite(() => ask(api.POST('/v1/auth/logout')), {
    done: ({ redirectTo }) => location.assign(redirectTo ?? '/sign-in?problem=signed_out'),
  });
  return (
    <>
      <span className="max-w-28 truncate sm:max-w-none">{me.displayName}</span>
      <button
        type="button"
        className="min-h-11 shrink-0 underline underline-offset-4"
        onClick={() => leave.mutate(undefined)}
      >
        {leave.isPending ? 'Signing out…' : 'Sign out'}
      </button>
      {leave.isError && <span role="alert">Sign-out failed. Close the browser.</span>}
    </>
  );
}

/** The mosque in the address, with what this person may do there. */
export function useSite() {
  const { mosqueId } = useParams<{ mosqueId: string }>();
  const site = useMe().sites.find((s) => s.mosqueId === mosqueId);
  if (!site) throw new Error('This page needs a mosque this person works for.');
  return {
    ...site,
    base: `/sites/${site.mosqueId}`,
    may: (p: (typeof site.permissions)[number]) => site.permissions.includes(p),
  };
}

const PAGES = [
  ['', 'Today', 'site:read'],
  ['timetable', 'Timetable', 'timetable:read'],
  ['notices', 'Notices', 'content:read'],
  ['events', 'Events', 'content:read', 'community'],
  ['bookings', 'Bookings', 'participation:manage', 'community'],
  ['shifts', 'Shifts', 'shifts:manage', 'community'],
  ['rooms', 'Rooms', 'facilities:use', 'operations'],
  ['equipment', 'Equipment', 'facilities:use', 'operations'],
  ['repairs', 'Repairs', 'facilities:use', 'operations'],
  ['appointments', 'Appointments', 'appointments:manage', 'operations'],
  ['report', 'Monthly review', 'reports:read', 'operations'],
  ['classes', 'Classes', 'education:safeguard', 'education'],
  ['teaching', 'Your classes', 'education:teach', 'education'],
  ['help', 'Private help', 'care:triage', 'care'],
  ['cases', 'Your cases', 'care:work', 'care'],
  ['reviews', 'Case reviews', 'care:review', 'care'],
  // No service here: refunds, deposits and claims go on after giving is switched off.
  ['money', 'Money', 'finance:read'],
  ['details', 'Mosque details', 'site:profile'],
  ['people', 'People', 'site:grants'],
  ['services', 'Services', 'site:modules'],
  ['record', 'Record', 'site:audit'],
] as const;
/** Pages that belong to another one in the list. */
const UNDER: Record<string, string> = { drafts: 'timetable', children: 'classes' };

export function SiteFrame({ children }: { children: ReactNode }) {
  const { mosqueId } = useParams<{ mosqueId: string }>();
  const [open = ''] = useSelectedLayoutSegments();
  const me = useMe();
  const site = me.sites.find((s) => s.mosqueId === mosqueId);
  if (!site)
    return (
      <main id="main" className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <title>No access · Staff workspace</title>
        <h1 className="text-2xl">You do not work at this mosque</h1>
        <p className="my-3">
          Your access may have ended, or the address is wrong. Ask the mosque’s site administrator.
        </p>
        <Link className="button" href="/">
          See your mosques
        </Link>
      </main>
    );
  return (
    <>
      <div className="on-pine no-print border-t border-cream/25 bg-pine text-cream">
        <nav aria-label={site.name} className="mx-auto max-w-6xl px-4 pt-3 sm:px-6">
          <p className="flex flex-wrap items-baseline gap-x-4 font-head text-xl font-semibold">
            {site.name}
            {me.sites.length > 1 && (
              <Link href="/" className="font-body text-base font-normal">
                Change mosque
              </Link>
            )}
          </p>
          <ul className="-mx-3 mt-1 flex flex-wrap">
            {PAGES.filter(
              ([, , p, service]) =>
                site.permissions.includes(p) && (!service || site.services.includes(service)),
            ).map(([path, name]) => {
              const here = open === path || UNDER[open] === path;
              return (
                <li key={path}>
                  <Link
                    href={`/sites/${mosqueId}${path && `/${path}`}`}
                    {...(here ? { 'aria-current': 'page' as const } : {})}
                    className={`flex min-h-11 items-center border-b-4 px-3 no-underline hover:underline ${here ? 'border-gold font-semibold' : 'border-transparent'}`}
                  >
                    {name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
      <Main>{children}</Main>
    </>
  );
}

export function Main({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      {children}
    </main>
  );
}

const INVITED: Record<string, [string, 'good' | 'alert']> = {
  accepted: ['Your invitation was accepted. Your new access is listed here.', 'good'],
  invalid: [
    'This invitation was already used, cancelled or has expired. Ask for a new one.',
    'alert',
  ],
  other_email: [
    'This invitation was sent to a different email address. Sign in with that address, or ask for a new invitation.',
    'alert',
  ],
  needs_mfa: [
    'This invitation needs a second sign-in step. Set one up with your sign-in provider, then open the link again.',
    'alert',
  ],
};
/** Read once, after an invitation link. Reloading the page does not repeat it. */
export function useInvitationResult() {
  const [result, setResult] = useState<(typeof INVITED)[string] | null>(null);
  useEffect(() => {
    const url = new URL(location.href);
    const found = INVITED[url.searchParams.get('invitation') ?? ''];
    if (!found) return;
    setResult(found);
    url.searchParams.delete('invitation');
    window.history.replaceState(window.history.state, '', url);
  }, []);
  return result;
}
