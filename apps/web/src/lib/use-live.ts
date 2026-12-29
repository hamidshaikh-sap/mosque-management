'use client';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { HIDE_AFTER_MS, type ClockReading } from '@mosque/domain';
import { LiveDays, RECHECK_MS, viewOf, type DayCheck, type DayView } from './live-days';
import { dayStorage } from './saved';
import type { PublicNotice } from './server-api';

const clock = (): ClockReading => ({ wall: Date.now(), mono: performance.now() });

/** Every 30 seconds while visible, and at once when the page, device or connection comes back. */
export function useRecheck(run: () => void) {
  useEffect(() => {
    const go = () => {
      if (document.visibilityState === 'visible') run();
    };
    go();
    const timer = setInterval(go, RECHECK_MS);
    const events = [
      [document, 'visibilitychange'],
      [window, 'online'],
      [window, 'focus'],
      [window, 'pageshow'],
      [window, 'saved-mosques-changed'],
    ] as const;
    for (const [target, name] of events) target.addEventListener(name, go);
    return () => {
      clearInterval(timer);
      for (const [target, name] of events) target.removeEventListener(name, go);
    };
  }, [run]);
}

/** What changes on the screen. Anything else would only redraw the same thing. */
const face = (v: DayView) =>
  JSON.stringify([
    v.status,
    v.reason,
    v.date,
    Math.floor(v.now / 60_000),
    v.checkedAt,
    v.doc?.revision,
    v.next?.reason,
    v.next?.next?.date,
    v.next?.next?.congregation?.instant,
    v.tomorrowKnown,
    v.tomorrow?.date,
  ]);

class Screen {
  #days: LiveDays | null = null;
  #view: DayView | null = null;
  #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setInterval> | undefined;
  constructor(private readonly make: () => LiveDays) {}

  /** Made on first use in the browser, because it reads this device's clock and store. */
  #live = () => (this.#days ??= this.make());
  read = (): DayView => (this.#view ??= this.#live().view());
  look = () => {
    const view = this.#live().view();
    if (this.#view && face(view) === face(this.#view)) return;
    this.#view = view;
    for (const tell of this.#listeners) tell();
  };
  check = async () => {
    const answered = await this.#live().check();
    this.look();
    return answered;
  };
  subscribe = (tell: () => void) => {
    this.#listeners.add(tell);
    // Limits pass by the clock alone, with or without a connection.
    this.#timer ??= setInterval(this.look, 1000);
    return () => {
      this.#listeners.delete(tell);
      if (this.#listeners.size) return;
      clearInterval(this.#timer);
      this.#timer = undefined;
    };
  };
}

export interface LiveProps {
  slug: string;
  zone: string;
  initial: DayCheck[];
  /** The server's clock when it drew the page. */
  drawnAt: number;
}

/** The live view of one mosque. `keep` stores the last answer even if the mosque is not saved. */
export function useLive({ slug, zone, initial, drawnAt }: LiveProps, keep = false) {
  const [screen] = useState(
    () =>
      new Screen(
        () =>
          new LiveDays({
            slug,
            zone,
            initial,
            fetch: (url, init) => fetch(url, init),
            clock,
            storage: dayStorage(slug, keep),
          }),
      ),
  );
  const [first] = useState(() => viewOf(initial, { wall: drawnAt, mono: null }, zone));
  const view = useSyncExternalStore(screen.subscribe, screen.read, () => first);
  const [missed, setMissed] = useState(false);
  useRecheck(
    useCallback(() => {
      void screen.check().then((answered) => setMissed(!answered));
    }, [screen]),
  );
  // From here the rules above decide, so the early guard for kept pages can go.
  useEffect(() => document.documentElement.removeAttribute('data-old'), []);
  return { view, missed };
}

/** Notices that are approved, in date and checked within six hours. */
export function useNotices(
  slug: string,
  language: string,
  initial: PublicNotice[],
  now: number,
  drawnAt: number,
) {
  const [held, setHeld] = useState({ items: initial, at: drawnAt });
  const etag = useRef<string | null>(null);
  useRecheck(
    useCallback(() => {
      const ask = async () => {
        const response = await fetch(`/v1/public/mosques/${slug}/notices?language=${language}`, {
          cache: 'no-store',
          credentials: 'omit',
          headers: etag.current ? { 'if-none-match': etag.current } : {},
          signal: AbortSignal.timeout(10_000),
        });
        const at = Date.now();
        if (response.status === 304) return setHeld((h) => ({ ...h, at }));
        const type = response.headers.get('content-type') ?? '';
        if (type.startsWith('application/problem+json')) {
          const { code } = (await response.json()) as { code?: string };
          // The mosque is no longer listed, so its notices go with it.
          if (code === 'not_found') setHeld({ items: [], at });
          return;
        }
        if (!response.ok || !type.startsWith('application/json'))
          return void (await response.body?.cancel());
        const { items } = (await response.json()) as { items: PublicNotice[] };
        etag.current = response.headers.get('etag');
        setHeld({ items, at });
      };
      // No answer: what is shown stands until its own end or the six-hour limit.
      ask().catch(() => undefined);
    }, [slug, language]),
  );
  if (now - held.at >= HIDE_AFTER_MS) return [];
  return held.items.filter((n) => Date.parse(n.validUntil) > now);
}
