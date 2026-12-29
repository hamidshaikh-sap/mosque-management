/**
 * Drives the rehearsal stack.  node tests/rehearsal/run.ts up | smoke | journey | load | drill | down
 * TAG picks the database image and APP_TAG the application images, so they can differ.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { localDateAt } from '@mosque/domain';
import { drill } from './drill.ts';
import { journey } from './journey.ts';

const here = fileURLToPath(new URL('./', import.meta.url));
const settings = `${here}.env`;
const known = existsSync(settings) ? readFileSync(settings, 'utf8') : '';
const secret = /^DB_PASSWORD=(.+)$/m.exec(known)?.[1] ?? randomBytes(18).toString('hex');
/** Address of a rehearsal database. Every login shares one random password that lives in .env. */
function address(user: string, server: string, name = 'mosque') {
  const url = new URL(`postgres://${user}@${server}/${name}?sslmode=verify-full`);
  url.password = secret;
  return url.href;
}
const addresses = {
  DATABASE_ADMIN_URL: address('postgres', 'postgres:5432', 'postgres'),
  DATABASE_OWNER_URL: address('mosque_owner', 'postgres:5432'),
  DATABASE_API_URL: address('mosque_api', 'postgres:5432'),
  DATABASE_WORKER_URL: address('mosque_worker', 'postgres:5432'),
  DATABASE_PUBLIC_URL: address('mosque_public', 'postgres:5432'),
  RESTORE_COPY_URL: address('postgres', 'copy:5432'),
};
writeFileSync(
  settings,
  Object.entries({ DB_PASSWORD: secret, ...addresses })
    .map(([name, value]) => `${name}=${value}\n`)
    .join(''),
  { mode: 0o600 },
);
export const VIA = 'http://127.0.0.1:8090';
// From this machine the certificate does not match the name, and nothing leaves the machine.
export const ADMIN = address('postgres', '127.0.0.1:5439').replace(/\?.*/, '');

function run(command: string, args: string[], env = {}) {
  const { status } = spawnSync(command, args, {
    cwd: here,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
}
// The programs refuse an unchecked database connection, so the rehearsal has a certificate as well.
if (!existsSync(`${here}tls/server.key`)) {
  mkdirSync(`${here}tls`, { recursive: true });
  run('openssl', [
    ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365', '-subj', '/CN=rehearsal'],
    ...['-addext', 'subjectAltName=DNS:postgres,DNS:copy'],
    ...['-keyout', 'tls/server.key', '-out', 'tls/server.crt'],
  ]);
}
const compose = (...args: string[]) => run('docker', ['compose', ...args]);
/** The password goes through the environment, so that no process list or error shows it. */
const database = (args: string[], server: 'postgres' | 'copy' = 'postgres') =>
  run(
    'docker',
    [
      ...['compose', 'run', '--rm', '-q', '-e', 'DATABASE_ADMIN_URL'],
      ...['database', 'node', 'dist/cli.js', ...args],
    ],
    { DATABASE_ADMIN_URL: address('postgres', `${server}:5432`, 'postgres') },
  );

const commands: Record<string, () => Promise<void> | void> = {
  up() {
    for (const command of ['bootstrap', 'migrate', 'seed']) database([command]);
    compose('up', '-d', '--wait');
  },
  migrate: () => database(['migrate']),
  /** Start the programs, or only the ones named: apps api web */
  apps: () => compose('up', '-d', '--wait', ...process.argv.slice(3)),
  smoke: () =>
    run(process.execPath, [
      `${here}smoke.ts`,
      'https://times.example.org',
      'https://staff.example.org',
      VIA,
    ]),
  async journey() {
    console.log('Two people corrected a time:', await journey({ via: VIA, admin: ADMIN }));
  },
  /** Lose one mosque's records, then the whole database, and bring both back. */
  drill: () => drill({ here, via: VIA, admin: ADMIN, compose, database }),
  /** Friday load. Options reach k6 as they are: load -e DURATION=1m */
  load: () =>
    run('docker', [
      ...['run', '--rm', '--network', 'host', '--user', String(process.getuid?.() ?? 1000)],
      ...['-v', `${here}friday.js:/friday.js:ro`, 'grafana/k6:2.4.0', 'run', '--quiet'],
      ...['-e', `TODAY=${localDateAt(Date.now())}`, ...process.argv.slice(3), '/friday.js'],
    ]),
  down: () => compose('down', '--volumes'),
};
const command = commands[process.argv[2] ?? ''];
if (!command) throw new Error(`Use: ${Object.keys(commands).join(' | ')}`);
try {
  await command();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
