import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Sheet } from '@/components/public/chrome';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('signIn'))('title'), robots: { index: false } };
}
const PROBLEMS = ['expired', 'failed', 'unavailable', 'signed_out'] as const;

/** Where a sign-in ends when it did not work. A sign-in that worked goes back to its own page. */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ problem?: string | string[] }>;
}) {
  const t = await getTranslations('signIn');
  const { problem } = await searchParams;
  const known = PROBLEMS.find((p) => p === problem);
  return (
    <Sheet title={t('title')}>
      {known && (
        <p
          role="alert"
          className={`mb-4 border-s-4 px-4 py-3 ${known === 'signed_out' ? 'border-gold bg-paper' : 'border-alert bg-alert-paper'}`}
        >
          {t(`problem.${known}`)}
        </p>
      )}
      <p className="mb-4">{t('help')}</p>
      <a className="button button-main" href="/v1/auth/login?returnTo=/account">
        {t('button')}
      </a>
    </Sheet>
  );
}
