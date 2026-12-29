'use client';
import { useEffect, type ReactNode } from 'react';
import { WAY_OUT } from '@/lib/helplines';

/** A quick way out when somebody walks in. It stays on the screen while the page scrolls. */
export function LeavePage({ children }: { children: ReactNode }) {
  useEffect(() => {
    // Going back must not bring up what was typed or shown here before.
    const again = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    addEventListener('pageshow', again);
    return () => removeEventListener('pageshow', again);
  }, []);
  return (
    <p className="leave-bar no-print sticky top-0 z-10 -mx-4 border-b border-line bg-cream px-4 py-2 text-end sm:-mx-6 sm:px-6">
      <a
        className="button button-danger bg-alert text-cream hover:bg-ink"
        href={WAY_OUT}
        rel="noreferrer"
        onClick={(event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          // The next page may need a moment. This one is gone at once.
          document.body.hidden = true;
          location.replace(WAY_OUT);
        }}
      >
        {children}
      </a>
    </p>
  );
}
