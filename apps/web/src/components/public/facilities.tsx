import { useTranslations } from 'next-intl';
import { Check, CircleHelp, X } from 'lucide-react';
import type { PublicSite } from '@/lib/server-api';

type Answer = 'yes' | 'no' | 'unknown';
const ICONS = { yes: Check, no: X, unknown: CircleHelp };

/** The word carries the answer; the icon and colour only repeat it. */
export function FacilityAnswer({ value }: { value: Answer }) {
  const t = useTranslations('facility');
  const Icon = ICONS[value];
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-semibold ${value === 'yes' ? 'text-leaf' : value === 'no' ? 'text-alert' : 'text-quiet'}`}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {t(value)}
    </span>
  );
}

export function FacilityList({ facilities }: { facilities: PublicSite['facilities'] }) {
  const t = useTranslations('facility');
  return (
    <dl className="divide-y divide-line border-y border-line">
      {(Object.keys(facilities) as (keyof typeof facilities)[]).map((k) => (
        <div key={k} className="flex flex-wrap justify-between gap-x-4 py-2">
          <dt>{t(k)}</dt>
          <dd>
            <FacilityAnswer value={facilities[k]} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
