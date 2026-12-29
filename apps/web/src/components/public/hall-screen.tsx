'use client';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { localClockAt } from '@mosque/domain';
import { longDate } from '@/lib/format';
import { keepPages } from '@/lib/saved';
import type { PublicNotice, PublicSite } from '@/lib/server-api';
import { useLive, useNotices, type LiveProps } from '@/lib/use-live';
import { DayLine } from './day-line';
import { NextPanel } from './next-panel';
import { NoticeList } from './notices';
import { StatusLine } from './status-line';
import { TimesTable } from './times-table';

/** The screen in the hall. Read across a room, with nothing to press and no sign-in. */
export function HallScreen({
  site,
  live,
  notices,
}: {
  site: PublicSite;
  live: LiveProps;
  notices: PublicNotice[];
}) {
  const t = useTranslations();
  const { view, missed } = useLive(live, true);
  const urgent = useNotices(site.slug, useLocale(), notices, view.now, live.drawnAt).filter(
    (n) => n.urgent,
  );
  useAwake();
  useEffect(() => void keepPages([`/m/${site.slug}/display`]), [site.slug]);

  // A new day is a safe moment to pick up a newer version of the page, if the server is there.
  const opened = useRef(view.date);
  const fresh = view.status === 'current' || view.status === 'empty';
  useEffect(() => {
    if (view.date !== opened.current && fresh && !missed) location.reload();
  }, [view.date, fresh, missed]);

  const doc = view.doc;
  const screen = useFit(
    [view.date, view.status, view.reason, doc?.revision, ...urgent.map((n) => n.id)].join(),
  );
  return (
    <main
      ref={screen}
      className="on-pine flex min-h-[calc(100dvh-var(--above,0px))] flex-col bg-pine text-[calc(var(--fit,1)*min(2.9vh,1.75vw))] text-cream portrait:text-[calc(var(--fit,1)*2.6vw)]"
    >
      <header className="flex flex-wrap items-end justify-between gap-x-[2em] px-[1.6em] pt-[1em]">
        <div>
          <h1 className="text-[1.7em] leading-tight">{site.name}</h1>
          <p>
            {site.locality} · {longDate(t, view.date)}
            {doc?.day.hijriLabel && (
              <>
                {' · '}
                <bdi>{doc.day.hijriLabel}</bdi>
              </>
            )}
          </p>
        </div>
        <p className="text-end">
          <span className="block text-gold">{t('display.now')}</span>
          <span className="clock clock-head text-[min(8vh,5vw)]">
            {localClockAt(view.now, site.zone)}
          </span>
        </p>
      </header>
      {urgent.length > 0 && (
        <div className="mx-[1.6em] mt-[0.7em] text-ink">
          <NoticeList notices={urgent.slice(0, 2)} zone={site.zone} big heading="h2" />
        </div>
      )}
      <p className="old-note m-auto text-[1.6em]">{t('status.waiting')}</p>
      {doc ? (
        <div data-times className="contents">
          <div className="grid flex-1 items-center gap-x-[2em] gap-y-[1em] px-[1.6em] py-[0.8em] landscape:grid-cols-[5fr_6fr]">
            <NextPanel view={view} big />
            <div className="rounded-lg bg-cream px-[0.6em] py-[0.3em] text-ink">
              <TimesTable
                day={doc.day}
                siteName={site.name}
                next={view.next?.next ?? null}
                now={view.now}
                big
              />
              {doc.day.sunrise && (
                <p className="px-[0.6em] py-[0.35em]">
                  {t('prayer.sunrise')}{' '}
                  <span className="clock font-semibold">{doc.day.sunrise.local}</span>
                </p>
              )}
            </div>
          </div>
          <DayLine day={doc.day} now={view.now} next={view.next?.next ?? null} tall />
          <footer className="px-[1.6em] pb-[0.8em]">
            <StatusLine view={view} zone={site.zone} phone={site.phone} missed={missed} />
          </footer>
        </div>
      ) : (
        <div data-times className="m-auto max-w-[24em] px-[1.6em] text-[1.6em]">
          <StatusLine view={view} zone={site.zone} phone={site.phone} missed={missed} />
        </div>
      )}
    </main>
  );
}

/**
 * Nobody can scroll a screen on a wall. When a long day or a notice needs more room, everything
 * except the two large clocks gets smaller until the last line, which says how fresh it is, fits.
 */
function useFit(shown: string) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      const above = el.offsetTop;
      el.style.setProperty('--above', `${above}px`);
      for (let size = 1; size >= 0.3; size -= 0.03) {
        el.style.setProperty('--fit', size.toFixed(2));
        if (el.offsetHeight + above <= window.innerHeight && el.scrollWidth <= window.innerWidth)
          return;
      }
    };
    fit();
    window.addEventListener('resize', fit);
    // Letters change width once their own face has loaded.
    void document.fonts?.ready.then(fit);
    return () => window.removeEventListener('resize', fit);
  }, [shown]);
  return ref;
}

/** Ask the device not to sleep, and ask again whenever the page comes back. */
function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const ask = () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      navigator.wakeLock.request('screen').then(
        (held) => (lock = held),
        // Refused, for example on low battery. The device's own setting then decides.
        () => undefined,
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, []);
}
