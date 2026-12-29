/**
 * Two recoveries with fictional data: one mosque out of an isolated copy, then the whole database.
 * It stops at the first thing that is not as it should be.
 */
import { spawnSync } from 'node:child_process';
import { closeSync, openSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IDS } from '@mosque/db/testing';
import pg from 'pg';
import { dateIn, journey, publicDay, signIn, submitDay } from './journey.ts';

interface Drill {
  here: string;
  via: string;
  admin: string;
  compose: (...args: string[]) => void;
  /** The database tool, against the live server or the copy. */
  database: (args: string[], server?: 'postgres' | 'copy') => void;
}
const INBOX = 'http://127.0.0.1:8029/api/v1/messages';
const messages = async () => ((await (await fetch(INBOX)).json()) as { total: number }).total;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
function same(what: string, found: unknown, expected: unknown) {
  if (JSON.stringify(found) !== JSON.stringify(expected))
    throw new Error(
      `${what}: expected ${JSON.stringify(expected)}, found ${JSON.stringify(found)}`,
    );
  console.log('ok    ', what);
}

export async function drill(o: Drill) {
  const backup = join(tmpdir(), `mosque-rehearsal-${process.pid}.dump`);
  const inContainer = (
    service: string,
    args: string[],
    stdio: [number | 'ignore', number | 'inherit'],
  ) => {
    const { status } = spawnSync('docker', ['compose', 'exec', '-T', service, ...args], {
      cwd: o.here,
      stdio: [...stdio, 'inherit'],
    });
    if (status !== 0) throw new Error(`${args[0]} failed in ${service}`);
  };
  const save = () => {
    const file = openSync(backup, 'w', 0o600);
    inContainer('postgres', ['pg_dump', '-U', 'postgres', '-Fc', 'mosque'], ['ignore', file]);
    closeSync(file);
  };
  const load = (service: 'postgres' | 'copy') => {
    const file = openSync(backup, 'r');
    inContainer(
      service,
      ['pg_restore', '-U', 'postgres', '-d', 'mosque', '--exit-on-error'],
      [file, 'inherit'],
    );
    closeSync(file);
  };
  const query = async (text: string, values: unknown[] = []) => {
    const db = new pg.Client({ connectionString: o.admin });
    await db.connect();
    try {
      await db.query(text, values);
    } finally {
      await db.end();
    }
  };
  const days = [dateIn(1), dateIn(2), dateIn(3)];
  const seen = async (slug: string) =>
    Promise.all(days.map(async (d) => (await publicDay(o.via, slug, d)).text));

  try {
    // 1. A message is waiting when the backup is made, and is sent afterwards.
    await journey({ ...o, date: days[0] ?? '' });
    o.compose('stop', 'worker');
    const editor = await signIn(o, 'Edris Editor');
    await query(
      `update worship.draft set status = 'superseded' where mosque_id = $1 and status = 'submitted' and local_date = $2`,
      [IDS.a1, dateIn(4)],
    );
    await submitDay(editor, dateIn(4));
    const before = await messages();
    save();
    o.compose('start', 'worker');
    for (let i = 0; i < 40 && (await messages()) === before; i++) await wait(500);
    same('the reviewer was told once', await messages(), before + 1);
    await journey({ ...o, date: days[1] ?? '' }); // newer than the backup
    const north = await seen('example-north');
    const central = await seen('example-central');

    // 2. One mosque loses its records. The others keep running.
    const start = Date.now();
    await query(`begin; set local session_replication_role = 'replica';
      delete from pub.day where mosque_id = '${IDS.a1}';
      delete from worship.slot where mosque_id = '${IDS.a1}' and local_date = '${days[0]}';
      delete from worship.day_revision where mosque_id = '${IDS.a1}' and local_date = '${days[0]}';
      delete from worship.day_head where mosque_id = '${IDS.a1}' and local_date = '${days[0]}'; commit`);
    same('the damage shows', (await seen('example-north')).join() === north.join(), false);
    same('the other mosque still shows its times', await seen('example-central'), central);
    o.compose('--profile', 'drill', 'up', '-d', '--wait', 'copy');
    o.database(['bootstrap'], 'copy');
    load('copy');
    o.database(['restore-site', 'example-north']);
    o.database(['restore-site', 'example-north', '--apply']);
    same('the mosque shows the same times as before', await seen('example-north'), north);
    same('the other mosque did not change', await seen('example-central'), central);
    console.log(`One mosque was back after ${Math.round((Date.now() - start) / 1000)} seconds.`);

    // 3. The whole database is lost and comes back from the older backup.
    const again = Date.now();
    o.compose('stop', 'worker', 'api');
    inContainer(
      'postgres',
      ['dropdb', '-U', 'postgres', '--force', 'mosque'],
      ['ignore', 'inherit'],
    );
    o.database(['bootstrap']);
    load('postgres');
    o.database(['after-restore']);
    o.compose('up', '-d', '--wait');
    same('the public times are those of the backup', (await seen('example-north'))[0], north[0]);
    same('everyone must sign in again', (await editor('GET', '/v1/me')).status, 401);
    await wait(15_000); // three rounds of the worker
    same('no message was sent twice', await messages(), before + 1);
    await journey({ ...o, date: days[2] ?? '' });
    console.log('ok     two people can publish again');
    console.log(
      `The whole service was back after ${Math.round((Date.now() - again) / 1000)} seconds.`,
    );
  } finally {
    rmSync(backup, { force: true });
    o.compose('--profile', 'drill', 'rm', '-s', '-f', '-v', 'copy');
  }
}
