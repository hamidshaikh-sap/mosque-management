'use client';
import { api, ask } from './staff-api';

/** Whether this browser can show messages, may, and does. */
export type PushState = 'missing' | 'blocked' | 'off' | 'on';

const supported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function current() {
  const worker = await navigator.serviceWorker.getRegistration('/');
  return (await worker?.pushManager.getSubscription()) ?? null;
}

/** The browser may have been given to another person or forgotten, so the server is told again. */
const tell = async (subscription: PushSubscription) => {
  const { endpoint, keys } = subscription.toJSON();
  await ask(
    api.POST('/v1/me/devices', {
      body: {
        endpoint: endpoint ?? '',
        keys: { p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' },
      },
    }),
  );
};

export async function pushState(): Promise<PushState> {
  if (!supported()) return 'missing';
  if (Notification.permission === 'denied') return 'blocked';
  const subscription = await current();
  if (!subscription) return 'off';
  await tell(subscription);
  return 'on';
}

/** Runs only after a press, because the browser then asks the person. */
export async function allowPush(key: string): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return pushState();
  await navigator.serviceWorker.register('/sw.js');
  const worker = await navigator.serviceWorker.ready;
  const subscription = await worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  await tell(subscription);
  return 'on';
}

/** The server forgets the address first. If that fails, the browser still stops showing messages. */
export async function stopPush(): Promise<PushState> {
  const subscription = supported() ? await current() : null;
  if (!subscription) return 'off';
  try {
    await ask(api.POST('/v1/me/devices/removal', { body: { endpoint: subscription.endpoint } }));
  } finally {
    await subscription.unsubscribe();
  }
  return 'off';
}
