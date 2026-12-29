import { headers } from 'next/headers';
import { CURRENT_FOR_MS, MAX_CLOCK_SKEW_MS, screenState } from '@mosque/domain';
import type { DayCheck } from '@/lib/live-days';

const RULE = `(function(d,n){var c=+d.checked;if(n>=+d.hide||n-c>=${CURRENT_FOR_MS}||c-n>${MAX_CLOCK_SKEW_MS})document.documentElement.setAttribute('data-old','')})(document.currentScript.dataset,Date.now())`;

/**
 * Runs while the page is read, before anything is drawn. A page that comes out of a store or the
 * back button may be hours old, and its times must not flash up while the rest is loading.
 */
export async function OldGuard({ check, zone }: { check: DayCheck | undefined; zone: string }) {
  if (!check?.doc) return null;
  const { hideAt } = screenState({
    now: check.serverTime,
    lastVerifiedAt: check.serverTime,
    date: check.date,
    zone,
    sourceExpiresAt: check.doc.sourceExpiresAt ? Date.parse(check.doc.sourceExpiresAt) : null,
    clockTrusted: true,
  });
  return (
    <script
      nonce={(await headers()).get('x-nonce') ?? undefined}
      data-checked={check.serverTime}
      data-hide={hideAt}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: RULE }}
    />
  );
}
