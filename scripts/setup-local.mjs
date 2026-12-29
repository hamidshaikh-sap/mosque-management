// Writes .env with random passwords for local services. Never overwrites an existing file.
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const secret = () => randomBytes(18).toString('base64url');
const root = new URL('../', import.meta.url);
const admin = secret();
const url = (role, value, database = 'mosque') =>
  Object.assign(new URL(`postgres://localhost:5432/${database}`), {
    username: role,
    password: value,
  }).href;

const values = {
  POSTGRES_PASSWORD: admin,
  DATABASE_ADMIN_URL: url('postgres', admin, 'postgres'),
  DATABASE_OWNER_URL: url('mosque_owner', secret()),
  DATABASE_API_URL: url('mosque_api', secret()),
  DATABASE_WORKER_URL: url('mosque_worker', secret()),
  DATABASE_PUBLIC_URL: url('mosque_public', secret()),
  KEYCLOAK_ADMIN_PASSWORD: secret(),
  LOCAL_USER_PASSWORD: secret(),
};

const example = await readFile(new URL('.env.example', root), 'utf8');
const generated = Object.entries(values)
  .map(([name, value]) => `${name}=${value}\n`)
  .join('');
try {
  await writeFile(new URL('.env', root), `${example}\n# Generated for this machine\n${generated}`, {
    flag: 'wx',
    mode: 0o600,
  });
  console.log('Wrote .env with new local passwords. Sign in locally with LOCAL_USER_PASSWORD.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('.env already exists, so nothing changed. Delete it yourself to start again.');
}
