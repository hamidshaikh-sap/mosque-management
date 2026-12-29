import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrateDatabase } from './migrate.js';

const TEMPLATE = 'mosque_template';

export type TestRole = 'mosque_owner' | 'mosque_api' | 'mosque_worker' | 'mosque_public';

function urlFor(admin: string, database: string, role?: TestRole): string {
  const url = new URL(admin);
  url.pathname = `/${database}`;
  if (role) {
    // Test roles share the throwaway server's own password, so none is stored here.
    url.username = role;
  }
  return url.toString();
}

/** Build one migrated template. Each test file then copies it in milliseconds. */
export async function prepareTemplate(adminUrl: string): Promise<void> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(
      await readFile(fileURLToPath(new URL('../sql/roles.sql', import.meta.url)), 'utf8'),
    );
    for (const role of ['mosque_owner', 'mosque_api', 'mosque_worker', 'mosque_public']) {
      await admin.query(
        `alter role ${role} password ${admin.escapeLiteral(decodeURIComponent(new URL(adminUrl).password))}`,
      );
    }
    await admin.query(`drop database if exists ${TEMPLATE} with (force)`);
    await admin.query(`create database ${TEMPLATE} owner mosque_owner`);
  } finally {
    await admin.end();
  }
  await migrateDatabase(urlFor(adminUrl, TEMPLATE, 'mosque_owner'));
}

export interface TestDatabase {
  name: string;
  url(role: TestRole): string;
  /** Superuser queries for arranging and inspecting. Never used by the application. */
  admin: pg.Pool;
  adminUrl: string;
  /** A second database with the same contents, as a restored backup would be. */
  copy(): Promise<TestDatabase>;
  drop(): Promise<void>;
}

export async function createTestDatabase(
  adminUrl = process.env.TEST_DATABASE_ADMIN_URL,
  template = TEMPLATE,
): Promise<TestDatabase> {
  if (!adminUrl)
    throw new Error('TEST_DATABASE_ADMIN_URL is not set. Run through the shared Vitest set-up.');
  const name = `t_${randomBytes(6).toString('hex')}`;
  const root = new pg.Client({ connectionString: adminUrl });
  await root.connect();
  // Copies of one template must be made one at a time.
  await root.query('select pg_advisory_lock(727002)');
  if (template !== TEMPLATE)
    await root.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1', [
      template,
    ]);
  await root.query(`create database ${name} template ${template} owner mosque_owner`);
  await root.end();
  const admin = new pg.Pool({ connectionString: urlFor(adminUrl, name), max: 4 });
  admin.on('error', () => undefined);
  return {
    name,
    admin,
    adminUrl: urlFor(adminUrl, name),
    copy: () => createTestDatabase(adminUrl, name),
    url: (role) => urlFor(adminUrl, name, role),
    drop: async () => {
      await admin.end();
      const client = new pg.Client({ connectionString: adminUrl });
      await client.connect();
      await client.query(`drop database if exists ${name} with (force)`);
      await client.end();
    },
  };
}
export * from './fixtures.js';
export { PEOPLE, seedNetwork } from './seed.js';
