'use client';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  localClockAt,
  slotOrder,
  type ResolvedDay,
  type ResolvedSlot,
  type SlotKind,
} from '@mosque/domain';
import { longDate, slotName, untilText } from '@/lib/format';
import type { DayView } from '@/lib/live-days';
import { keepPages } from '@/lib/saved';
import type { PublicNotice, PublicSite } from '@/lib/server-api';
import { useLive, useNotices, type LiveProps } from '@/lib/use-live';
import { MosqueLogo } from './mosque-logo';
import { HallClock } from './hall-clock';
import { NoticeList } from './notices';
import { StatusLine } from './status-line';

/**
 * The names as they are said in Arabic, under the name in the page's language. These are the
 * names of the prayers, not a translation, so they are shown even while Arabic is a draft.
 */
const ARABIC: Record<SlotKind | 'sunrise', string> = {
  fajr: 'الفجر',
  sunrise: 'الشروق',
  dhuhr: 'الظهر',
  asr: 'العصر',
  maghrib: 'المغرب',
  isha: 'العشاء',
  jumuah: 'الجمعة',
  eid: 'صلاة العيد',
  taraweeh: 'التراويح',
};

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
  // A clock this device cannot trust shows nothing at all, hands included.
  const trusted = view.reason !== 'clock_untrusted';
  return (
    <main
      ref={screen}
      className="on-pine flex min-h-dvh flex-col bg-night text-[calc(var(--fit,1)*min(2.9vh,1.75vw))] text-mist portrait:text-[calc(var(--fit,1)*2.6vw)]"
    >
      <div className="grid flex-1 landscape:grid-cols-[9fr_11fr]">
        <section className="flex flex-col px-[1.4em] pt-[1em] landscape:border-e landscape:border-night-line">
          <div className="flex items-center gap-[0.6em]">
            <MosqueLogo src={site.logo} className="size-[3.4em]" />
            <h1 className="min-w-0 font-body text-[1.9em] leading-tight font-semibold text-mist">
              {site.name}
            </h1>
          </div>
          <p className="text-[0.95em] text-dim">
            <bdi>{site.address}</bdi>
          </p>
          {trusted && (
            <div className="relative my-[0.6em] min-h-[8em] flex-1 portrait:hidden">
              <div className="absolute inset-0 flex justify-center">
                <HallClock start={view.now} zone={site.zone} />
              </div>
            </div>
          )}
          <p className="text-center">
            <span className="block text-[0.9em] text-dim">{t('display.now')}</span>
            {trusted && (
              <span className="clock clock-head block text-[min(11vh,6vw)] font-semibold text-mist portrait:text-[12vw]">
                {localClockAt(view.now, site.zone)}
              </span>
            )}
          </p>
          <p className="pb-[0.8em] text-center text-[1.05em] font-medium">
            {doc?.day.hijriLabel && <bdi className="block text-mist">{doc.day.hijriLabel}</bdi>}
            <span className="block">{longDate(t, view.date)}</span>
          </p>
        </section>

        <section className="flex flex-col px-[1.4em] pt-[1em] pb-[0.4em]">
          {urgent.length > 0 && (
            <div className="mb-[0.7em] text-ink">
              <NoticeList notices={urgent.slice(0, 2)} zone={site.zone} big heading="h2" />
            </div>
          )}
          <p className="old-note m-auto text-[1.6em]">{t('status.waiting')}</p>
          {doc ? (
            <div data-times className="flex flex-1 flex-col">
              <Countdown view={view} />
              <HallTable day={doc.day} tomorrow={view.tomorrow} view={view} />
            </div>
          ) : (
            <div data-times className="m-auto max-w-[24em] text-[1.6em]">
              <StatusLine view={view} zone={site.zone} phone={site.phone} missed={missed} />
            </div>
          )}
        </section>
      </div>
      <footer className="border-t border-night-line px-[1.4em] py-[0.5em] text-[0.85em] text-dim">
        {doc && <StatusLine view={view} zone={site.zone} phone={site.phone} missed={missed} />}
      </footer>
    </main>
  );
}

/**
 * How long until the next congregation, large enough to read from the back of the hall. A page
 * passes its own size for the big line, so a phone can use the visitor's text size instead.
 */
export function Countdown({
  view,
  big = 'text-[min(15vh,6.4vw)] portrait:text-[13vw]',
}: {
  view: DayView;
  big?: string;
}) {
  const t = useTranslations();
  const next = view.next;
  const slot = next?.next;
  if (!next || !slot?.congregation) {
    const why =
      next?.reason === 'nothing_scheduled'
        ? 'nothing'
        : view.tomorrowKnown
          ? 'tomorrowNotApproved'
          : 'tomorrowUnknown';
    return <p className="my-[1em] text-center text-[1.4em]">{t(`next.${why}`)}</p>;
  }
  const until = untilText(t, slot.congregation.instant, view.now);
  return (
    <div className="py-[0.4em] text-center">
      <h2 className="flex flex-wrap justify-center gap-x-[0.5em] font-body text-[1.6em] font-bold text-teal">
        <span>{slotName(t, slot)}</span>
        <span className="font-medium text-mist">{t(`time.${slot.congregationLabel}`)}</span>
      </h2>
      <p>
        <time
          dateTime={slot.congregation.instant}
          className={`clock-head block font-body font-bold whitespace-nowrap text-teal ${big}`}
        >
          {until ?? slot.congregation.local}
        </time>
      </p>
      <div className="flex flex-wrap justify-center gap-x-[1em] text-[1.15em]">
        {slot.date !== view.date && <span>{t('next.tomorrow')}</span>}
        <span className="clock font-semibold text-mist">{slot.congregation.local}</span>
        {slot.khutbah && (
          <span>
            {t('time.khutbah')}{' '}
            <span className="clock font-semibold text-mist">{slot.khutbah.local}</span>
          </span>
        )}
        {slot.venue && <bdi>{slot.venue}</bdi>}
      </div>
      {next.unconfirmedBefore.map((s) => (
        <div key={`${s.date}${s.kind}${s.seq}`} className="mt-[0.4em] text-gold">
          {t('next.unconfirmed', { prayer: slotName(t, s) })}
        </div>
      ))}
    </div>
  );
}

