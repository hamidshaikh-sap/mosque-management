/**
 * The network's star is two squares, one turned. Here it says how far a decision has come:
 * one square when one person has acted, the whole star when a second person agreed.
 */
export type SealState = 'full' | 'half' | 'empty' | 'gone';

export function Seal({ state, className = '' }: { state: SealState; className?: string }) {
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 2 };
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={`inline-block shrink-0 ${className}`}>
      {state === 'full' && (
        <path
          fill="currentColor"
          d="M12 0l3.5 3.5h5v5L24 12l-3.5 3.5v5h-5L12 24l-3.5-3.5h-5v-5L0 12l3.5-3.5v-5h5z"
        />
      )}
      {state === 'half' && <rect x="4.5" y="4.5" width="15" height="15" {...line} />}
      {state === 'empty' && (
        <path {...line} strokeDasharray="2.5 3" d="M12 2.5L21.5 12 12 21.5 2.5 12z" />
      )}
      {state === 'gone' && <path {...line} d="M4.5 4.5h15v15h-15zM4.5 19.5l15-15" />}
    </svg>
  );
}
