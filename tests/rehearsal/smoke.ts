/**
 * Read-only checks to run after every release, before a feature is switched on.
 *   node tests/rehearsal/smoke.ts https://times.example.org https://staff.example.org [address]
 * The optional address reaches a new release before the names point to it.
 */
import { ask } from './ask.ts';

const [publicOrigin, staffOrigin, via] = process.argv.slice(2);
if (!publicOrigin || !staffOrigin) throw new Error('Name the public and the staff address.');
const site = (path: string, headers = {}) => ask(publicOrigin, path, { via, headers });
const staff = (path: string) => ask(staffOrigin, path, { via });

const list = await site('/v1/public/mosques');
const slug =
  list.status === 200 ? list.json<{ items: { slug: string }[] }>().items[0]?.slug : undefined;
const home = await site('/');
const script = /\/_next\/static\/[^"']+\.js/.exec(home.text)?.[0] ?? '/no-script-found';
const policy = home.headers['content-security-policy'] ?? '';

const checks: [string, boolean][] = [
  ['the public site opens', home.status === 200],
  ['its scripts load', (await site(script)).status === 200],
  ['scripts from elsewhere are refused', /script-src 'self' 'nonce-/.test(policy)],
  ['browsers are told to use HTTPS only', 'strict-transport-security' in home.headers],
  ['the directory lists a mosque', slug !== undefined],
  ['its page opens', (await site(`/m/${slug}`)).status === 200],
  ['its hall screen opens', (await site(`/m/${slug}/display`)).status === 200],
  ['staff pages are not on the public site', (await site('/staff')).status === 404],
  ['the staff site opens', (await staff('/sign-in')).status === 200],
  ['staff data needs a sign-in', (await staff('/v1/me')).status === 401],
  ['staff data is not on the public site', (await site('/v1/network/operators')).status === 404],
  [
    'an unknown address is refused',
    // Some platforms cut the connection for a name they do not know. That is a refusal as well.
    (await ask('https://unknown.example', '/', { via: via ?? publicOrigin }).catch(() => null))
      ?.status !== 200,
  ],
];
for (const [name, ok] of checks) console.log(ok ? 'ok    ' : 'FAILED', name);
const failed = checks.filter(([, ok]) => !ok).length;
console.log(failed ? `${failed} of ${checks.length} checks failed.` : 'All checks passed.');
process.exitCode = failed ? 1 : 0;
