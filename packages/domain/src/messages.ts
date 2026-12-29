import { addDays, localClockAt, localDateAt, resolveLocalTime, UK_ZONE } from './local-time.js';

/** What a person can choose to hear about. Each one is asked for separately and starts off. */
export const MESSAGE_TOPICS = ['bookings', 'shifts', 'cover', 'corrections'] as const;
export type MessageTopic = (typeof MESSAGE_TOPICS)[number];
export const MESSAGE_CHANNELS = ['email', 'push'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/** No message leaves between these local times. */
export const QUIET = { from: '21:00', to: '08:00' } as const;

/** When the current quiet time ends, or null when it is not quiet now. */
export function quietUntil(now: number, zone = UK_ZONE): number | null {
  const clock = localClockAt(now, zone);
  if (clock >= QUIET.to && clock < QUIET.from) return null;
  const today = localDateAt(now, zone);
  const morning = resolveLocalTime(
    clock < QUIET.to ? today : addDays(today, 1),
    { time: QUIET.to },
    zone,
  );
  if (!morning.ok) throw new Error('The end of the quiet time does not exist on that day.');
  return Date.parse(morning.value.instant);
}

/**
 * How long a person has to take a free place. Night hours do not count, because nobody is told at
 * night, and an offer never outlasts the start.
 */
export function offerEndsAt(
  now: number,
  offerMinutes: number,
  startsAt: number,
  zone = UK_ZONE,
): number {
  return Math.min((quietUntil(now, zone) ?? now) + offerMinutes * 60_000, startsAt);
}

/**
 * The push services of the common browsers. A browser gives us the address that messages go to, so
 * without this list anyone signed in could point our worker at any server.
 */
const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  '.notify.windows.com',
];
export function isPushService(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname, port, username } = new URL(address);
  return (
    protocol === 'https:' &&
    port === '' &&
    username === '' &&
    PUSH_HOSTS.some((h) => (h.startsWith('.') ? hostname.endsWith(h) : hostname === h))
  );
}
