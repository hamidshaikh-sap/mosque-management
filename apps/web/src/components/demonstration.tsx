import { settings } from '@/lib/settings';

/**
 * Somebody may open a public try-out from a link and take its times for real ones. So every page,
 * the hall screen and the printed sheet carry this line. English only, like the try-out itself.
 */
export function Demonstration() {
  if (settings().DEMONSTRATION !== 'true') return null;
  return (
    <aside
      aria-label="Demonstration"
      lang="en"
      dir="ltr"
      className="demonstration border-b-2 border-ink bg-gold px-4 py-1 text-center text-base leading-snug text-ink"
    >
      <strong>Demonstration.</strong> These mosques, people and prayer times are invented. Do not
      use them.
    </aside>
  );
}
