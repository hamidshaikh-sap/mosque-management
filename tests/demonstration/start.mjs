/**
 * Starts one half of the public demonstration.  node start.mjs site | worker
 * If one program ends, all end, so that the platform starts a fresh container.
 */
import { spawn } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';

const running = new Set();
let ending = false;
function end(code) {
  if (ending) return;
  ending = true;
  process.exitCode = code;
  for (const child of running) child.kill('SIGTERM');
  // Shorter than the 30 seconds that the platform gives.
  setTimeout(() => process.exit(), 20_000).unref();
}
function start(command, args, cwd, env = {}) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
  running.add(child);
  const gone = () => {
    running.delete(child);
    end(1);
  };
  child.on('exit', gone);
  child.on('error', gone);
}
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => end(0));

const half = process.argv[2];
if (half === 'site') {
  start('node', ['dist/main.js'], '/app/api');
  // The website answers only once the API can.
  const health = `http://127.0.0.1:${process.env.API_PORT}/healthz`;
  while (!ending && !(await fetch(health).catch(() => null))?.ok) await pause(100);
  if (!ending) start('node', ['apps/web/server.js'], '/app/web');
} else if (half === 'worker') {
  // Every message stops in this inbox, inside the container. Nothing is sent to anyone.
  const inbox = ['--smtp', '127.0.0.1:1025', '--listen', '127.0.0.1:8025', '--quiet'];
  start('mailpit', inbox, '/app');
  // Not `production`, because that inbox has no certificate. The database address still demands one.
  const env = { NODE_ENV: 'test', SMTP_URL: 'smtp://127.0.0.1:1025' };
  start('node', ['dist/main.js'], '/app/worker', env);
} else {
  console.error('Use: start.mjs site | worker');
  process.exitCode = 2;
}
