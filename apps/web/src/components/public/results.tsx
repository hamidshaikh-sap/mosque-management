'use client';
import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { components } from '@mosque/contracts';
import { CURRENT_FOR_MS, HIDE_AFTER_MS, localClockAt, UK_ZONE } from '@mosque/domain';
import { longDate, ltr, slotName, untilText } from '@/lib/format';
import { choose } from '@/lib/chosen';
import { useRecheck } from '@/lib/use-live';
import { FacilityAnswer } from './facilities';

type Item = components['schemas']['DirectoryItem'];

/** The list keeps itself fresh, because "next" stops being true as time passes. */
export function Results({
  query,
  initial,
  nextCursor,
  drawnAt,
}: {
  query: Record<string, string>;
  initial: Item[];
  nextCursor: string | null;
  drawnAt: number;
}) {
  const t = useTranslations();
  const [list, setList] = useState({ items: initial, nextCursor, at: drawnAt });
  const [now, setNow] = useState(drawnAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  const search = new URLSearchParams({ ...query, limit: '20' }).toString();
  useRecheck(
    useCallback(() => {
      const ask = async () => {
        const at = Date.now();
        const response = await fetch(`/v1/public/mosques?${search}`, {
          cache: 'no-store',
          credentials: 'omit',
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json'))
          return;
        const body = (await response.json()) as { items: Item[]; nextCursor: string | null };
        setList({ ...body, at });
        setNow(Date.now());
      };
      // No answer: the list stays and says how old it is.
      ask().catch(() => undefined);
    }, [search]),
  );
  const old = now - list.at >= CURRENT_FOR_MS;
  const more = new URLSearchParams({ ...query, cursor: list.nextCursor ?? '' }).toString();
  return (
    <>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6">
        <h2 className="text-2xl">{t('find.results', { count: list.items.length })}</h2>
        <p className={old ? 'font-semibold' : 'text-quiet'}>
          {old ? t('find.old') : t('find.refresh', { time: ltr(localClockAt(list.at, UK_ZONE)) })}
        </p>
      </div>
      {!list.items.length && (
        <>
          <p>{t('find.noResults')}</p>
          <p className="mt-4">
            <a className="button" href="/">
              {t('find.clear')}
            </a>
          </p>
        </>
      )}
      <ul className="grid gap-4 empty:hidden sm:grid-cols-2 lg:grid-cols-3">
        {list.items.map((m) => (
          <li key={m.slug} className="tile gap-4">
            <div>
              <h3 className="text-xl">
                {/* Picking a mosque here is the choice the site then opens on. */}
                <a
                  href={`/m/${m.slug}`}
                  className="tile-link"
                  onClick={() => choose({ slug: m.slug, name: m.name })}
                >
                  <bdi>{m.name}</bdi>
                </a>
              </h3>
              <p className="flex flex-wrap gap-x-3 text-quiet">
                <bdi>{m.locality}</bdi>
                <span className="clock">{m.outward}</span>
              </p>
              <p className="text-sm text-quiet">{longDate(t, m.localDate)}</p>
            </div>
            <NextTime item={m} now={now} checkedAt={list.at} />
            <dl className="mt-auto grid grid-cols-[1fr_auto] gap-x-3 border-t border-line pt-3 text-[0.95em]">
              {(['womensSpace', 'stepFreeAccess'] as const).map((k) => (
                <div key={k} className="contents">
                  <dt>{t(`facility.${k}`)}</dt>
                  <dd className="text-end">
                    <FacilityAnswer value={m.facilities[k]} />
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      {list.nextCursor && (
        <p className="mt-6">
          <a className="button" href={`/?${more}`}>
            {t('find.more')}
          </a>
        </p>
      )}
    </>
  );
}

function NextTime({ item, now, checkedAt }: { item: Item; now: number; checkedAt: number }) {
  const t = useTranslations();
  const { next, reason, unconfirmedBefore } = item.congregation;
  if (!next?.congregation) {
    const why =
      reason === 'today_not_approved'
        ? 'status.not_approved'
        : reason === 'tomorrow_not_approved'
          ? 'next.tomorrowNotApproved'
          : 'next.nothing';
    return <p>{t(why)}</p>;
  }
  const until = untilText(t, next.congregation.instant, now);
  // Without a fresh answer, a start that has passed or a six-hour-old list says nothing true.
  if (until === null || now - checkedAt >= HIDE_AFTER_MS) return <p>{t('find.old')}</p>;
  return (
    <div>
      <p className="flex flex-wrap items-baseline gap-x-3">
        <time
          dateTime={next.congregation.instant}
          className="clock clock-head text-4xl font-semibold text-pine"
        >
          {next.congregation.local}
        </time>
        <span className="font-semibold">{slotName(t, next)}</span>
      </p>
      <p className="mt-1 flex flex-wrap gap-x-3">
        <span>{t(`time.${next.congregationLabel}`)}</span>
        {next.date !== item.localDate && <span>{t('next.tomorrow')}</span>}
        <span className="font-semibold">{until}</span>
      </p>
      {unconfirmedBefore.map((s) => (
        <p key={`${s.date}${s.kind}${s.seq}`} className="mt-1 text-sm">
          {t('next.unconfirmed', { prayer: slotName(t, s) })}
        </p>
      ))}
    </div>
  );
}
