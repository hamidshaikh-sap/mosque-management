import { SignIn } from '@/components/staff/sign-in';

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ problem?: string | string[] }>;
}) {
  const { problem } = await searchParams;
  return (
    <main id="main" className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <SignIn problem={typeof problem === 'string' ? problem : ''} />
    </main>
  );
}
