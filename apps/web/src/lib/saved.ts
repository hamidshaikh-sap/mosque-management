'use client';
import { useSyncExternalStore } from 'react';
import { unchoose } from './chosen';
import { CHOSEN_KEY } from './chosen-key';

/** Mosques a visitor chose to keep. They stay in this browser and are never sent anywhere. */
export interface Saved {
  slug: string;
  name: string;
}
const KEY = 'saved-mosques';
const DAY = 'day:';
const CHANGED = 'saved-mosques-changed';
const NONE: Saved[] = [];
let read: { raw: string | null; list: Saved[] } = { raw: null, list: NONE };

export function savedList(): Saved[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
    if (raw === read.raw) return read.list;
    const value = JSON.parse(raw ?? '[]') as Saved[];
    const list = Array.isArray(value)
      ? value.filter((s) => /^[a-z0-9-]+$/.test(s.slug) && typeof s.name === 'string')
      : NONE;
    read = { raw, list };
  } catch {
    // Storage is switched off or unreadable: nothing is saved.
    read = { raw, list: NONE };
  }
  return read.list;
}

export function useSaved(): Saved[] | null {
  return useSyncExternalStore(
    (changed) => {
      addEventListener(CHANGED, changed);
      addEventListener('storage', changed);
      return () => {
        removeEventListener(CHANGED, changed);
        removeEventListener('storage', changed);
      };
    },
    savedList,
    // Unknown until the browser has been asked.
    () => null,
  );
}

function write(list: Saved[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
  dispatchEvent(new Event(CHANGED));
}

/** The last answer for one mosque, kept only for a saved mosque or a hall screen. */
export const dayStorage = (slug: string, always: boolean) => ({
  read: () => localStorage.getItem(DAY + slug),
  write(value: string) {
    try {
      if (always || savedList().some((s) => s.slug === slug))
        localStorage.setItem(DAY + slug, value);
    } catch {
      // A full or closed store only means that nothing opens offline.
    }
  },
});

/** Send one message to the offline worker and wait for its answer. */
async function tell(message: object): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  await navigator.serviceWorker.register('/sw.js');
  const { active } = await navigator.serviceWorker.ready;
  if (!active) return false;
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => resolve(false), 30_000);
    port1.onmessage = (e) => {
      clearTimeout(timer);
      resolve(e.data === true);
    };
    active.postMessage(message, [port2]);
  });
}

/** Everything this page has loaded that never changes, so a kept page looks the same offline. */
const assets = () =>
  performance
    .getEntriesByType('resource')
    .map((r) => r.name)
    .filter((n) => n.startsWith(`${location.origin}/_next/static/`));

export async function keepPages(urls: string[]): Promise<boolean> {
  try {
    return await tell({ type: 'save', urls, assets: assets() });
  } catch {
    return false;
  }
}

/** Resolves to false when the mosque is listed here but cannot be opened offline. */
export async function save(site: Saved): Promise<boolean> {
  write([...savedList().filter((s) => s.slug !== site.slug), site]);
  const base = `/m/${site.slug}`;
  return keepPages([base, `${base}/visit`, `${base}/events`, `${base}/contact`]);
}

export async function forget(slug: string) {
  const rest = savedList().filter((s) => s.slug !== slug);
  // Nothing is left to keep, so the worker that kept it goes too.
  if (!rest.length) return forgetAll();
  write(rest);
  localStorage.removeItem(DAY + slug);
  await tell({ type: 'forget', slug }).catch(() => false);
}

/** One action removes the list, the chosen mosque, the kept times, the kept pages and the worker. */
export async function forgetAll() {
  for (const key of Object.keys(localStorage))
    if (key === KEY || key === CHOSEN_KEY || key.startsWith(DAY)) localStorage.removeItem(key);
  dispatchEvent(new Event(CHANGED));
  unchoose();
  if ('serviceWorker' in navigator)
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  if ('caches' in window) for (const name of await caches.keys()) await caches.delete(name);
}
