import Link from 'next/link';

export default function NotFound() {
  return (
    <main id="main" className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <title>Not found · Staff workspace</title>
      <h1 className="text-3xl">There is no page at this address</h1>
      <p className="my-4">The link may be old. Start from your list of mosques.</p>
      <Link className="button" href="/">
        See your mosques
      </Link>
    </main>
  );
}
