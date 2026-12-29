'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { focusManager } from '@tanstack/react-query';
import { PageHead } from './kit';

/** Ten minutes without a touch, and nobody may be there any more. */
const AWAY_MS = 10 * 60_000;
/** What only a person does. A page also scrolls by itself, when something on it changes. */
const SIGNS = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;

/**
 * Names, numbers and notes, hidden when nobody uses the page. What was typed stays. The page also
 * stops asking the service, so the sign-in ends by itself as it does everywhere else.
 */
export function Private({ title, children }: { title: string; children: ReactNode }) {
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (away) {
      focusManager.setFocused(false);
      // Coming back counts as looking at the page again, so everything old is asked for anew.
      return () => focusManager.setFocused(undefined);
    }
    let last = Date.now();
    const isAway = () => Date.now() - last >= AWAY_MS;
    const look = () => {
      if (isAway()) setAway(true);
    };
    const used = () => {
      // After a long sleep the first touch comes before the timer.
      if (isAway()) setAway(true);
      else last = Date.now();
    };
    const timer = setInterval(look, 10_000);
    for (const sign of SIGNS) addEventListener(sign, used, { capture: true, passive: true });
    return () => {
      clearInterval(timer);
      for (const sign of SIGNS) removeEventListener(sign, used, { capture: true });
    };
  }, [away]);
  return (
    <>
      {away && (
        <>
          <PageHead title={title}>
            Hidden, because nobody used this page for ten minutes. What you typed is still here.
          </PageHead>
          <button type="button" className="button button-main" onClick={() => setAway(false)}>
            Show it again
          </button>
        </>
      )}
      <div hidden={away}>{children}</div>
    </>
  );
}
