'use client';
import { useSyncExternalStore } from 'react';
import { CHOSEN_KEY } from './chosen-key';

/**
 * The one mosque a visitor picked as theirs. The site opens on it. Like the saved list, it stays
 * in this browser and is never sent anywhere, so the server cannot tell who prays where.
 */
export interface Chosen {
  slug: string;
  name: string;
}
const CHANGED = 'chosen-mosque-changed';
let read: { raw: string | null; value: Chosen | null } = { raw: null, value: null };

export function chosenMosque(): Chosen | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(CHOSEN_KEY);
    if (raw === read.raw) return read.value;
    const value = JSON.parse(raw ?? 'null') as Partial<Chosen> | null;
    read = {
      raw,
      value:
        value && /^[a-z0-9-]+$/.test(value.slug ?? '') && typeof value.name === 'string'
          ? { slug: value.slug as string, name: value.name }
          : null,
    };
  } catch {
    // Storage is switched off or unreadable: nothing is chosen.
    read = { raw, value: null };
  }
  return read.value;
}

/** Undefined until the browser has been asked, so the server and the first paint agree. */
export function useChosen(): Chosen | null | undefined {
  return useSyncExternalStore(
    (changed) => {
      addEventListener(CHANGED, changed);
      addEventListener('storage', changed);
      return () => {
        removeEventListener(CHANGED, changed);
        removeEventListener('storage', changed);
      };
    },
    chosenMosque,
    () => undefined,
  );
}

export function choose(mosque: Chosen) {
  try {
    localStorage.setItem(CHOSEN_KEY, JSON.stringify({ slug: mosque.slug, name: mosque.name }));
  } catch {
    // A closed store only means the site opens on the search next time.
  }
  dispatchEvent(new Event(CHANGED));
}

export function unchoose() {
  try {
    localStorage.removeItem(CHOSEN_KEY);
  } catch {
    // Nothing was kept.
  }
  dispatchEvent(new Event(CHANGED));
}