/** Today's times, with tomorrow's beside them once the mosque has approved tomorrow. */
export function HallTable({
  day,
  tomorrow,
  view,
  narrow = '',
}: {
  day: ResolvedDay;
  tomorrow: ResolvedDay | null;
  view: DayView;
  /** Classes for the Arabic names, which a phone may drop to keep the times on screen. */
  narrow?: string;
}) {
  const t = useTranslations();
  const arabic = useLocale() !== 'ar';
  const next = view.next?.next ?? null;
  const cell = 'px-[0.5em] py-[0.12em]';
  const head = `${cell} text-[0.8em] font-medium text-dim`;
  const later = (s: ResolvedSlot) =>
    tomorrow?.slots.find((o) => o.kind === s.kind && o.seq === s.seq) ?? null;
  const shown = (time: { local: string } | null | undefined, missing: string) =>
    time ? (
      <span className="clock">{time.local}</span>
    ) : (
      <span className="text-dim">
        <span aria-hidden="true">–</span>
        <span className="sr-only">{missing}</span>
      </span>
    );
  return (
    <table className="mt-[0.4em] w-full border-collapse text-[1.45em] tabular-nums">
      <caption className="sr-only">{longDate(t, day.date)}</caption>
      <thead className="bg-night-raised">
        <tr>
          <th scope="col" className={`${head} text-start`}>
            {t('time.prayer')}
          </th>
          {arabic && <td className={`${head} ${narrow}`} aria-hidden="true" />}
          <th scope="col" className={`${head} text-center`}>
            {t('time.adhan')}
          </th>
          <th scope="col" className={`${head} text-center`}>
            {t('time.iqamah')}
          </th>
          {tomorrow && (
            <th scope="col" className={`${head} text-end`}>
              {t('next.tomorrow')}
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {[...day.slots]
          .sort((a, b) => slotOrder(a) - slotOrder(b))
          .map((s) => {
            const isNext = next?.date === day.date && next.kind === s.kind && next.seq === s.seq;
            const past = s.congregation !== null && Date.parse(s.congregation.instant) < view.now;
            const tone = isNext ? 'font-bold text-teal' : past ? 'text-dim' : 'text-mist';
            const before = s.adhan ?? s.khutbah;
            return (
              <tr
                key={`${s.kind}${s.seq}${s.priorServiceDate ?? ''}`}
                {...(isNext ? { 'aria-current': 'true' as const } : {})}
                className={`border-b border-night-line ${tone}`}
              >
                <th scope="row" className={`${cell} text-start font-medium`}>
                  {slotName(t, s)}
                  {s.venue && <bdi className="block text-[0.6em] text-dim">{s.venue}</bdi>}
                </th>
                {arabic && (
                  <td lang="ar" dir="rtl" className={`${cell} ${narrow} text-end font-medium`}>
                    {ARABIC[s.kind]}
                  </td>
                )}
                <td className={`${cell} text-center`}>
                  {before && !s.adhan && (
                    <span className="block text-[0.55em] text-dim">{t('time.khutbah')}</span>
                  )}
                  {shown(before, t('time.none'))}
                </td>
                <td className={`${cell} text-center`}>
                  {/* Some mosques give only when the prayer starts. That is said, never passed off as iqamah. */}
                  {s.congregation && s.congregationLabel === 'prayer_start' && (
                    <span className="block text-[0.55em] text-dim">{t('time.prayer_start')}</span>
                  )}
                  {s.notHeld ? (
                    <span className="text-[0.7em]">{t('time.notHeld')}</span>
                  ) : (
                    shown(s.congregation, t('time.notConfirmed'))
                  )}
                </td>
                {tomorrow && (
                  <td className={`${cell} text-end`}>
                    {shown(later(s)?.congregation, t('time.notConfirmed'))}
                  </td>
                )}
              </tr>
            );
          })}
        {day.sunrise && (
          <tr
            className={`border-b border-night-line ${Date.parse(day.sunrise.instant) < view.now ? 'text-dim' : 'text-mist'}`}
          >
            <th scope="row" className={`${cell} text-start font-medium`}>
              {t('prayer.sunrise')}
            </th>
            {arabic && (
              <td lang="ar" dir="rtl" className={`${cell} ${narrow} text-end font-medium`}>
                {ARABIC.sunrise}
              </td>
            )}
            <td className={`${cell} text-center`}>{shown(day.sunrise, t('time.none'))}</td>
            <td className={`${cell} text-center text-dim`} aria-hidden="true">
              –
            </td>
            {tomorrow && (
              <td className={`${cell} text-end`}>{shown(tomorrow.sunrise, t('time.none'))}</td>
            )}
          </tr>
        )}
      </tbody>
    </table>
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
      for (let size = 1; size >= 0.3; size -= 0.03) {
        el.style.setProperty('--fit', size.toFixed(2));
        if (el.offsetHeight <= window.innerHeight && el.scrollWidth <= window.innerWidth) return;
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
