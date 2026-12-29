import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ROUNDS } from '@mosque/db';
import { startWorld, type World } from './harness.js';
import { startSmtp } from './smtp.js';

/** The built worker as a real process, against a real database and a real mail connection. */
let w: World;
let smtp: Awaited<ReturnType<typeof startSmtp>>;
const running: ChildProcess[] = [];

beforeEach(async () => {
  w = await startWorld(new Date());
  smtp = await startSmtp();
});
afterEach(async () => {
  for (const p of running.splice(0)) if (p.exitCode === null) p.kill('SIGKILL');
  await smtp.stop();
  await w.stop();
});

function start() {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../dist/main.js', import.meta.url))],
    {
      env: {
        NODE_ENV: 'test',
        DATABASE_WORKER_URL: w.t.url('mosque_worker'),
        STAFF_ORIGIN: 'http://staff.localhost:3000',
        PUBLIC_ORIGIN: 'http://localhost:3000',
        SMTP_URL: smtp.url,
        MAIL_FROM: 'no-reply@example.org',
        WORKER_PORT: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  running.push(child);
  return child;
}
const submit = async () => {
  const author = await w.person('author', [['timetable_editor', 'a1']]);
  await w.person('approver', [['timetable_approver', 'a1']]);
  return w.event('a1', 'draft.submitted', { draftIds: [await w.draft('a1', author)] });
};

it('sends no second message after it is killed between sending and recording', async () => {
  await submit();
  smtp.behave('hold_answer');
  const taken = smtp.next();
  const first = start();
  await taken;
  first.kill('SIGKILL');
  await once(first, 'exit');
  expect(await w.deliveries()).toMatchObject([{ status: 'sending' }]);

  // The queue gives the job out again when its lease ends. Do not wait two minutes for that.
  await w.t.admin.query(
    `update jobs.job set state = 'retry', start_after = now() where name = 'site-event'`,
  );
  smtp.behave('accept');
  start();
  await expect
    .poll(async () => (await w.jobs()).map((j) => j.state), { timeout: 15_000 })
    .toEqual(['completed']);
  expect(smtp.messages).toHaveLength(1);
  expect(await w.deliveries()).toMatchObject([{ status: 'unknown', reason: 'interrupted' }]);
}, 30_000);

it('finishes the message under way when it is asked to stop', async () => {
  await submit();
  const taken = smtp.next();
  const child = start();
  await taken;
  child.kill('SIGTERM');
  const [code] = (await once(child, 'exit')) as [number | null];
  expect(code).toBe(0);
  expect(await w.deliveries()).toMatchObject([{ status: 'sent' }]);
}, 30_000);

it('looks for due offers and messages every minute, one round at a time', async () => {
  const jobs = () =>
    w.t.admin
      .query<{ state: string }>(`select state from jobs.job where name = 'community'`)
      .then((r) => r.rows.map((j) => j.state));
  expect(await w.worker.boss.send(ROUNDS)).toBeTruthy();
  expect(await w.worker.boss.send(ROUNDS)).toBeNull();
  start();
  await expect.poll(jobs, { timeout: 15_000 }).toContain('completed');
  const { rows } = await w.t.admin.query(`select cron from jobs.schedule where name = 'community'`);
  expect(rows).toEqual([{ cron: '* * * * *' }]);
}, 30_000);
