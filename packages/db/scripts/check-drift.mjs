// Fails when the Drizzle schema has changes that no migration contains.
import { execFileSync } from 'node:child_process';
import { cpSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const work = '.drift';
const newest = (dir) => {
  const meta = `${root}${dir}/meta`;
  const last = readdirSync(meta)
    .filter((f) => f.endsWith('_snapshot.json'))
    .sort()
    .at(-1);
  return readFileSync(`${meta}/${last}`, 'utf8');
};

rmSync(root + work, { recursive: true, force: true });
try {
  cpSync(`${root}migrations`, root + work, { recursive: true });
  const output = execFileSync(
    'pnpm',
    [
      'exec',
      'drizzle-kit',
      'generate',
      '--dialect=postgresql',
      '--schema=./src/schema/*.ts',
      `--out=./${work}`,
    ],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  // drizzle-kit exits 0 after some errors, so only its own "nothing to do" counts as a pass.
  if (!output.includes('No schema changes') || newest(work) !== newest('migrations')) {
    console.error(output);
    console.error('The schema and migrations differ. Run: pnpm --filter @mosque/db generate');
    process.exitCode = 1;
  } else {
    console.log('Migrations match the schema.');
  }
} finally {
  rmSync(root + work, { recursive: true, force: true });
}
