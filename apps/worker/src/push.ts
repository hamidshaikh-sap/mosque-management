import { sendNotification, setVapidDetails } from 'web-push';
import type { SendResult } from './mail.js';

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}
/** `gone` means that the person removed the permission or the browser. Forget the address. */
export type PushResult = SendResult | 'gone';
export interface Pusher {
  send(
    target: PushTarget,
    body: { title: string; path: string },
    seconds: number,
  ): Promise<PushResult>;
}

const NEVER_LEFT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

export function classifyPush(error: { statusCode?: number; code?: string }): PushResult {
  const { statusCode, code } = error;
  if (statusCode === 404 || statusCode === 410) return 'gone';
  if (statusCode === 429 || (statusCode && statusCode >= 500)) return 'temporary';
  if (statusCode) return 'refused';
  return NEVER_LEFT.has(code ?? '') ? 'temporary' : 'unknown';
}

export function webPusher(keys: {
  publicKey: string;
  privateKey: string;
  contact: string;
}): Pusher {
  // Also refuses keys that cannot work, so a wrong setting stops the start and not each message.
  setVapidDetails(keys.contact, keys.publicKey, keys.privateKey);
  return {
    async send({ endpoint, p256dh, auth }, body, seconds) {
      try {
        await sendNotification(
          { endpoint, keys: { p256dh, auth } },
          JSON.stringify(body),
          // A message that arrives after it stopped mattering is worse than none.
          { TTL: Math.max(0, Math.floor(seconds)), timeout: 10_000 },
        );
        return 'sent';
      } catch (error) {
        return classifyPush(error as { statusCode?: number; code?: string });
      }
    },
  };
}
