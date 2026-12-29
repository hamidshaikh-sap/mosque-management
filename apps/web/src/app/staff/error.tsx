'use client';

export default function StaffError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main id="main" className="mx-auto grid max-w-3xl justify-items-start gap-4 px-4 py-10">
      <title>Failed · Staff workspace</title>
      <h1 className="text-3xl">This page failed</h1>
      <p>Nothing you had already saved is lost. Try again, or reload the page.</p>
      <button type="button" className="button" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
