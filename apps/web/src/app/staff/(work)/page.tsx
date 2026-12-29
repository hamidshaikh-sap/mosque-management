'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Note, PageHead, Panel } from '@/components/staff/kit';
import { Main, useInvitationResult } from '@/components/staff/shell';
import { signInLink, useMe } from '@/lib/staff-api';

export default function Home() {
  const me = useMe();
  const router = useRouter();
  const invitation = useInvitationResult();
  const [only] = me.sites;
  // Most people work at one mosque. They start there, unless there is something to read here.
  const straight =
    only && me.sites.length === 1 && !me.operators.length && !me.network.length && me.mfa
      ? `/sites/${only.mosqueId}`
      : null;
  useEffect(() => {
    if (straight && !invitation && !location.search.includes('invitation='))
      router.replace(straight);
  }, [straight, invitation, router]);
  const nothing = !me.sites.length && !me.operators.length && !me.network.length;
  return (
    <Main>
      <PageHead title={`Assalamu alaikum, ${me.displayName}`} />
      {invitation && (
        <div className="mb-6">
          <Note tone={invitation[1]}>{invitation[0]}</Note>
        </div>
      )}
      {!me.mfa && (
        <div className="mb-6">
          <Note tone="alert">
            <p>
              You signed in with one step. Everything here needs two, such as a password and a phone
              app. Set up the second step with your sign-in provider, then sign in again.
            </p>
            <a className="button mt-3" href={signInLink({ stepUp: '1' })}>
              Sign in again
            </a>
          </Note>
        </div>
      )}
      {nothing && me.mfa && (
        <Panel title="You have no access yet">
          <p>
            Ask a site administrator at your mosque for an invitation link. If you had access
            before, it may have ended: access lasts one year at most.
          </p>
        </Panel>
      )}
      <Choices
        title="Your mosques"
        items={me.sites.map((s) => ({ href: `/sites/${s.mosqueId}`, name: s.name }))}
      />
      <Choices
        title="Organisations you manage"
        items={me.operators.map((o) => ({ href: `/operators/${o.orgId}`, name: o.name }))}
      />
      <Choices
        title="The network"
        items={me.network.length ? [{ href: '/network', name: 'Operators and mosques' }] : []}
      />
    </Main>
  );
}

function Choices({ title, items }: { title: string; items: { href: string; name: string }[] }) {
  if (!items.length) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-2 text-xl">{title}</h2>
      <ul className="border-t border-line">
        {items.map(({ href, name }) => (
          <li key={href} className="border-b border-line">
            <Link
              href={href}
              className="flex min-h-14 items-center text-lg font-semibold underline-offset-4"
            >
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
