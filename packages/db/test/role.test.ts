import { afterAll, beforeAll, expect, it } from 'vitest';
import { Database, UnsafeRole, WorkerDatabase } from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let t: TestDatabase;
let superuser: string;
beforeAll(async () => {
  t = await createTestDatabase();
  const { rows } = await t.admin.query<{ name: string }>('select current_user as name');
  superuser = rows[0]?.name ?? '';
});
afterAll(() => t.drop());

const admin = () => {
  const url = new URL(t.url('mosque_api'));
  url.username = superuser;
  return url.toString();
};
const api = async (url: string, publicUrl = t.url('mosque_public')) => {
  const db = new Database({ url, publicUrl });
  try {
    return await db.ping().then(
      () => 'open',
      (e: unknown) => e,
    );
  } finally {
    await db.close();
  }
};

it('opens for the limited roles', async () => {
  expect(await api(t.url('mosque_api'))).toBe('open');
});
it.each([
  ['the owner of the tables', () => t.url('mosque_owner')],
  ['the database administrator', admin],
  ['the role of another program', () => t.url('mosque_worker')],
])('refuses %s as the application role', async (_name, url) => {
  expect(await api(url())).toBeInstanceOf(UnsafeRole);
});
it('refuses the staff role for public reading', async () => {
  expect(await api(t.url('mosque_api'), t.url('mosque_api'))).toBeInstanceOf(UnsafeRole);
});
it('refuses before the first query, not only when asked for its health', async () => {
  const db = new WorkerDatabase({ url: admin() });
  await expect(db.sites()).rejects.toBeInstanceOf(UnsafeRole);
  await db.close();
});
it('refuses a limited role that was later given more', async () => {
  // Roles belong to the whole server, so undo this even when the check fails.
  await t.admin.query('grant mosque_owner to mosque_worker');
  const db = new WorkerDatabase({ url: t.url('mosque_worker') });
  try {
    await expect(db.ping()).rejects.toBeInstanceOf(UnsafeRole);
  } finally {
    await t.admin.query('revoke mosque_owner from mosque_worker');
    await db.close();
  }
});
