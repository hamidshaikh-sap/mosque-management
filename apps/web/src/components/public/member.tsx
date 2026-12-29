'use client';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { AskFirst } from '@/components/ask-first';
import { createQueryClient, Refused, signInLink, useSession, type Me } from '@/lib/staff-api';

/** Needed around every part of a page that asks the service again. */
export function Fresh({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** Why something did not work, in the visitor's language. */
export function Trouble({ error }: { error: unknown }) {
  const t = useTranslations('problem');
  const locale = useLocale();
  if (!error) return null;
  const { code, detail } = error instanceof Refused ? error : { code: 'other', detail: '' };
  return (
    <p role="alert" className="my-3 border-s-4 border-alert bg-alert-paper px-4 py-3">
      {t.has(code as 'other')
        ? t(code as 'other')
        : // The service writes in English only.
          locale === 'en' && detail
          ? detail
          : t('other')}
    </p>
  );
}

export function Loading() {
  return (
    <p role="status" className="min-h-24 text-quiet">
      {useTranslations('account')('loading')}
    </p>
  );
}

/** Shows its content to a signed-in person, and a way to sign in to anyone else. */
export function SignedIn({
  invite,
  help,
  children,
}: {
  invite: string;
  help?: ReactNode;
  children: (me: Me) => ReactNode;
}) {
  const t = useTranslations();
  const session = useSession();
  if (session.isPending) return <Loading />;
  if (session.data === undefined)
    return (
      <>
        <Trouble error={session.error} />
        <button type="button" className="button" onClick={() => void session.refetch()}>
          {t('app.retry')}
        </button>
      </>
    );
  if (session.data === null)
    return (
      <>
        <a className="button button-main" href={signInLink()}>
          {invite}
        </a>
        {help}
      </>
    );
  return children(session.data);
}

export function Ask(props: Omit<ComponentProps<typeof AskFirst>, 'working' | 'problem'>) {
  const t = useTranslations('account');
  return (
    <AskFirst {...props} working={t('loading')} problem={(error) => <Trouble error={error} />} />
  );
}

export function ShowMore({
  query,
  children,
}: {
  query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown };
  children: ReactNode;
}) {
  const t = useTranslations('account');
  if (!query.hasNextPage) return null;
  return (
    <button type="button" className="button mt-4" onClick={() => void query.fetchNextPage()}>
      {query.isFetchingNextPage ? t('loading') : children}
    </button>
  );
}
