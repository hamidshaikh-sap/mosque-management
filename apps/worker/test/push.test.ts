import { createECDH, randomBytes } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { generateVAPIDKeys } from 'web-push';
import { expect, it } from 'vitest';
import { readConfig } from '../src/config.js';
import { classifyPush, webPusher } from '../src/push.js';

const pair = generateVAPIDKeys();
const browser = () => {
  const keys = createECDH('prime256v1');
  return {
    p256dh: keys.generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
};

it('makes a real message that never leaves when nobody answers', async () => {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  const pusher = webPusher({ ...pair, contact: 'mailto:help@example.org' });
  const target = { endpoint: `https://127.0.0.1:${port}/x`, ...browser() };
  expect(await pusher.send(target, { title: 'T', path: '/account' }, 60)).toBe('temporary');
});

it('refuses keys that cannot work before anything is sent', () => {
  expect(() =>
    webPusher({ publicKey: 'x'.repeat(87), privateKey: 'short', contact: 'mailto:a@example.org' }),
  ).toThrow();
  const base = {
    DATABASE_WORKER_URL: 'postgres://x',
    STAFF_ORIGIN: 'http://staff.localhost',
    PUBLIC_ORIGIN: 'http://localhost',
    SMTP_URL: 'smtp://x',
    MAIL_FROM: 'a@example.org',
  };
  expect(readConfig(base).PUSH_PUBLIC_KEY).toBeUndefined();
  expect(() => readConfig({ ...base, PUSH_PUBLIC_KEY: pair.publicKey })).toThrow(/PUSH_PUBLIC_KEY/);
});

it.each([
  [{ statusCode: 410 }, 'gone'],
  [{ statusCode: 404 }, 'gone'],
  [{ statusCode: 429 }, 'temporary'],
  [{ statusCode: 503 }, 'temporary'],
  [{ statusCode: 403 }, 'refused'],
  [{ code: 'ENOTFOUND' }, 'temporary'],
  [{ code: 'ECONNRESET' }, 'unknown'],
  [{}, 'unknown'],
] as const)('reads %o as %s', (error, result) => {
  expect(classifyPush(error)).toBe(result);
});
