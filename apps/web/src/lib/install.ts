'use client';
import { useSyncExternalStore } from 'react';

/** What Chrome, Edge and Samsung Internet hand a page that may offer itself as an app. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * How this browser can put an icon on the home screen.
 * - prompt: it will show its own install window when asked.
 * - ios: Safari has no such window; the visitor uses Share, then Add to Home Screen.
 * - menu: another browser, with its own menu item, or none.
 * - installed: this page is already running as the app.
 */
export type InstallWay = 'prompt' | 'ios' | 'menu' | 'installed';

const CHANGED = 'install-changed';
let held: InstallPrompt | null = null;

if (typeof window !== 'undefined') {
  // The browser offers this once, early. Keep it for the visitor's own press.
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    held = e as InstallPrompt;
    dispatchEvent(new Event(CHANGED));
  });
  addEventListener('appinstalled', () => {
    held = null;
    dispatchEvent(new Event(CHANGED));
  });
}

function way(): InstallWay {
  const standalone =
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  if (standalone) return 'installed';
  if (held) return 'prompt';
  // iPadOS reports itself as a Mac, but a Mac has no touch screen.
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
  return ios ? 'ios' : 'menu';
}

export function useInstallWay(): InstallWay | null {
  return useSyncExternalStore(
    (changed) => {
      addEventListener(CHANGED, changed);
      return () => removeEventListener(CHANGED, changed);
    },
    way,
    () => null,
  );
}

/** Shows the browser's own install window. True when the visitor said yes. */
export async function install(): Promise<boolean> {
  const prompt = held;
  if (!prompt) return false;
  held = null;
  dispatchEvent(new Event(CHANGED));
  await prompt.prompt();
  return (await prompt.userChoice).outcome === 'accepted';
}
